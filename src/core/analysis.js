// Music analysis pipeline for electronic music: tempo with candidates and
// half/double-time handling, beat phase, downbeat/phrase estimates, kick and
// percussion onsets, tempo drift, energy, key and coarse structure.
//
// Runs inside a Web Worker in the app (never on the UI thread) and directly
// in Node for the automated tests.

const TEMPO_MIN = 50, TEMPO_MAX = 220;
const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// ---------- FFT ----------
function makeFft(n) {
  const levels = Math.log2(n);
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), rev = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b); rev[i] = r; }
  const re = new Float32Array(n), im = new Float32Array(n);
  // Writes magnitudes of bins 0..n/2 into `mag`.
  return function fftMag(input, mag) {
    for (let i = 0; i < n; i++) { re[rev[i]] = input[i]; im[rev[i]] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let i = 0; i <= n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  };
}

// ---------- helpers ----------
function mixMono(channels) {
  const n = channels[0].length;
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(n);
  const g = 1 / channels.length;
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] * g;
  return out;
}

function decimate(x, factor) {
  if (factor <= 1) return x;
  const n = Math.floor(x.length / factor), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < factor; j++) s += x[i * factor + j];
    out[i] = s / factor;
  }
  return out;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = Float64Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}
const median = arr => percentile(arr, 0.5);
const mean = arr => { let s = 0; for (const v of arr) s += v; return arr.length ? s / arr.length : 0; };
const dB = x => 10 * Math.log10(x + 1e-12);

function sampleAt(env, pos) {
  if (pos < 0 || pos >= env.length - 1) return 0;
  const i = Math.floor(pos), f = pos - i;
  return env[i] * (1 - f) + env[i + 1] * f;
}

// Subtract a moving average and half-wave rectify.
function detrend(x, win) {
  const n = x.length, out = new Float32Array(n);
  let sum = 0;
  const half = Math.floor(win / 2);
  for (let i = 0; i < Math.min(n, half); i++) sum += x[i];
  for (let i = 0; i < n; i++) {
    if (i + half < n) sum += x[i + half];
    if (i - half - 1 >= 0) sum -= x[i - half - 1];
    const cnt = Math.min(n - 1, i + half) - Math.max(0, i - half) + 1;
    out[i] = Math.max(0, x[i] - sum / cnt);
  }
  return out;
}

// ---------- features ----------
function computeFeatures(input, sr, progress) {
  const N = 512, hop = 128;
  // Pad the start so onsets at the very beginning of a file produce flux.
  const pad = N;
  const mono = new Float32Array(input.length + pad);
  mono.set(input, pad);
  const n = Math.max(0, Math.floor((mono.length - N) / hop) + 1);
  const fft = makeFft(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const binHz = sr / N;
  const kLow = Math.max(2, Math.ceil(160 / binHz));
  const kMid = Math.ceil(2500 / binHz);
  const kHiA = Math.ceil(4000 / binHz), kHiB = Math.min(N / 2, Math.ceil(16000 / binHz));
  const f = {
    fps: sr / hop, hop, N, n, sr,
    // Frame index <-> time of the frame centre in the unpadded signal.
    toTime: i => (i * hop + N / 2 - pad) / sr,
    toFrame: t => (t * sr + pad - N / 2) / hop,
    fluxLow: new Float32Array(n), fluxMid: new Float32Array(n), fluxHigh: new Float32Array(n),
    eLow: new Float32Array(n), eMid: new Float32Array(n), eHigh: new Float32Array(n), rms: new Float32Array(n)
  };
  const frame = new Float32Array(N), mag = new Float32Array(N / 2 + 1);
  let prev = new Float32Array(N / 2 + 1), cur = new Float32Array(N / 2 + 1);
  for (let i = 0; i < n; i++) {
    const o = i * hop;
    let e = 0;
    for (let j = 0; j < N; j++) { const v = mono[o + j]; frame[j] = v * win[j]; e += v * v; }
    f.rms[i] = e / N;
    fft(frame, mag);
    let fl = 0, fm = 0, fh = 0, el = 0, em = 0, eh = 0;
    for (let k = 1; k <= N / 2; k++) {
      const m = mag[k];
      const c = Math.log1p(m * 20);
      cur[k] = c;
      const d = c - prev[k];
      if (k <= kLow) { el += m * m; if (d > 0) fl += d; }
      else if (k <= kMid) { em += m * m; if (d > 0) fm += d; }
      else if (k >= kHiA && k <= kHiB) { eh += m * m; if (d > 0) fh += d; }
    }
    f.fluxLow[i] = fl; f.fluxMid[i] = fm; f.fluxHigh[i] = fh;
    f.eLow[i] = el; f.eMid[i] = em; f.eHigh[i] = eh;
    const t = prev; prev = cur; cur = t;
    if (progress && (i & 4095) === 0) progress(0.05 + 0.55 * i / n);
  }
  if (n) { f.fluxLow[0] = f.fluxMid[0] = f.fluxHigh[0] = 0; }
  return f;
}

function onsetEnvelopes(f) {
  const n = f.n;
  const norm = arr => { const m = mean(arr); const out = new Float32Array(n); if (m > 0) for (let i = 0; i < n; i++) out[i] = arr[i] / m; return out; };
  const lo = norm(f.fluxLow), md = norm(f.fluxMid), hi = norm(f.fluxHigh);
  const all = new Float32Array(n);
  for (let i = 0; i < n; i++) all[i] = 2 * lo[i] + md[i] + 0.5 * hi[i];
  const win = Math.round(f.fps);
  const env = detrend(all, win);
  const low = detrend(lo, win);
  const kick = new Float32Array(n);
  for (let i = 0; i < n; i++) kick[i] = low[i] + 0.3 * env[i];
  const perc = detrend(Float32Array.from(md, (v, i) => v + hi[i]), win);
  return { env, low, kick, perc };
}

// ---------- tempo ----------
function tempoPrior(bpm) {
  const d = Math.log2(bpm / 138) / 0.5;
  return Math.exp(-0.5 * d * d);
}

function estimateTempo(env, fps) {
  const n = env.length;
  const maxLag = Math.min(Math.floor(n * 0.6), Math.ceil(4 * 60 * fps / TEMPO_MIN) + 2);
  const acf = new Float32Array(maxLag + 1);
  let e0 = 0;
  for (let i = 0; i < n; i++) e0 += env[i] * env[i];
  if (!(e0 > 0) || maxLag < 8) return { candidates: [], acfNorm: 0 };
  for (let l = 1; l <= maxLag; l++) {
    let s = 0;
    for (let i = 0, m = n - l; i < m; i++) s += env[i] * env[i + l];
    acf[l] = s / (n - l) / (e0 / n);
  }
  const at = lag => (lag >= maxLag ? 0 : sampleAt(acf, lag));
  const scores = [];
  for (let bpm = TEMPO_MIN; bpm <= TEMPO_MAX; bpm += 0.25) {
    const L = 60 * fps / bpm;
    if (L > maxLag) { scores.push({ bpm, raw: 0, score: 0 }); continue; }
    const raw = at(L) + 0.5 * at(2 * L) + 0.33 * at(3 * L) + 0.25 * at(4 * L);
    scores.push({ bpm, raw, score: raw * tempoPrior(bpm), acf: at(L) });
  }
  const peaks = [];
  for (let i = 1; i < scores.length - 1; i++) {
    if (scores[i].score > 0 && scores[i].score >= scores[i - 1].score && scores[i].score > scores[i + 1].score) peaks.push(scores[i]);
  }
  peaks.sort((a, b) => b.score - a.score);
  const distinct = [];
  for (const p of peaks) {
    if (distinct.every(d => Math.abs(d.bpm - p.bpm) / d.bpm > 0.04)) distinct.push(p);
    if (distinct.length >= 6) break;
  }
  return { candidates: distinct, acfNorm: distinct.length ? Math.max(0, distinct[0].acf) : 0 };
}

// Comb-filter fit of period (frames) and phase against an onset envelope.
function combFit(env, ref, i0, i1, bpmCenter, bpmRange, bpmStep, phiCenter, phiRange, phiStep, fps) {
  let best = { score: -1, bpm: bpmCenter, phi: phiCenter };
  for (let bpm = bpmCenter - bpmRange; bpm <= bpmCenter + bpmRange + 1e-9; bpm += bpmStep) {
    const P = 60 * fps / bpm;
    const kMin = Math.ceil((i0 - ref - phiCenter - phiRange) / P), kMax = Math.floor((i1 - ref - phiCenter + phiRange) / P);
    for (let phi = phiCenter - phiRange; phi <= phiCenter + phiRange + 1e-9; phi += phiStep) {
      let s = 0;
      for (let k = kMin; k <= kMax; k++) s += sampleAt(env, ref + phi + k * P);
      if (s > best.score) best = { score: s, bpm, phi };
    }
  }
  return best;
}

function combScore(env, ref, i0, i1, bpm, phi, fps) {
  const P = 60 * fps / bpm;
  let s = 0;
  for (let k = Math.ceil((i0 - ref - phi) / P), kMax = Math.floor((i1 - ref - phi) / P); k <= kMax; k++) s += sampleAt(env, ref + phi + k * P);
  return s;
}

function refineTempo(kickEnv, fps, bpm0) {
  const n = kickEnv.length;
  const w1 = Math.min(n, Math.round(20 * fps));
  // Reference window: 20 s with the strongest kick activity.
  let ref = 0;
  if (n > w1) {
    const stepW = Math.round(5 * fps);
    let sum = 0, bestSum = -1;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + kickEnv[i];
    for (let s = 0; s + w1 <= n; s += stepW) { sum = pre[s + w1] - pre[s]; if (sum > bestSum) { bestSum = sum; ref = s; } }
  }
  const P0 = 60 * fps / bpm0;
  let fit = combFit(kickEnv, ref, ref, ref + w1, bpm0, 1.25, 0.02, P0 / 2, P0 / 2, 0.5, fps);
  const w2 = Math.round(80 * fps);
  if (n > w1 * 1.5) {
    const a = Math.max(0, ref - Math.round((w2 - w1) / 2)), b = Math.min(n, a + w2);
    fit = combFit(kickEnv, ref, a, b, fit.bpm, 0.08, 0.004, fit.phi, 2, 0.25, fps);
  }
  if (n > w2 * 1.5) fit = combFit(kickEnv, ref, 0, n, fit.bpm, 0.02, 0.001, fit.phi, 1.5, 0.25, fps);

  // Electronic productions are almost always on integer (or .5) tempos; snap
  // when the snapped grid explains the onsets equally well.
  let bpm = fit.bpm, phi = fit.phi, snapped = false;
  for (const q of [1, 0.5]) {
    const r = Math.round(bpm / q) * q;
    if (Math.abs(r - bpm) > 0.06 || r === bpm) continue;
    const alt = combFit(kickEnv, ref, 0, n, r, 0, 1, phi, 2.5, 0.25, fps);
    if (alt.score >= 0.97 * fit.score) { bpm = r; phi = alt.phi; snapped = true; break; }
  }
  if (!snapped) bpm = Math.round(bpm * 1000) / 1000;
  return { bpm, phi, ref, score: combScore(kickEnv, ref, 0, n, bpm, phi, fps) };
}

// Time-domain refinement of the beat phase: median position of the steepest
// energy rise around predicted beats. Returns a correction in seconds.
function refineOffset(mono, sr, beatTimes, strengths) {
  const w = Math.max(2, Math.round(0.002 * sr));
  const span = Math.round(0.03 * sr);
  const thr = percentile(strengths, 0.6);
  const picks = [];
  for (let i = 0; i < beatTimes.length && picks.length < 600; i++) if (strengths[i] >= thr && strengths[i] > 0) picks.push(beatTimes[i]);
  const devs = [];
  for (const t of picks) {
    const c = Math.round(t * sr);
    const a = c - span - w, b = c + span + w;
    if (a < 0 || b >= mono.length) continue;
    // Running energy over w samples.
    let e = 0;
    const en = new Float32Array(b - a);
    for (let i = a; i < b; i++) {
      e += mono[i] * mono[i];
      if (i - w >= a) e -= mono[i - w] * mono[i - w];
      en[i - a] = e;
    }
    let bestD = 0, bestI = -1;
    for (let i = w; i < en.length - w; i++) {
      const d = en[i + w - 1] - en[i - 1];
      if (d > bestD) { bestD = d; bestI = i; }
    }
    if (bestI >= 0) devs.push((a + bestI - c) / sr);
  }
  if (devs.length < 3) return 0;
  return median(devs);
}

// ---------- onsets ----------
function pickOnsets(env, fps, minGapSec, k = 2.5) {
  const n = env.length;
  const med = median(env.filter ? env : Array.from(env));
  const nz = [];
  for (let i = 0; i < n; i++) if (env[i] > 0) nz.push(env[i]);
  const thr = Math.max(med, percentile(nz, 0.5) * k * 0.4, percentile(nz, 0.9) * 0.3);
  const gap = Math.max(1, Math.round(minGapSec * fps));
  const out = [];
  for (let i = 1; i < n - 1; i++) {
    if (env[i] > thr && env[i] >= env[i - 1] && env[i] > env[i + 1]) {
      if (out.length && i - out[out.length - 1].i < gap) {
        if (env[i] > out[out.length - 1].v) out[out.length - 1] = { i, v: env[i] };
      } else out.push({ i, v: env[i] });
    }
  }
  return out;
}

// ---------- key ----------
function detectKey(mono, sr) {
  const factor = Math.max(1, Math.floor(sr / 11000));
  const x = decimate(mono, factor), fs = sr / factor;
  const N = 4096;
  if (x.length < N * 2) return null;
  const fft = makeFft(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const frames = Math.floor((x.length - N) / N) + 1;
  const stride = Math.max(1, Math.ceil(frames / 240));
  const chroma = new Float64Array(12), buf = new Float32Array(N), mag = new Float32Array(N / 2 + 1);
  const kA = Math.ceil(65 * N / fs), kB = Math.min(N / 2, Math.floor(2000 * N / fs));
  const pcOf = new Int8Array(kB + 1).fill(-1);
  for (let k = kA; k <= kB; k++) {
    const pitch = 69 + 12 * Math.log2(k * fs / N / 440);
    if (Math.abs(pitch - Math.round(pitch)) <= 0.35) pcOf[k] = ((Math.round(pitch) % 12) + 12) % 12;
  }
  for (let fr = 0; fr < frames; fr += stride) {
    const o = fr * N;
    for (let j = 0; j < N; j++) buf[j] = x[o + j] * win[j];
    fft(buf, mag);
    for (let k = kA; k <= kB; k++) if (pcOf[k] >= 0) chroma[pcOf[k]] += mag[k];
  }
  const total = chroma.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  const corr = (profile, shift) => {
    const mp = mean(profile), mc = total / 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) {
      const a = profile[i] - mp, b = chroma[(i + shift) % 12] - mc;
      num += a * b; da += a * a; db += b * b;
    }
    return num / (Math.sqrt(da * db) || 1);
  };
  const results = [];
  for (let s = 0; s < 12; s++) {
    results.push({ tonic: s, mode: 'major', r: corr(KK_MAJOR, s) });
    results.push({ tonic: s, mode: 'minor', r: corr(KK_MINOR, s) });
  }
  results.sort((a, b) => b.r - a.r);
  const best = results[0];
  return {
    tonic: NOTE_NAMES[best.tonic], mode: best.mode,
    name: NOTE_NAMES[best.tonic] + (best.mode === 'minor' ? 'm' : ''),
    camelot: (best.mode === 'minor' ? CAMELOT_MINOR[best.tonic] + 'A' : CAMELOT_MAJOR[best.tonic] + 'B'),
    confidence: Math.max(0, Math.min(1, (best.r - results[1].r) * 4 + Math.max(0, best.r) * 0.5)),
    estimate: true
  };
}

// Camelot-wheel neighbours that mix harmonically.
export function compatibleKeys(camelot) {
  const m = /^(\d{1,2})([AB])$/.exec(camelot || '');
  if (!m) return [];
  const n = Number(m[1]), l = m[2];
  const wrap = v => ((v - 1 + 12) % 12) + 1;
  return [`${n}${l}`, `${wrap(n + 1)}${l}`, `${wrap(n - 1)}${l}`, `${n}${l === 'A' ? 'B' : 'A'}`];
}

export function keysCompatible(a, b) {
  return !!a && !!b && compatibleKeys(a).includes(b);
}

// ---------- structure ----------
function analyzeStructure(f, envs, bpm, firstDownbeat, phraseAnchor, duration) {
  const fps = f.fps;
  const barSec = 240 / bpm;
  const nBars = Math.floor((duration - firstDownbeat) / barSec + 1e-6);
  if (nBars < 8) return { sections: [], loopCandidates: [], bars: [] };
  const toFrame = t => Math.max(0, Math.min(f.n, Math.round(f.toFrame(t))));
  const bars = [];
  for (let b = 0; b < nBars; b++) {
    const t0 = firstDownbeat + b * barSec;
    const a = toFrame(t0), e = Math.max(a + 1, toFrame(t0 + barSec));
    let lo = 0, md = 0, hi = 0, rms = 0, on = 0;
    for (let i = a; i < e && i < f.n; i++) { lo += f.eLow[i]; md += f.eMid[i]; hi += f.eHigh[i]; rms += f.rms[i]; on += envs.perc[i]; }
    const cnt = e - a;
    let ks = 0;
    for (let q = 0; q < 4; q++) {
      const c = toFrame(t0 + q * barSec / 4);
      let m = 0;
      for (let i = Math.max(0, c - 3); i <= Math.min(f.n - 1, c + 3); i++) if (envs.low[i] > m) m = envs.low[i];
      ks += m;
    }
    bars.push({ low: dB(lo / cnt), mid: dB(md / cnt), high: dB(hi / cnt), rms: dB(rms / cnt), density: on / cnt, kickStrength: ks / 4 });
  }
  const kickRef = percentile(bars.map(b => b.kickStrength), 0.9);
  for (const b of bars) b.kick = kickRef > 0 && b.kickStrength > 0.35 * kickRef;
  const rmsRef = percentile(bars.map(b => b.rms), 0.9);
  const highRef = percentile(bars.map(b => b.high), 0.9);
  const midRef = percentile(bars.map(b => b.mid), 0.9);
  const densRef = median(bars.map(b => b.density));

  const phraseBar = Math.round((phraseAnchor - firstDownbeat) / barSec);
  const align = ((phraseBar % 4) + 4) % 4;
  const avg = (a, b, key) => { let s = 0, c = 0; for (let i = Math.max(0, a); i < Math.min(nBars, b); i++) { s += bars[i][key]; c++; } return c ? s / c : 0; };
  const kickRatio = (a, b) => { let s = 0, c = 0; for (let i = Math.max(0, a); i < Math.min(nBars, b); i++) { s += bars[i].kick ? 1 : 0; c++; } return c ? s / c : 0; };
  const novelty = [];
  for (let c = align || 4; c < nBars; c += 4) {
    const span = Math.min(4, c, nBars - c);
    if (span < 1) continue;
    let d = 0;
    for (const key of ['low', 'mid', 'high', 'rms']) d += Math.min(12, Math.abs(avg(c, c + span, key) - avg(c - span, c, key)));
    d += 12 * Math.abs(kickRatio(c, c + span) - kickRatio(c - span, c));
    novelty.push({ bar: c, d });
  }
  const dv = novelty.map(x => x.d);
  const m = mean(dv), sd = Math.sqrt(mean(dv.map(v => (v - m) * (v - m))));
  const thr = Math.max(5, Math.min(m + 0.5 * sd, 10));
  const cuts = [0];
  for (let i = 0; i < novelty.length; i++) {
    const x = novelty[i];
    if (x.d < thr) continue;
    if (i > 0 && novelty[i - 1].d > x.d && novelty[i - 1].d >= thr) continue;
    if (i + 1 < novelty.length && novelty[i + 1].d > x.d) continue;
    if (x.bar - cuts[cuts.length - 1] >= 4) cuts.push(x.bar);
  }
  cuts.push(nBars);

  const segs = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i], b = cuts[i + 1];
    segs.push({
      a, b, kick: kickRatio(a, b), rms: avg(a, b, 'rms') - rmsRef, high: avg(a, b, 'high') - highRef, mid: avg(a, b, 'mid') - midRef,
      density: avg(a, b, 'density'), rise: avg(a + Math.floor((b - a) * 0.6), b, 'rms') - avg(a, a + Math.max(1, Math.ceil((b - a) * 0.4)), 'rms')
    });
  }
  const maxKickRms = Math.max(...segs.filter(s => s.kick >= 0.5).map(s => s.rms), -Infinity);
  let seenKick = false;
  segs.forEach((s, i) => {
    const hasKick = s.kick >= 0.5, last = i === segs.length - 1, next = segs[i + 1];
    let label, conf = 0.55;
    if (!hasKick) {
      if (!seenKick) { label = 'Intro'; conf = 0.7; }
      else if (last) { label = 'Outro'; conf = 0.7; }
      else if (next && next.kick >= 0.5 && s.rise > 2) { label = 'Build-up'; conf = 0.5; }
      else if (s.mid > -3 && s.high < -6 && s.density < densRef * .7 && s.rms > -12) { label = 'Vocal Section'; conf = .25; }
      else if (s.density > 0.8 * densRef && s.rms > -10) { label = 'Percussion'; conf = 0.4; }
      else { label = 'Breakdown'; conf = 0.65; }
    } else {
      const prev = segs[i - 1];
      const early = s.a < nBars * 0.25;
      if (!seenKick && early && (s.high < -4 || s.mid < -4)) { label = 'Drum Intro'; conf = 0.55; }
      else if (prev && prev.label && ['Breakdown', 'Build-up'].includes(prev.label)) { label = 'Drop'; conf = 0.6; }
      else if (last && (s.rms < -2.5 || s.a > nBars * 0.8)) { label = 'Outro'; conf = 0.5; }
      else if (s.mid < -6 && s.high < -6) { label = 'Bass Section'; conf = 0.35; }
      else { label = 'Main Groove'; conf = 0.5; }
      seenKick = true;
    }
    s.label = label; s.confidence = conf;
  });
  for (const s of segs) if (s.kick >= 0.5 && ['Main Groove', 'Drop'].includes(s.label) && s.rms >= maxKickRms - 0.75 && s.rms > -1.5 && s.b - s.a >= 8) { if (s.label === 'Main Groove') { s.label = 'Peak-time'; s.confidence = 0.4; } s.peak = true; }

  const sections = segs.map(s => ({
    label: s.label, start: firstDownbeat + s.a * barSec, end: firstDownbeat + s.b * barSec, bars: s.b - s.a,
    confidence: s.confidence, hasKick: s.kick >= 0.5, energyDb: Math.round(s.rms * 10) / 10, peak: !!s.peak, estimate: true
  }));
  if (firstDownbeat > barSec / 2 && sections.length) sections[0].start = Math.min(sections[0].start, firstDownbeat);

  // Loop candidates: bar-aligned windows inside kick sections with the most
  // stable bar-to-bar features.
  const loopCandidates = [];
  for (const len of [4, 8, 16]) {
    let best = null;
    for (const s of segs) {
      if (s.kick < 0.9) continue;
      for (let a = s.a; a + len <= s.b; a += 4) {
        let v = 0;
        for (const key of ['low', 'mid', 'high', 'rms']) {
          const mu = avg(a, a + len, key);
          for (let i = a; i < a + len; i++) v += (bars[i][key] - mu) ** 2;
        }
        const score = avg(a, a + len, 'rms') - rmsRef - v / len;
        if (!best || score > best.score) best = { score, a };
      }
    }
    if (best) loopCandidates.push({ bars: len, start: firstDownbeat + best.a * barSec, end: firstDownbeat + (best.a + len) * barSec, estimate: true });
  }
  return { sections, loopCandidates, bars: bars.map(b => ({ rms: Math.round(b.rms * 10) / 10, kick: b.kick })) };
}

// Suggest useful DJ tool regions from the analysis (times in seconds).
export function suggestTools(analysis, duration) {
  const out = [];
  if (!analysis?.bpm) return out;
  const barSec = 240 / analysis.bpm;
  const add = (name, start, bars, kind) => {
    const end = start + bars * barSec;
    if (start >= -1e-6 && end <= duration + 1e-3 && bars > 0) out.push({ name, start: Math.max(0, start), end: Math.min(duration, end), bars, kind });
  };
  const secs = analysis.sections || [];
  const firstKick = secs.find(s => s.hasKick);
  if (firstKick) add('Intro Tool', firstKick.start, firstKick.bars >= 32 ? 32 : Math.min(16, firstKick.bars), 'Intro Tools');
  const drumIntro = secs.find(s => s.label === 'Drum Intro');
  if (drumIntro && drumIntro.bars >= 8) add('Drum Loop', drumIntro.start, 8, 'Drum Loops');
  const lastKick = [...secs].reverse().find(s => s.hasKick);
  if (lastKick && lastKick !== firstKick) { const bars = Math.min(lastKick.bars >= 32 ? 32 : 16, lastKick.bars); add('Outro Tool', lastKick.end - bars * barSec, bars, 'Outro Tools'); }
  let breaks = 0;
  for (let i = 0; i < secs.length && breaks < 2; i++) {
    if (secs[i].label !== 'Breakdown' && secs[i].label !== 'Build-up') continue;
    let j = i;
    while (j + 1 < secs.length && ['Breakdown', 'Build-up'].includes(secs[j + 1].label)) j++;
    add('Break Tool' + (breaks ? ' ' + (breaks + 1) : ''), secs[i].start, Math.round((secs[j].end - secs[i].start) / barSec), 'Break Tools');
    breaks++; i = j;
  }
  const peak = secs.find(s => s.peak);
  if (peak && peak.bars >= 16) add('Peak Loop', peak.start, 16, 'Drum Loops');
  for (const c of analysis.loopCandidates || []) if (c.bars <= 8) add(`Groove Loop ${c.bars} Bars`, c.start, c.bars, 'Drum Loops');
  return out;
}

// ---------- main entry ----------
export function analyzeTrack(channels, sampleRate, opts = {}) {
  const progress = opts.onProgress || null;
  const duration = channels[0].length / sampleRate;
  let peak = 0, sq = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; sq += c[i] * c[i]; }
  const rms = Math.sqrt(sq / (channels[0].length * channels.length || 1));
  const result = {
    version: 4, duration, sampleRate,
    peak, peakDb: 20 * Math.log10(peak + 1e-12), rmsDb: 20 * Math.log10(rms + 1e-12),
    bpm: 0, confidence: 0, candidates: [], beatOffset: 0, firstDownbeat: 0, downbeatConfidence: 0, phraseAnchor: 0,
    kickOnsets: [], percOnsets: [], drift: { maxMs: 0, variable: false, points: [] }, key: null, sections: [], loopCandidates: [], bars: []
  };
  if (duration < 0.5 || peak < 1e-5) return result;

  const factor = sampleRate >= 40000 ? Math.round(sampleRate / 22050) : 1;
  const mono = decimate(mixMono(channels), factor), sr = sampleRate / factor;
  const f = computeFeatures(mono, sr, progress);
  if (f.n < 16) return result;
  const envs = onsetEnvelopes(f);
  const fps = f.fps;
  // Spectral flux reacts when an onset enters the analysis window.
  const frameTime = f.toTime;
  progress?.(0.62);

  const tempo = estimateTempo(envs.env, fps);
  if (!tempo.candidates.length) return result;
  let bpm0 = tempo.candidates[0].bpm;
  if (opts.hintBpm > 0) {
    // Prefer the candidate octave closest to an explicit hint.
    let h = bpm0;
    while (h * Math.SQRT2 < opts.hintBpm) h *= 2;
    while (h > opts.hintBpm * Math.SQRT2) h /= 2;
    bpm0 = h;
  }
  const fit = refineTempo(envs.kick, fps, bpm0);
  let bpm = fit.bpm;
  progress?.(0.75);

  // Short files that are an exact power-of-two number of bars are loops:
  // trust the loop length over the onset fit.
  let loopBars = 0;
  if (duration < 150) {
    for (const bars of [1, 2, 4, 8, 16, 32, 64]) {
      const lb = 240 * bars / duration;
      if (Math.abs(lb - bpm) / bpm < 0.012) { bpm = Math.round(lb * 1000) / 1000; loopBars = bars; if (Math.abs(bpm - Math.round(bpm)) < 0.02) bpm = Math.round(bpm); break; }
    }
  }
  const P = 60 / bpm;
  const PF = P * fps;
  let phi = fit.phi;
  if (bpm !== fit.bpm) phi = combFit(envs.kick, fit.ref, 0, f.n, bpm, 0, 1, fit.phi, PF / 2, 0.5, fps).phi;

  // Beat times (seconds), then precise phase from the time domain.
  let t0 = frameTime(fit.ref + phi);
  t0 -= Math.floor(t0 / P) * P;
  const strengthAt = t => {
    const c = f.toFrame(t);
    let m = 0;
    for (let i = Math.max(0, Math.floor(c) - 2); i <= Math.min(f.n - 1, Math.ceil(c) + 2); i++) if (envs.kick[i] > m) m = envs.kick[i];
    return m;
  };
  let beatTimes = [];
  for (let k = 0; t0 + k * P < duration; k++) beatTimes.push(t0 + k * P);
  let strengths = beatTimes.map(strengthAt);
  const corr = refineOffset(mono, sr, beatTimes, strengths);
  t0 += corr;
  t0 -= Math.floor(t0 / P + 1e-9) * P;
  if (P - t0 < 0.002) t0 = 0;
  if (loopBars && (t0 < 0.012 || P - t0 < 0.012)) t0 = 0;
  beatTimes = [];
  for (let k = 0; t0 + k * P < duration; k++) beatTimes.push(t0 + k * P);
  strengths = beatTimes.map(strengthAt);
  const nb = beatTimes.length;

  // Candidates incl. half/double time.
  const seen = new Set();
  const cands = [];
  const pushCand = (v, score, relation) => {
    if (!(v >= 30 && v <= 300)) return;
    const key = Math.round(v * 10);
    if (seen.has(key)) return;
    seen.add(key);
    cands.push({ bpm: Math.round(v * 100) / 100, score: Math.round(score * 1000) / 1000, relation });
  };
  const topScore = tempo.candidates[0].score || 1;
  pushCand(bpm, 1, 'detected');
  pushCand(bpm / 2, 0, 'half-time');
  pushCand(bpm * 2, 0, 'double-time');
  for (const c of tempo.candidates.slice(1)) pushCand(c.bpm, c.score / topScore, 'alternative');
  const second = tempo.candidates.find(c => { const r = c.bpm / tempo.candidates[0].bpm; return ![0.5, 1, 2].some(q => Math.abs(r - q) < 0.05); });
  const margin = second ? 1 - second.score / topScore : 1;
  const hitRatio = nb ? strengths.filter(s => s > 0.25 * percentile(strengths, 0.9)).length / nb : 0;
  result.bpm = bpm;
  result.confidence = Math.max(0, Math.min(1, 0.45 * Math.min(1, tempo.acfNorm * 1.6) + 0.3 * margin + 0.25 * hitRatio));
  result.candidates = cands;
  result.beatOffset = t0;
  result.loopBars = loopBars;
  progress?.(0.82);

  // Downbeat / phrase estimate from beat-synchronous spectral novelty.
  const bandDb = [];
  for (let b = 0; b < nb; b++) {
    const a = Math.max(0, Math.round(f.toFrame(beatTimes[b]))), e = Math.min(f.n, Math.max(a + 1, Math.round(f.toFrame(beatTimes[b] + P))));
    let lo = 0, md = 0, hi = 0;
    for (let i = a; i < e; i++) { lo += f.eLow[i]; md += f.eMid[i]; hi += f.eHigh[i]; }
    const cnt = Math.max(1, e - a);
    bandDb.push([dB(lo / cnt), dB(md / cnt), dB(hi / cnt)]);
  }
  let barPhase = 0, phrasePhase = 0, dbConf = 0;
  if (nb >= 72) {
    const nov = new Float32Array(nb);
    for (let b = 4; b <= nb - 4; b++) {
      let d = 0;
      for (let band = 0; band < 3; band++) {
        let x = 0, y = 0;
        for (let j = 0; j < 4; j++) { x += bandDb[b + j][band]; y += bandDb[b - 1 - j][band]; }
        d += Math.min(12, Math.abs(x - y) / 4);
      }
      nov[b] = d;
    }
    const score = new Float64Array(32);
    for (let p = 0; p < 32; p++) { let s = 0, c = 0; for (let b = p; b < nb; b += 32) { s += nov[b]; c++; } score[p] = c ? s / c : 0; }
    let bestP = 0;
    for (let p = 1; p < 32; p++) if (score[p] > score[bestP]) bestP = p;
    const med = median(score);
    dbConf = score[bestP] > 0 ? Math.max(0, Math.min(1, (score[bestP] - med) / score[bestP])) : 0;
    if (dbConf >= 0.3) { phrasePhase = bestP; barPhase = bestP % 4; }
  }
  if (dbConf < 0.3) {
    // Fallback: first beat carrying a kick is assumed to be a downbeat.
    const ref = percentile(strengths, 0.9);
    const first = strengths.findIndex(s => s > 0.4 * ref);
    barPhase = first > 0 ? first % 4 : 0;
    phrasePhase = first > 0 ? first % 32 : 0;
  }
  result.firstDownbeat = t0 + barPhase * P;
  result.phraseAnchor = t0 + phrasePhase * P;
  result.downbeatConfidence = dbConf;
  result.downbeatEstimate = true;

  // Onsets.
  const kicks = pickOnsets(envs.low, fps, 0.07);
  const kickFrames = new Set(kicks.map(k => k.i));
  const percs = pickOnsets(envs.perc, fps, 0.04).filter(p => { for (let d = -3; d <= 3; d++) if (kickFrames.has(p.i + d)) return false; return true; });
  const lead = corr;
  result.kickOnsets = kicks.slice(0, 20000).map(k => Math.round((frameTime(k.i) + lead) * 1000) / 1000);
  result.percOnsets = percs.slice(0, 40000).map(k => Math.round((frameTime(k.i) + lead) * 1000) / 1000);

  // Tempo drift: local phase deviation of the kick envelope vs. the grid,
  // evaluated only where the grid actually carries kicks.
  const blocks = [];
  const blockBeats = 16;
  for (let b = 0; b + blockBeats <= nb; b += blockBeats) {
    const base = f.toFrame(beatTimes[b] - corr);
    let best = { s: -1, d: 0 }, zero = 0;
    for (let d = -PF / 8; d <= PF / 8; d += 0.5) {
      let s = 0;
      for (let k = 0; k < blockBeats; k++) s += sampleAt(envs.low, base + d + k * PF);
      if (Math.abs(d) < 0.76) zero = Math.max(zero, s);
      if (s > best.s) best = { s, d };
    }
    blocks.push({ time: beatTimes[b], zero, best });
  }
  const zeroRef = percentile(blocks.map(b => b.zero), 0.75);
  const points = blocks.filter(b => b.zero > 0 && b.zero >= 0.4 * zeroRef)
    .map(b => ({ time: b.time, ms: b.best.s > 1.2 * b.zero ? Math.round(b.best.d / fps * 10000) / 10 : 0 }));
  const maxMs = points.reduce((m, p) => Math.max(m, Math.abs(p.ms)), 0);
  // Share of kick onsets that land on the 1/16 grid. A constant-tempo grid
  // explains nearly all kicks; a low share means the tempo is not constant.
  let onGrid = 0;
  for (const t of result.kickOnsets) {
    const q = P / 4;
    const d = Math.abs(((t - t0) % q + q) % q);
    if (Math.min(d, q - d) < 0.018) onGrid++;
  }
  const gridFit = result.kickOnsets.length ? onGrid / result.kickOnsets.length : 1;
  const variable = maxMs > 25 || (result.kickOnsets.length >= 16 && gridFit < 0.72);
  result.drift = { maxMs, gridFit: Math.round(gridFit * 1000) / 1000, variable, points: points.filter((_, i) => i % Math.max(1, Math.ceil(points.length / 200)) === 0) };
  if (variable) result.confidence = Math.min(result.confidence, 0.4);
  progress?.(0.9);

  if (opts.key !== false) result.key = detectKey(mono, sr);
  if (opts.structure !== false) {
    const st = analyzeStructure(f, envs, bpm, result.firstDownbeat - Math.floor(result.firstDownbeat / (4 * P) + 1e-9) * 4 * P, result.phraseAnchor, duration);
    result.sections = st.sections; result.loopCandidates = st.loopCandidates; result.bars = st.bars;
  }
  result.firstDownbeat -= Math.floor(result.firstDownbeat / (4 * P) + 1e-9) * 4 * P;
  progress?.(1);
  return result;
}
