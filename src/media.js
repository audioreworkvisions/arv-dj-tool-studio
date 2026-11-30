export const channelsOf = (buffer) =>
  Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
export const jobs = new Set();
export function work(data, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Abgebrochen', 'AbortError'));
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    jobs.add(worker);
    function done() {
      worker.terminate();
      jobs.delete(worker);
      signal?.removeEventListener('abort', abort);
    }
    function abort() {
      done();
      reject(new DOMException('Abgebrochen', 'AbortError'));
    }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      done();
      data.error ? reject(Error(data.error)) : resolve(data.result);
    };
    worker.onerror = (e) => {
      done();
      reject(Error(e.message));
    };
    worker.postMessage(data);
  });
}
export function bufferOf(channels, sampleRate) {
  const buffer = new AudioBuffer({
    length: channels[0].length,
    numberOfChannels: channels.length,
    sampleRate,
  });
  channels.forEach((c, i) => buffer.copyToChannel(c, i));
  return buffer;
}
export async function inspect(buffer, info, cached, signal) {
  const { analysis, peaks } = await work(
    { channels: channelsOf(buffer), rate: buffer.sampleRate, cached },
    signal,
  );
  if (!cached && info?.token) await window.arv.cache.set(info.token, analysis);
  return { buffer, peaks, analysis, info };
}
export async function openMedia(info, signal, force = false) {
  if (!info || info.missing) throw Error('Audioquelle fehlt');
  const rate = info.probe?.sampleRate || 48000;
  const decoder = new OfflineAudioContext(2, 1, rate);
  let buffer;
  try {
    const response = await fetch(info.url, { signal });
    if (!response.ok) throw Error('Lesefehler');
    buffer = await decoder.decodeAudioData(await response.arrayBuffer());
  } catch (e) {
    if (signal?.aborted) throw e;
    const wav = await window.arv.files.decode(info.token);
    buffer = await decoder.decodeAudioData(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
  }
  const cached = force ? null : await window.arv.cache.get(info.token);
  return inspect(buffer, info, cached, signal);
}
export async function cutBuffer(media, region, roll) {
  const rate = media.buffer.sampleRate;
  const channels = await work({ task: 'region', channels: channelsOf(media.buffer), rate, region, roll });
  return bufferOf(channels, rate);
}
