// Deterministic synthetic test audio: click tracks, drum loops with known
// tempo/offset, breakdowns, sine tones. Used by automated tests only.

export function prng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function kick(sr) {
  const n = Math.round(0.22 * sr), out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 48 + 130 * Math.exp(-t / 0.025);
    phase += 2 * Math.PI * f / sr;
    out[i] = Math.sin(phase) * Math.exp(-t / 0.075) * 0.9;
  }
  return out;
}

export function hat(sr, rnd) {
  const n = Math.round(0.04 * sr), out = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    out[i] = (w - prev) * 0.5 * Math.exp(-i / sr / 0.009) * 0.35;
    prev = w;
  }
  return out;
}

export function clap(sr, rnd) {
  const n = Math.round(0.13 * sr), out = new Float32Array(n);
  let lp = 0, lp2 = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    lp += 0.35 * (w - lp);
    lp2 += 0.05 * (lp - lp2);
    out[i] = (lp - lp2) * Math.exp(-i / sr / 0.04) * 0.6;
  }
  return out;
}

export function click(sr) {
  const n = Math.round(0.006 * sr), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin(2 * Math.PI * 1500 * i / sr) * Math.exp(-i / sr / 0.0015) * 0.9;
  out[0] = 0.9;
  return out;
}

function mixAt(dest, src, at, gain = 1) {
  const start = Math.round(at);
  for (let i = 0; i < src.length; i++) {
    const j = start + i;
    if (j >= 0 && j < dest.length) dest[j] += src[i] * gain;
  }
}

export function clickTrack({ bpm, seconds, sr = 44100, offset = 0 }) {
  const out = new Float32Array(Math.round(seconds * sr));
  const c = click(sr);
  for (let k = 0; offset + k * 60 / bpm < seconds; k++) mixAt(out, c, (offset + k * 60 / bpm) * sr);
  return out;
}

// sections: optional array of { beats, kicks, hats, claps, perc } describing
// consecutive blocks (for breakdown / structure tests).
export function drumLoop({ bpm, beats, sr = 44100, offset = 0, seconds = null, kicks = true, hats = true, claps = true, syncopated = false, sections = null, seed = 7 }) {
  const rnd = prng(seed);
  if (sections) beats = sections.reduce((s, b) => s + b.beats, 0);
  const total = seconds ?? offset + beats * 60 / bpm;
  const out = new Float32Array(Math.round(total * sr));
  const k = kick(sr), h = hat(sr, rnd), c = clap(sr, rnd), p = hat(sr, prng(seed + 11));
  const blocks = sections || [{ beats, kicks, hats, claps, perc: syncopated }];
  let b0 = 0;
  for (const blk of blocks) {
    for (let b = 0; b < blk.beats; b++) {
      const at = beat => (offset + (b0 + b + beat) * 60 / bpm) * sr;
      if (blk.kicks) mixAt(out, k, at(0));
      if (blk.hats) mixAt(out, h, at(0.5));
      if (blk.claps && (b0 + b) % 2 === 1) mixAt(out, c, at(0));
      if (blk.perc) {
        mixAt(out, p, at(0.75), 0.8);
        if ((b0 + b) % 4 === 2) mixAt(out, p, at(0.375), 0.7);
        if ((b0 + b) % 8 === 5) mixAt(out, c, at(0.25), 0.5);
      }
      if (blk.pad) {
        const n0 = Math.round(at(0)), n1 = Math.round(at(1));
        for (let i = n0; i < n1 && i < out.length; i++) out[i] += Math.sin(2 * Math.PI * 220 * i / sr) * 0.08 * (blk.padRise ? (b + (i - n0) / (n1 - n0)) / blk.beats : 1);
      }
    }
    b0 += blk.beats;
  }
  return out;
}

export function sine({ freq, seconds, sr = 44100, amp = 0.5 }) {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = Math.sin(2 * Math.PI * freq * i / sr) * amp;
  return out;
}

export function silence(seconds, sr = 44100) {
  return new Float32Array(Math.round(seconds * sr));
}

export function concat(...parts) {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Positions (frames) where the signal rises above `threshold` after at least
// `minGap` frames of quiet. Used to verify click timing in rendered audio.
export function detectOnsets(signal, threshold = 0.25, minGap = 1000) {
  const out = [];
  let last = -minGap;
  for (let i = 0; i < signal.length; i++) {
    if (Math.abs(signal[i]) >= threshold && i - last >= minGap) { out.push(i); last = i; }
    else if (Math.abs(signal[i]) >= threshold) last = i;
  }
  return out;
}

// Dominant frequency via zero-crossing count of rising edges.
export function estimateFrequency(signal, sr) {
  let first = -1, last = -1, count = 0;
  for (let i = 1; i < signal.length; i++) {
    if (signal[i - 1] <= 0 && signal[i] > 0) {
      const frac = signal[i - 1] / (signal[i - 1] - signal[i]);
      const pos = i - 1 + frac;
      if (first < 0) first = pos;
      last = pos;
      count++;
    }
  }
  return count > 1 ? (count - 1) * sr / (last - first) : 0;
}
