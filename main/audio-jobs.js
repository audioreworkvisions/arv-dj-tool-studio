// Each job owns its temporary directory. Destination files are published exclusively.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, encodeArgs } = require('../export');

function audioJob(ffmpeg, job, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Error('Abgebrochen'));
    const worker = new Worker(__filename, { workerData: { ffmpeg, job } });
    const abort = () => worker.postMessage('cancel');
    signal?.addEventListener('abort', abort, { once: true });
    worker.once('message', (message) =>
      message.error ? reject(Error(message.error)) : resolve(message.value),
    );
    worker.once('error', reject);
    worker.once('exit', (code) => {
      signal?.removeEventListener('abort', abort);
      if (code) reject(Error('Audio-Worker beendet (' + code + ')'));
    });
  });
}

async function execute(ffmpeg, job) {
  const { encodeWav, decodeWav } = await import('../src/core/wav.js');
  const handle = { child: null };
  let cancelled = false;
  parentPort.on('message', () => {
    cancelled = true;
    handle.child?.kill();
  });
  const check = () => {
    if (cancelled) throw Error('Abgebrochen');
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arv-pcm-'));
  try {
    const input = path.join(dir, 'input.wav');
    const item = job.item;
    if (job.kind === 'decode') {
      const dest = path.join(dir, 'decoded.wav');
      const demuxer = {
        mp3: 'mp3',
        wav: 'wav',
        aif: 'aiff',
        aiff: 'aiff',
        m4a: 'mov',
        ogg: 'ogg',
        flac: 'flac',
      }[path.extname(job.file).slice(1).toLowerCase()];
      await run(
        ffmpeg,
        [
          '-v',
          'error',
          '-nostdin',
          '-protocol_whitelist',
          'file,pipe',
          '-f',
          demuxer,
          '-i',
          job.file,
          '-map',
          '0:a:0',
          '-ac',
          '2',
          '-c:a',
          'pcm_f32le',
          dest,
        ],
        handle,
      );
      return new Uint8Array(await fs.readFile(dest));
    }
    const f = job.format;
    const info = { ...item.meta, software: 'ARV DJ Tool Studio' };
    if (job.kind === 'stretch') {
      const sr = item.sampleRate,
        n = item.channels[0].length;
      const pad = Math.min(n, Math.ceil(sr * 0.35));
      const extended = item.channels.map((channel) => {
        const out = new Float32Array(n + pad * 2);
        out.set(channel, pad);
        if (job.loop) {
          out.set(channel.subarray(n - pad));
          out.set(channel.subarray(0, pad), pad + n);
        }
        return out;
      });
      await fs.writeFile(input, encodeWav(extended, sr, { bits: '32f' }));
      check();
      const dest = path.join(dir, 'stretch.wav');
      const frames = Math.max(1, Math.round(n / job.ratio));
      const first = Math.round(pad / job.ratio);
      const margin = Math.min(first, Math.round(sr * 0.028));
      const filter =
        'rubberband=tempo=' +
        job.ratio +
        ':pitch=' +
        job.pitch +
        ':transients=mixed:window=short:detector=compound:channels=together,apad,atrim=start_sample=' +
        (first - margin) +
        ':end_sample=' +
        (first + frames + margin);
      await run(
        ffmpeg,
        ['-v', 'error', '-nostdin', '-i', input, '-af', filter, '-c:a', 'pcm_f32le', dest],
        handle,
      );
      check();
      const rendered = decodeWav(await fs.readFile(dest)).channels;
      const trim = require('./stretch-alignment').trimOffset(
        item.channels[0],
        rendered[0],
        sr,
        job.ratio,
        margin,
      );
      return rendered.map((c) => c.slice(trim, trim + frames));
    }
    const tmp = path.join(dir, 'result.' + f.type);
    if (f.type === 'wav' && (!f.rate || f.rate === item.sampleRate) && !f.loudnorm) {
      await fs.writeFile(tmp, encodeWav(item.channels, item.sampleRate, { ...f, info }));
    } else {
      await fs.writeFile(input, encodeWav(item.channels, item.sampleRate, { bits: '32f' }));
      check();
      const encoded = f.type === 'wav' ? path.join(dir, 'resampled.wav') : tmp;
      await run(
        ffmpeg,
        encodeArgs(input, encoded, { ...f, rate: f.rate || item.sampleRate }, item.meta),
        handle,
      );
      if (f.type === 'wav') {
        const decoded = decodeWav(await fs.readFile(encoded));
        await fs.writeFile(tmp, encodeWav(decoded.channels, decoded.sampleRate, { ...f, info }));
      }
    }
    check();
    await fs.copyFile(tmp, job.dest, constants.COPYFILE_EXCL);
    return true;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

if (!isMainThread) {
  execute(workerData.ffmpeg, workerData.job)
    .then(
      (value) => {
        const transfer = Array.isArray(value)
          ? value.map((c) => c.buffer)
          : value instanceof Uint8Array
            ? [value.buffer]
            : [];
        parentPort.postMessage({ value }, transfer);
      },
      (error) => parentPort.postMessage({ error: error.message }),
    )
    .finally(() => parentPort.close());
}
module.exports = { audioJob };
