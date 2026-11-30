// Versioned project file schema with validation and migration.

export const PROJECT_SCHEMA = 2;
export const PROJECT_EXT = 'arvproj';

export const TRACK_COLORS = ['#42d3b3', '#5aa9ff', '#f2a83b', '#e8607a', '#a98bff', '#7fd35a', '#ff8a4c', '#4cd0e0'];

export function defaultTrackState(index = 0) {
  return {
    name: `Track ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    source: null,
    sourceBpm: 0,
    bpmManual: false,
    sync: true,
    keyLock: false,
    pitch: 0,
    loop: true,
    reverse: false,
    quantize: true,
    regionStart: 0,
    regionEnd: 0,
    startOffset: 0,
    phaseOffset: 0,
    loopLength: 'full',
    volume: 0.8,
    gainDb: 0,
    pan: 0,
    mute: false,
    solo: false,
    eqLow: 0, eqMid: 0, eqHigh: 0,
    hpf: 20, lpf: 20000,
    sendDelay: 0, sendReverb: 0
  };
}

export function createProject() {
  return {
    app: 'ARV DJ Tool Studio',
    schema: PROJECT_SCHEMA,
    name: 'Neues Projekt',
    notes: '',
    createdAt: new Date().toISOString(),
    savedAt: null,
    master: { bpm: 142, quantize: '1 bar', volume: 0.85, metronome: false, limiter: true, compressor: false },
    fx: { delayBeats: 0.75, delayFeedback: 0.45, reverbSeconds: 2.2 },
    recorder: { length: '4 bars', source: 'master', preRollBars: 0, feedback: 1, tailWrap: false },
    tracks: Array.from({ length: 8 }, (_, i) => defaultTrackState(i)),
    cutter: null
  };
}

// Sources reference audio either by absolute path or by an asset file that is
// stored next to the project ({ type: 'asset', file }).
function validSource(s) {
  if (s === null || s === undefined) return true;
  if (typeof s !== 'object') return false;
  if (s.type === 'file') return typeof s.path === 'string' && s.path.length > 0;
  if (s.type === 'asset') return typeof s.file === 'string' && /^[\w.\- ]+\.(wav|mp3|flac|aiff?|m4a|ogg)$/i.test(s.file);
  return false;
}

export function migrateProject(input) {
  if (!input || typeof input !== 'object') throw new Error('Projektdatei ist ungültig');
  const p = structuredClone(input);
  const schema = Number(p.schema) || 1;
  if (schema > PROJECT_SCHEMA) throw new Error(`Projekt stammt aus einer neueren Version (Schema ${schema})`);
  if (schema < 2) {
    // Schema 1 (pre-release): flat masterBpm, tracks without mixer fields.
    p.master = { ...(p.master || {}), bpm: Number(p.masterBpm) || Number(p.master?.bpm) || 142 };
    delete p.masterBpm;
    p.schema = 2;
  }
  const base = createProject();
  p.master = { ...base.master, ...(p.master || {}) };
  p.fx = { ...base.fx, ...(p.fx || {}) };
  p.recorder = { ...base.recorder, ...(p.recorder || {}) };
  p.tracks = (Array.isArray(p.tracks) ? p.tracks : []).map((t, i) => ({ ...defaultTrackState(i), ...(t || {}) }));
  while (p.tracks.length < 8) p.tracks.push(defaultTrackState(p.tracks.length));
  p.name = typeof p.name === 'string' ? p.name : base.name;
  p.notes = typeof p.notes === 'string' ? p.notes : '';
  return validateProject(p);
}

export function validateProject(p) {
  if (!p || typeof p !== 'object') throw new Error('Projektdatei ist ungültig');
  if (p.schema !== PROJECT_SCHEMA) throw new Error('Unbekanntes Projektschema');
  if (!(p.master?.bpm >= 20 && p.master.bpm <= 300)) throw new Error('Projekt: Master-BPM ungültig');
  if (!Array.isArray(p.tracks) || p.tracks.length > 64) throw new Error('Projekt: Trackliste ungültig');
  for (const t of p.tracks) {
    if (!validSource(t.source)) throw new Error('Projekt: Audioquelle ungültig');
    if (!(t.regionEnd >= t.regionStart)) throw new Error('Projekt: Loop-Bereich ungültig');
  }
  if (p.cutter && !validSource(p.cutter.source)) throw new Error('Projekt: Cutter-Quelle ungültig');
  if (!validSource(p.recorder?.take)) throw Error('Projekt: Aufnahmequelle ungültig');
  if (p.cutter) {
    const {grid,regions,sections} = p.cutter;
    if (!grid || !(grid.bpm >= 20 && grid.bpm <= 300) || !Number.isFinite(grid.anchor) || !Array.isArray(regions)) throw Error('Projekt: Cutter ungültig');
    for (const r of regions) if (!(Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && r.start >= 0 && r.end > r.start)) throw Error('Projekt: Schnittbereich ungültig');
    if (!Array.isArray(sections)) p.cutter.sections=[];
  }
  return p;
}
