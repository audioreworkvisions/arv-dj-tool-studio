// Beatmatching math: tempo ratios and phase-locked source positions derived
// from the master beat position.

export function tempoRatio(masterBpm, sourceBpm) {
  if (!(masterBpm > 0) || !(sourceBpm > 0)) return 1;
  return masterBpm / sourceBpm;
}

// Fold a detected tempo into the octave closest to the master tempo
// (half-time / double-time correction for sync purposes).
export function foldToTempo(sourceBpm, masterBpm) {
  if (!(sourceBpm > 0) || !(masterBpm > 0)) return sourceBpm;
  let bpm = sourceBpm;
  while (bpm * Math.SQRT2 < masterBpm) bpm *= 2;
  while (bpm > masterBpm * Math.SQRT2) bpm /= 2;
  return bpm;
}

const mod = (x, m) => ((x % m) + m) % m;

// Position inside the loop (in source beats) for a synced voice.
export function loopPhaseBeats({ beat, launchBeat, phaseOffset = 0, loopBeats }) {
  const elapsed = beat - launchBeat + phaseOffset;
  if (!(loopBeats > 0)) return Math.max(0, elapsed);
  return mod(elapsed, loopBeats);
}

// Source position in seconds for a synced voice at master beat `beat`.
// For one-shots (loopBeats = 0) the result may exceed the region end.
export function sourceOffsetSeconds({ beat, launchBeat, phaseOffset = 0, loopBeats, regionStart, sourceBpm }) {
  return regionStart + loopPhaseBeats({ beat, launchBeat, phaseOffset, loopBeats }) * 60 / sourceBpm;
}

export function regionBeats(regionStart, regionEnd, sourceBpm) {
  return (regionEnd - regionStart) * sourceBpm / 60;
}

// Output-time error (seconds) between where a voice is and where the master
// clock says it should be; wraps around the loop length.
export function phaseErrorSeconds({ actualSourcePos, expectedSourcePos, loopSeconds, rate }) {
  let d = actualSourcePos - expectedSourcePos;
  if (loopSeconds > 0) {
    d = mod(d + loopSeconds / 2, loopSeconds) - loopSeconds / 2;
  }
  return d / (rate || 1);
}

export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}
