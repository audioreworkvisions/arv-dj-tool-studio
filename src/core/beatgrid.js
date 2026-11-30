// Editable beatgrid. The grid is defined by a tempo and an anchor time that
// lies on a downbeat. Beat times are computed as anchor + k * period, never by
// repeated addition, so there is no accumulated floating-point error.

import { BEATS_PER_BAR, BARS_PER_PHRASE } from './clock.js';

export function createGrid(bpm = 142, anchor = 0) {
  return { bpm, anchor, phraseAnchor: anchor, locked: false, source: 'manual' };
}

export const period = g => 60 / g.bpm;
export const beatTime = (g, k) => g.anchor + k * 60 / g.bpm;
export const beatIndexAt = (g, t) => (t - g.anchor) * g.bpm / 60;

export function snapTime(g, t, quantBeats) {
  if (!(quantBeats > 0) || !(g.bpm > 0)) return t;
  const k = Math.round(beatIndexAt(g, t) / quantBeats) * quantBeats;
  return beatTime(g, k);
}

export function snapFrame(g, frame, sampleRate, quantBeats) {
  return Math.round(snapTime(g, frame / sampleRate, quantBeats) * sampleRate);
}

// Bar / beat numbering relative to the first downbeat at or after 0.
export function barPosition(g, t) {
  const p = period(g);
  const barLen = p * BEATS_PER_BAR;
  const firstDownbeat = g.anchor - Math.floor(g.anchor / barLen + 1e-9) * barLen;
  const beats = Math.floor((t - firstDownbeat) / p + 1e-6);
  const bar = Math.floor(beats / BEATS_PER_BAR);
  return { bar: bar + 1, beat: ((beats % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR + 1 };
}

export function isPhraseStart(g, k) {
  const len = BEATS_PER_BAR * BARS_PER_PHRASE;
  const rel = Math.round(k - beatIndexAt(g, g.phraseAnchor ?? g.anchor));
  return ((rel % len) + len) % len === 0;
}

function editable(g) {
  if (g.locked) throw new Error('Beatgrid ist gesperrt');
}

export function setBpm(g, bpm) {
  editable(g);
  if (!(bpm >= 20 && bpm <= 300)) throw new Error('BPM außerhalb 20–300');
  return { ...g, bpm, source: 'manual' };
}
export const halfBpm = g => setBpm(g, g.bpm / 2);
export const doubleBpm = g => setBpm(g, g.bpm * 2);

export function shiftGrid(g, seconds) {
  editable(g);
  return { ...g, anchor: g.anchor + seconds, phraseAnchor: (g.phraseAnchor ?? g.anchor) + seconds, source: 'manual' };
}

// Move the nearest beat line exactly onto `t` (keeps the bar phase).
export function setMarkerAt(g, t) {
  editable(g);
  const k = Math.round(beatIndexAt(g, t));
  return shiftGrid(g, t - beatTime(g, k));
}

// Declare `t` as a downbeat (bar phase and phrase start).
export function setDownbeatAt(g, t) {
  editable(g);
  return { ...g, anchor: t, phraseAnchor: t, source: 'manual' };
}

// Expand / contract around the anchor.
export function stretchGrid(g, bpmDelta) {
  return setBpm(g, g.bpm + bpmDelta);
}

// Visible grid lines for rendering, with a stride that keeps lines at least
// `minPx` apart.
export function visibleLines(g, left, right, pxPerSecond, minPx = 7) {
  const p = period(g);
  if (!(p > 0)) return [];
  let stride = 1;
  const px = p * pxPerSecond;
  if (px < minPx) {
    stride = BEATS_PER_BAR;
    while (px * stride < minPx) stride *= 2;
  }
  const lines = [];
  let k = Math.ceil(beatIndexAt(g, left) / stride) * stride;
  for (; beatTime(g, k) <= right && lines.length < 4000; k += stride) {
    const m = ((k % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
    lines.push({ k, time: beatTime(g, k), downbeat: m === 0, phrase: m === 0 && isPhraseStart(g, k) });
  }
  return lines;
}

export function barsBetween(g, a, b) {
  return (b - a) * g.bpm / 60 / BEATS_PER_BAR;
}
