// Multi-resolution waveform peak cache (min/max pyramid) plus a three-band
// energy track used for the RGB frequency waveform. Built once per file in the
// analysis worker; rendering never touches the raw PCM when zoomed out.

export const PEAK_BASE = 128;
const FACTOR = 4;

export function buildPeaks(channels, sampleRate, base = PEAK_BASE) {
  const frames = channels[0].length;
  const nch = Math.min(2, channels.length);
  const n0 = Math.ceil(frames / base);
  const level0 = { step: base, min: [], max: [] };
  for (let c = 0; c < nch; c++) {
    const data = channels[c], mn = new Float32Array(n0), mx = new Float32Array(n0);
    for (let i = 0; i < n0; i++) {
      let a = 1, b = -1;
      const end = Math.min(frames, (i + 1) * base);
      for (let j = i * base; j < end; j++) { const v = data[j]; if (v < a) a = v; if (v > b) b = v; }
      mn[i] = a; mx[i] = b;
    }
    level0.min.push(mn); level0.max.push(mx);
  }

  // Band split with one-pole filters on the mono sum (low < ~200 Hz,
  // mid < ~2.5 kHz, high above).
  const bands = new Uint8Array(n0 * 3);
  const aLo = 1 - Math.exp(-2 * Math.PI * 200 / sampleRate);
  const aMid = 1 - Math.exp(-2 * Math.PI * 2500 / sampleRate);
  let lo = 0, md = 0;
  const raw = new Float32Array(n0 * 3);
  let peak = 1e-9;
  for (let i = 0; i < n0; i++) {
    let sl = 0, sm = 0, sh = 0;
    const end = Math.min(frames, (i + 1) * base);
    for (let j = i * base; j < end; j++) {
      let x = channels[0][j];
      if (nch > 1) x = (x + channels[1][j]) * 0.5;
      lo += aLo * (x - lo);
      md += aMid * (x - md);
      const m = md - lo, h = x - md;
      sl += lo * lo; sm += m * m; sh += h * h;
    }
    const cnt = Math.max(1, end - i * base);
    const l = Math.sqrt(sl / cnt), m = Math.sqrt(sm / cnt) * 1.6, h = Math.sqrt(sh / cnt) * 2.4;
    raw[i * 3] = l; raw[i * 3 + 1] = m; raw[i * 3 + 2] = h;
    const mxv = Math.max(l, m, h);
    if (mxv > peak) peak = mxv;
  }
  for (let i = 0; i < raw.length; i++) bands[i] = Math.min(255, Math.round(Math.sqrt(raw[i] / peak) * 255));

  const levels = [level0];
  while (levels[levels.length - 1].min[0].length > 2048) {
    const prev = levels[levels.length - 1];
    const n = Math.ceil(prev.min[0].length / FACTOR);
    const next = { step: prev.step * FACTOR, min: [], max: [] };
    for (let c = 0; c < nch; c++) {
      const mn = new Float32Array(n), mx = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let a = 1, b = -1;
        const end = Math.min(prev.min[c].length, (i + 1) * FACTOR);
        for (let j = i * FACTOR; j < end; j++) { if (prev.min[c][j] < a) a = prev.min[c][j]; if (prev.max[c][j] > b) b = prev.max[c][j]; }
        mn[i] = a; mx[i] = b;
      }
      next.min.push(mn); next.max.push(mx);
    }
    levels.push(next);
  }
  return { sampleRate, frames, channels: nch, base, levels, bands };
}

// Coarsest level that still provides at least one bin per pixel.
export function pickLevel(peaks, framesPerPixel) {
  let best = peaks.levels[0];
  for (const l of peaks.levels) if (l.step <= framesPerPixel) best = l;
  return best;
}

export function peakTransferables(peaks) {
  const list = [peaks.bands.buffer];
  for (const l of peaks.levels) for (const arr of [...l.min, ...l.max]) list.push(arr.buffer);
  return list;
}
