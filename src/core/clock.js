// Master clock math. Pure functions/classes, no Web Audio dependency, so the
// same code drives the live engine, offline rendering and the unit tests.

export const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 8;

// Quantization / loop-length values expressed in beats.
export const QUANT = Object.freeze({
  off: 0,
  '1/16': 1 / 16,
  '1/8': 1 / 8,
  '1/4': 1 / 4,
  '1/2': 1 / 2,
  '1 beat': 1,
  '2 beats': 2,
  '1 bar': 4,
  '2 bars': 8,
  '4 bars': 16,
  '8 bars': 32,
  '16 bars': 64,
  '32 bars': 128,
  '64 bars': 256,
  '128 bars': 512
});

export const QUANT_GRID = ['off', '1/16', '1/8', '1/4', '1/2', '1 beat', '1 bar', '2 bars', '4 bars', '8 bars', '16 bars', '32 bars', '64 bars'];
export const LOOP_LENGTHS = ['1/4', '1/2', '1 beat', '2 beats', '1 bar', '2 bars', '4 bars', '8 bars', '16 bars', '32 bars', '64 bars'];
export const RECORD_LENGTHS = ['free', '1 bar', '2 bars', '4 bars', '8 bars', '16 bars', '32 bars', '64 bars', '128 bars'];

export function clampBpm(bpm) {
  const v = Number(bpm);
  if (!Number.isFinite(v)) throw new Error('Ungültiger BPM-Wert');
  return Math.min(300, Math.max(20, v));
}

// Piecewise-linear tempo map with a single active segment. Beat positions are
// always computed as anchor + elapsed * rate (never accumulated per tick), so
// there is no drift regardless of how long the transport runs.
export class TempoMap {
  constructor(bpm = 142) {
    this.bpm = clampBpm(bpm);
    this.t0 = 0;
    this.b0 = 0;
  }
  beatAt(time) {
    return this.b0 + (time - this.t0) * this.bpm / 60;
  }
  timeAt(beat) {
    return this.t0 + (beat - this.b0) * 60 / this.bpm;
  }
  // Re-anchor at `time` keeping the beat position continuous.
  setBpm(bpm, time) {
    const beat = this.beatAt(time);
    this.t0 = time;
    this.b0 = beat;
    this.bpm = clampBpm(bpm);
  }
  reset(time, beat = 0) {
    this.t0 = time;
    this.b0 = beat;
  }
  get secondsPerBeat() {
    return 60 / this.bpm;
  }
}

// First grid line at or after `beat` for a grid spacing of `q` beats.
export function nextGridBeat(beat, q, eps = 1e-9) {
  if (!(q > 0)) return beat;
  return Math.ceil((beat - eps) / q) * q;
}

export function nearestGridBeat(beat, q) {
  if (!(q > 0)) return beat;
  return Math.round(beat / q) * q;
}

export function positionOf(beat, beatsPerBar = BEATS_PER_BAR, barsPerPhrase = BARS_PER_PHRASE) {
  const b = Math.max(0, beat);
  const whole = Math.floor(b + 1e-9);
  const bar = Math.floor(whole / beatsPerBar);
  return {
    bar: bar + 1,
    beat: (whole % beatsPerBar) + 1,
    phrase: Math.floor(bar / barsPerPhrase) + 1,
    barInPhrase: (bar % barsPerPhrase) + 1,
    fraction: b - whole
  };
}

export function beatsToSeconds(beats, bpm) {
  return beats * 60 / bpm;
}

// Exact frame count for a beat-based length; used for recording lengths.
export function beatsToFrames(beats, bpm, sampleRate) {
  return Math.round(beats * 60 * sampleRate / bpm);
}

export function tapTempo(tapTimesSeconds) {
  const t = tapTimesSeconds.filter(Number.isFinite);
  if (t.length < 2) return null;
  const recent = t.slice(-8);
  const span = recent[recent.length - 1] - recent[0];
  if (!(span > 0)) return null;
  const bpm = 60 * (recent.length - 1) / span;
  return bpm >= 20 && bpm <= 300 ? bpm : null;
}
