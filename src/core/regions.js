// Non-destructive region model for the audio cutter. Region boundaries are
// integer sample frames of the source buffer; processing is applied only when
// a region is rendered (audition, send to sampler, export).

let counter = 0;
export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + (++counter).toString(36);
}

export const REGION_DEFAULTS = Object.freeze({
  fadeIn: 0.005, fadeOut: 0.005, crossfade: 0, gainDb: 0, normalize: false, normalizeDb: -1, dcRemove: false, color: '#42d3b3', kind: 'tool'
});

export function createRegion(start, end, name = 'DJ Tool', extra = {}) {
  const a = Math.round(Math.min(start, end)), b = Math.round(Math.max(start, end));
  if (!(b > a)) throw new Error('Region ist leer');
  return { id: newId(), name, start: a, end: b, ...REGION_DEFAULTS, ...extra };
}

export function clampRegion(r, totalFrames) {
  const start = Math.max(0, Math.min(totalFrames - 1, Math.round(r.start)));
  const end = Math.max(start + 1, Math.min(totalFrames, Math.round(r.end)));
  return { ...r, start, end };
}

export function duplicateRegion(r, totalFrames, offsetFrames = r.end - r.start) {
  const len = r.end - r.start;
  let start = r.start + offsetFrames;
  if (start + len > totalFrames) start = r.start;
  return { ...r, id: newId(), name: r.name + ' Kopie', start, end: start + len };
}

export function splitRegion(r, frame) {
  const f = Math.round(frame);
  if (!(f > r.start && f < r.end)) throw new Error('Split-Punkt liegt nicht in der Region');
  return [
    { ...r, end: f, name: r.name + ' A', crossfade: 0 },
    { ...r, id: newId(), start: f, name: r.name + ' B', crossfade: 0 }
  ];
}

export function mergeRegions(list) {
  if (list.length < 2) throw new Error('Mindestens zwei Regionen zum Zusammenführen wählen');
  const sorted = [...list].sort((a, b) => a.start - b.start);
  return { ...sorted[0], end: Math.max(...sorted.map(r => r.end)), name: sorted[0].name + ' Merge', fadeOut: sorted[sorted.length - 1].fadeOut };
}

// Nearest rising zero crossing of the mono sum within +-maxSearch frames.
export function nearestZeroCrossing(channels, frame, maxSearch = 2048) {
  const n = channels[0].length;
  const at = i => {
    let s = 0;
    for (const c of channels) s += c[i];
    return s;
  };
  const f = Math.max(1, Math.min(n - 1, Math.round(frame)));
  for (let d = 0; d <= maxSearch; d++) {
    for (const i of d ? [f + d, f - d] : [f]) {
      if (i < 1 || i >= n) continue;
      if (at(i - 1) <= 0 && at(i) > 0) return i;
    }
  }
  return f;
}

export function peakOf(channels, start = 0, end = channels[0].length) {
  let p = 0;
  for (const c of channels) for (let i = start; i < end; i++) { const a = Math.abs(c[i]); if (a > p) p = a; }
  return p;
}

export function rmsOf(channels, start = 0, end = channels[0].length) {
  let s = 0, n = 0;
  for (const c of channels) for (let i = start; i < end; i++) { s += c[i] * c[i]; n++; }
  return n ? Math.sqrt(s / n) : 0;
}

export const dbToGain = db => Math.pow(10, db / 20);
export const gainToDb = g => (g > 0 ? 20 * Math.log10(g) : -Infinity);

// Render a region to new Float32Arrays. The source channels are never modified.
// preRoll/postRoll (frames) extend the audible range for auditioning only.
export function renderRegion(channels, sampleRate, region, { preRoll = 0, postRoll = 0 } = {}) {
  const total = channels[0].length;
  const start = Math.max(0, Math.round(region.start));
  const end = Math.min(total, Math.round(region.end));
  const len = end - start;
  if (!(len > 0)) throw new Error('Region ist leer');
  const pre = Math.min(Math.max(0, Math.round(preRoll)), start);
  const post = Math.min(Math.max(0, Math.round(postRoll)), total - end);
  const out = channels.map(c => c.slice(start, end));

  if (region.dcRemove) {
    for (const o of out) {
      let m = 0;
      for (let i = 0; i < len; i++) m += o[i];
      m /= len;
      for (let i = 0; i < len; i++) o[i] -= m;
    }
  }

  // Loop-seam crossfade: the audio following the region end is blended into
  // the region start so the wrap-around is continuous.
  const xf = Math.min(Math.round((region.crossfade || 0) * sampleRate), Math.floor(len / 2), total - end);
  if (xf > 0) {
    for (let c = 0; c < out.length; c++) {
      const src = channels[c];
      for (let i = 0; i < xf; i++) {
        const w = i / xf;
        out[c][i] = out[c][i] * w + src[end + i] * (1 - w);
      }
    }
  }

  const fi = xf > 0 ? 0 : Math.min(Math.round((region.fadeIn || 0) * sampleRate), Math.floor(len / 2));
  const fo = xf > 0 ? 0 : Math.min(Math.round((region.fadeOut || 0) * sampleRate), Math.floor(len / 2));
  for (const o of out) {
    for (let i = 0; i < fi; i++) o[i] *= i / fi;
    for (let i = 0; i < fo; i++) o[len - 1 - i] *= i / fo;
  }

  let gain = dbToGain(region.gainDb || 0);
  if (region.normalize) {
    const p = peakOf(out);
    if (p > 0) gain = dbToGain(region.normalizeDb ?? -1) / p;
  }
  if (gain !== 1) for (const o of out) for (let i = 0; i < len; i++) o[i] *= gain;

  if (!pre && !post) return out;
  return out.map((o, c) => {
    const full = new Float32Array(pre + len + post);
    full.set(channels[c].subarray(start - pre, start), 0);
    full.set(o, pre);
    full.set(channels[c].subarray(end, end + post), pre + len);
    return full;
  });
}

export function reverseChannels(channels) {
  return channels.map(c => {
    const r = new Float32Array(c.length);
    for (let i = 0, n = c.length; i < n; i++) r[i] = c[n - 1 - i];
    return r;
  });
}
