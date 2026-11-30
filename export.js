const { spawn } = require('node:child_process');
const fsSync = require('node:fs');

// ---- Version 1 direct-from-source export (kept for compatibility) ----
function exportArgs(source, dest, r, format) {
  const start = Number(r.start), end = Number(r.end), duration = end - start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || duration <= 0) throw Error('Ungültiger Schnittbereich');
  const fadeIn = Math.min(duration / 2, Math.max(0, Number(r.fadeIn) || 0)), fadeOut = Math.min(duration / 2, Math.max(0, Number(r.fadeOut) || 0));
  const filters = [];
  if (fadeIn) filters.push(`afade=t=in:st=0:d=${fadeIn}`);
  if (fadeOut) filters.push(`afade=t=out:st=${duration - fadeOut}:d=${fadeOut}`);
  if (!['mp3', 'wav'].includes(format)) throw Error('Ungültiges Format');
  return ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-ss', String(start), '-i', source, '-t', String(duration), '-map', '0:a:0', '-map_metadata', '0', ...(filters.length ? ['-af', filters.join(',')] : []), ...(format === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '320k'] : ['-c:a', 'pcm_s24le']), dest];
}

// Runs FFmpeg with an explicit argument array (never through a shell).
// `handle.child` is set so callers can cancel the process.
function run(ffmpeg, args, handle = null) {
  return new Promise((resolve, reject) => {
    if (args.includes('-n') && fsSync.existsSync(args.at(-1))) return reject(Error('Zieldatei existiert bereits'));
    let err = '';
    const p = spawn(ffmpeg, args, { windowsHide: true });
    if (handle) handle.child = p;
    p.stderr.on('data', d => { if (err.length < 20000) err += d; });
    p.on('error', reject);
    p.on('close', code => {
      if (handle) handle.child = null;
      code === 0 ? resolve(err) : reject(Error(err.trim() || `FFmpeg ${code}`));
    });
  });
}

// ---- Version 2 encode stage: uncompressed float WAV in, final format out ----
const MP3_RATES = [128, 192, 256, 320];
const SAMPLE_RATES = [0, 44100, 48000, 96000];

function normalizeFormat(f) {
  const type = ['wav', 'mp3', 'flac'].includes(f?.type) ? f.type : null;
  if (!type) throw Error('Ungültiges Format');
  const rate = SAMPLE_RATES.includes(Number(f.rate)) ? Number(f.rate) : 0;
  const mp3Kbps = MP3_RATES.includes(Number(f.mp3Kbps)) ? Number(f.mp3Kbps) : 320;
  let bits = f.bits === '32f' ? '32f' : Number(f.bits);
  if (type === 'wav' && ![16, 24, '32f'].includes(bits)) bits = 24;
  if (type === 'flac' && ![16, 24].includes(bits)) bits = 24;
  return { type, rate, mp3Kbps, bits, dither: !!f.dither, loudnorm: !!f.loudnorm };
}

function cleanTag(v) {
  return String(v).replace(/[\x00-\x1f]/g, ' ').slice(0, 300);
}

function metadataArgs(meta, type) {
  const out = [];
  const add = (k, v) => { if (v !== undefined && v !== null && v !== '') out.push('-metadata', `${k}=${cleanTag(v)}`); };
  if (!meta) return out;
  add('title', meta.title);
  add('artist', meta.artist);
  add('album', meta.album);
  add('genre', meta.genre);
  add('comment', meta.comment);
  const bpm = Number(meta.bpm);
  if (bpm > 0) add(type === 'mp3' ? 'TBPM' : 'BPM', Math.round(bpm * 100) / 100);
  if (meta.key) add(type === 'mp3' ? 'TKEY' : 'INITIALKEY', meta.key);
  add('encoded_by', 'ARV DJ Tool Studio');
  return out;
}

// Arguments for encoding an intermediate WAV to the final file.
// For WAV targets the output is 32-bit float (final bit depth/dither is
// applied by the app's own WAV writer).
function encodeArgs(input, dest, format, meta) {
  const f = normalizeFormat(format);
  const filters = [];
  if (f.loudnorm) filters.push('loudnorm=I=-14:TP=-1:LRA=11');
  if (f.type === 'flac' && f.bits === 16 && f.dither) filters.push('aresample=osf=s16:dither_method=triangular');
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-i', input, '-map', '0:a:0', '-map_metadata', '-1'];
  if (filters.length) args.push('-af', filters.join(','));
  if (f.rate) args.push('-ar', String(f.rate));
  if (f.type === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', f.mp3Kbps + 'k', '-id3v2_version', '3');
  else if (f.type === 'flac') args.push('-c:a', 'flac', ...(f.bits === 16 ? ['-sample_fmt', 's16'] : ['-sample_fmt', 's32', '-bits_per_raw_sample', '24']));
  else args.push('-c:a', 'pcm_f32le', '-f', 'wav');
  if (f.type !== 'wav') args.push(...metadataArgs(meta, f.type));
  args.push(dest);
  return args;
}

module.exports = { exportArgs, run, encodeArgs, normalizeFormat, metadataArgs, MP3_RATES, SAMPLE_RATES };
