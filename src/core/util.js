// Small shared helpers: undo history, file naming, time formatting.

export class History {
  constructor(limit = 100) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }
  // Call with the state *before* a change.
  push(state) {
    this.undoStack.push(JSON.stringify(state));
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  undo(current) {
    if (!this.undoStack.length) return null;
    this.redoStack.push(JSON.stringify(current));
    return JSON.parse(this.undoStack.pop());
  }
  redo(current) {
    if (!this.redoStack.length) return null;
    this.undoStack.push(JSON.stringify(current));
    return JSON.parse(this.redoStack.pop());
  }
  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function sanitizeFileName(name, fallback = 'ARV Tool') {
  let s = String(name ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!s || RESERVED.test(s)) s = fallback;
  return s.slice(0, 150);
}

export const NAME_TEMPLATES = Object.freeze({
  tool: '{artist} - {title} - ARV {name}',
  loop: '{artist} - {title} - ARV {name} - {bpm}BPM - {bars}Bars',
  session: 'ARV - {session} - {bpm}BPM - {bars}Bars'
});

// Replace {placeholders}; segments (separated by " - ") whose placeholders are
// all empty are dropped so missing metadata does not leave dangling dashes.
export function applyTemplate(template, vars) {
  const segments = String(template || NAME_TEMPLATES.tool).split(' - ').map(seg => {
    let hadPlaceholder = false, filled = false;
    const text = seg.replace(/\{(\w+)\}/g, (_, key) => {
      hadPlaceholder = true;
      let v = vars?.[key];
      if (typeof v === 'number') v = Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
      if (v === undefined || v === null || v === '') return '';
      filled = true;
      return String(v);
    });
    return hadPlaceholder && !filled ? '' : text.replace(/\s+/g, ' ').trim();
  }).filter(Boolean);
  return sanitizeFileName(segments.join(' - '));
}

export function formatTime(t, decimals = 3) {
  t = Math.max(0, Number(t) || 0);
  const m = Math.floor(t / 60);
  return `${String(m).padStart(2, '0')}:${(t - m * 60).toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0')}`;
}

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function formatBars(bars) {
  if (!Number.isFinite(bars)) return '–';
  const r = Math.round(bars * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}
