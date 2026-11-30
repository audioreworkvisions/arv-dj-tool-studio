// WAV encoding/decoding (PCM 16/24 bit and 32-bit float). Works in Node and
// in the renderer; returns/accepts ArrayBuffer-backed Uint8Arrays.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function infoChunk(info) {
  const map = { title: 'INAM', artist: 'IART', comment: 'ICMT', genre: 'IGNR', software: 'ISFT' };
  const enc = new TextEncoder();
  const parts = [];
  for (const [k, id] of Object.entries(map)) {
    const v = info?.[k];
    if (v === undefined || v === null || v === '') continue;
    const bytes = enc.encode(String(v).slice(0, 500));
    const size = bytes.length + 1;
    const padded = size + (size & 1);
    const chunk = new Uint8Array(8 + padded);
    chunk.set(enc.encode(id), 0);
    new DataView(chunk.buffer).setUint32(4, size, true);
    chunk.set(bytes, 8);
    parts.push(chunk);
  }
  if (!parts.length) return null;
  const total = 4 + parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(8 + total);
  out.set(enc.encode('LIST'), 0);
  new DataView(out.buffer).setUint32(4, total, true);
  out.set(enc.encode('INFO'), 8);
  let o = 12;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// channels: array of Float32Array (equal length). bits: 16 | 24 | '32f'.
// dither: TPDF dither for 16/24-bit output.
export function encodeWav(channels, sampleRate, { bits = 24, dither = false, info = null, seed = 0x41525632 } = {}) {
  if (!channels?.length) throw new Error('Keine Audiodaten');
  const nch = channels.length;
  const frames = channels[0].length;
  for (const c of channels) if (c.length !== frames) throw new Error('Kanallängen unterschiedlich');
  const float = bits === '32f' || bits === 32;
  if (!float && bits !== 16 && bits !== 24) throw new Error('Nicht unterstützte Bittiefe');
  const bytesPer = float ? 4 : bits / 8;
  const dataSize = frames * nch * bytesPer;
  if (dataSize > 0xfffffff0 - 100) throw new Error('Audio zu lang für WAV (4-GB-Grenze)');
  const fmtSize = float ? 18 : 16;
  const fact = float ? 12 : 0;
  const list = infoChunk(info);
  const headerSize = 12 + 8 + fmtSize + fact + 8;
  const pad = dataSize & 1;
  const total = headerSize + dataSize + pad + (list ? list.length : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, total - 8, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, fmtSize, true);
  dv.setUint16(20, float ? 3 : 1, true);
  dv.setUint16(22, nch, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * nch * bytesPer, true);
  dv.setUint16(32, nch * bytesPer, true);
  dv.setUint16(34, bytesPer * 8, true);
  let o = 36;
  if (float) {
    dv.setUint16(36, 0, true); o = 38;
    str(o, 'fact'); dv.setUint32(o + 4, 4, true); dv.setUint32(o + 8, frames, true); o += 12;
  }
  str(o, 'data'); dv.setUint32(o + 4, dataSize, true); o += 8;
  if (float) {
    for (let i = 0; i < frames; i++) for (let c = 0; c < nch; c++) { dv.setFloat32(o, channels[c][i], true); o += 4; }
  } else {
    const rnd = dither ? mulberry32(seed) : null;
    const scale = bits === 16 ? 32768 : 8388608;
    const max = scale - 1;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < nch; c++) {
        let v = channels[c][i] * scale;
        if (rnd) v += rnd() - rnd();
        v = Math.round(v);
        if (v > max) v = max; else if (v < -scale) v = -scale;
        if (bits === 16) { dv.setInt16(o, v, true); o += 2; }
        else { out[o] = v & 255; out[o + 1] = (v >> 8) & 255; out[o + 2] = (v >> 16) & 255; o += 3; }
      }
    }
  }
  o += pad;
  if (list) out.set(list, o);
  return out;
}

export function decodeWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = o => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Keine WAV-Datei');
  let fmt = null, data = null, o = 12;
  while (o + 8 <= u8.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') {
      let format = dv.getUint16(o + 8, true);
      const bits = dv.getUint16(o + 22, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(o + 32, true);
      fmt = { format, channels: dv.getUint16(o + 10, true), sampleRate: dv.getUint32(o + 12, true), bits };
    } else if (id === 'data') {
      data = { offset: o + 8, size: Math.min(size, u8.length - o - 8) };
    }
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV unvollständig');
  const bytesPer = fmt.bits / 8;
  const frames = Math.floor(data.size / (bytesPer * fmt.channels));
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  let p = data.offset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) {
      let v;
      if (fmt.format === 3 && fmt.bits === 32) v = dv.getFloat32(p, true);
      else if (fmt.format === 1 && fmt.bits === 16) v = dv.getInt16(p, true) / 32768;
      else if (fmt.format === 1 && fmt.bits === 24) v = ((u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) << 8 >> 8) / 8388608;
      else if (fmt.format === 1 && fmt.bits === 32) v = dv.getInt32(p, true) / 2147483648;
      else throw new Error('WAV-Format nicht unterstützt');
      channels[c][i] = v;
      p += bytesPer;
    }
  }
  return { channels, sampleRate: fmt.sampleRate, bits: fmt.bits, float: fmt.format === 3, frames };
}
