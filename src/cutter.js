import * as grid from './core/beatgrid.js';
import { QUANT, QUANT_GRID, tapTempo } from './core/clock.js';
import { History, clamp, formatTime } from './core/util.js';
import {
  createRegion,
  duplicateRegion,
  splitRegion,
  mergeRegions,
  nearestZeroCrossing,
} from './core/regions.js';
import { suggestTools } from './core/analysis.js';
import { channelsOf, cutBuffer } from './media.js';
import { el, row, section, button, field, choice, check, act, dropOn, status } from './ui.js';
import { paint, frameAt } from './waveform.js';

export class Cutter {
  constructor(studio) {
    this.s = studio;
    this.history = new History();
    this.reset();
  }
  reset() {
    this.stop();
    this.media = null;
    this.selected = new Set();
    this.history.clear();
    this.cursor = 0;
    this.sel = [0, 0];
    this.zoom = 1;
    this.pan = 0;
    this.unit = 'Sekunden';
    this.quant = '1 beat';
    this.loop = false;
    this.roll = [0, 0];
    this.zero = false;
    this.taps = [];
  }
  get data() {
    return this.s.project.cutter;
  }
  get sr() {
    return this.media?.buffer.sampleRate || 48000;
  }
  get current() {
    return this.regions.find((r) => this.selected.has(r.id));
  }
  get regions() {
    return this.data?.regions || [];
  }
  loaded(media, source, restore) {
    this.reset();
    this.media = media;
    const a = media.analysis;
    this.s.project.cutter = restore || {
      source,
      grid: { ...grid.createGrid(a.bpm || 142, a.firstDownbeat), phraseAnchor: a.phraseAnchor },
      regions: [],
      sections: structuredClone(a.sections),
    };
    this.sel = [0, Math.min(media.buffer.length, Math.round((this.sr * 240) / this.data.grid.bpm))];
  }
  historyMove(redo = false) {
    if (!this.data) return;
    const next = this.history[redo ? 'redo' : 'undo'](this.data);
    if (!next) return;
    this.s.project.cutter = next;
    this.selected = new Set([...this.selected].filter((id) => next.regions.some((r) => r.id === id)));
    if (this.current) this.sel = [this.current.start, this.current.end];
    this.s.refresh();
  }
  edit(fn) {
    if (!this.data) throw Error('Track öffnen');
    const before = structuredClone(this.data);
    fn();
    this.history.push(before);
    this.s.refresh();
  }
  snap(frame) {
    const b = this.media.buffer;
    let f = clamp(grid.snapFrame(this.data.grid, frame, this.sr, QUANT[this.quant]), 0, b.length);
    if (this.zero && f > 0 && f < b.length) f = nearestZeroCrossing(channelsOf(b), f);
    return f;
  }
  select(r, multi = false) {
    if (!multi) this.selected.clear();
    if (multi && this.selected.has(r.id)) this.selected.delete(r.id);
    else this.selected.add(r.id);
    this.sel = [r.start, r.end];
    this.s.refresh(false);
  }
  selectionRegion() {
    return createRegion(
      ...this.sel,
      this.current?.name || 'DJ Tool',
      this.current ? { ...this.current, start: this.sel[0], end: this.sel[1] } : {},
    );
  }
  add() {
    this.edit(() => {
      const r = createRegion(...this.sel, 'DJ Tool ' + (this.regions.length + 1));
      this.regions.push(r);
      this.selected = new Set([r.id]);
    });
  }
  remove() {
    this.edit(() => {
      this.data.regions = this.regions.filter((r) => !this.selected.has(r.id));
      this.selected.clear();
    });
  }
  stop() {
    this.previewTicket = (this.previewTicket || 0) + 1;
    if (this.playing) {
      this.playing.node.stop();
      this.playing = null;
    }
  }
  frame() {
    const p = this.playing;
    if (!p) return this.cursor;
    let n = Math.max(0, Math.round((this.s.engine.ctx.currentTime - p.at) * this.sr));
    if (this.loop) n %= p.length;
    return Math.min(this.media.buffer.length, p.start + n);
  }
  async play(region = false) {
    if (!this.media) return;
    if (this.playing && !region) {
      this.cursor = this.frame();
      this.stop();
      return;
    }
    this.stop();
    const ticket = this.previewTicket;
    const ctx = await this.s.engine.ready();
    let buffer = this.media.buffer,
      start = this.cursor,
      offset = start / this.sr;
    if (region || this.loop) {
      const r = this.selectionRegion(),
        preRoll = Math.round(this.roll[0] * this.sr),
        postRoll = Math.round(this.roll[1] * this.sr);
      buffer = await cutBuffer(this.media, r, { preRoll, postRoll });
      start = Math.max(0, r.start - preRoll);
      offset = 0;
    } else if (start >= buffer.length) {
      start = 0;
      offset = 0;
    }
    if (ticket !== this.previewTicket) return;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.loop = this.loop;
    node.connect(ctx.destination);
    const at = ctx.currentTime + 0.008;
    this.playing = { node, at, start, length: buffer.length - Math.round(offset * this.sr) };
    node.onended = () => {
      node.disconnect();
      if (this.playing?.node === node) {
        this.cursor = this.frame();
        this.playing = null;
      }
    };
    node.start(at, offset);
  }
  seek(frame) {
    this.stop();
    this.cursor = frame;
    this.draw();
  }
  view() {
    const duration = this.media?.buffer.duration || 1,
      length = duration / this.zoom;
    return { length, left: (duration - length) * this.pan };
  }
  draw() {
    if (!this.wave?.isConnected) return;
    paint(this.wave, this.media, {
      ...this.view(),
      grid: this.data?.grid,
      selection: this.sel,
      regions: this.regions,
      sections: this.data?.sections,
      stereo: this.s.settings.ui.stereo,
      rgb: this.s.settings.ui.waveColor === 'rgb',
    });
    paint(this.overview, this.media);
    this.indicate();
  }
  indicate() {
    if (!this.media || !this.line?.isConnected) return;
    const t = this.frame() / this.sr,
      v = this.view();
    const pct = (t - v.left) / v.length;
    if (this.playing && this.zoom > 1 && (pct >= 1 || pct < 0)) {
      const pan = clamp(t / (this.media.buffer.duration - v.length), 0, 1);
      if (pan !== this.pan) {
        this.pan = pan;
        this.draw();
        return;
      }
    }
    this.line.hidden = pct < 0 || pct > 1;
    this.line.style.left = clamp(pct * 100, 0, 100) + '%';
    this.time.textContent = formatTime(t);
  }
  scale(z, focus) {
    const duration = this.media.buffer.duration;
    this.zoom = clamp(z, 1, Math.max(16, this.media.buffer.length / 300));
    const len = duration / this.zoom;
    this.pan = len >= duration ? 0 : clamp((focus - len / 2) / (duration - len), 0, 1);
    this.draw();
  }
  render(main, aside) {
    const open = () => this.s.pick('cutter');
    const container = section(this.media?.info?.name || 'Audio Cutter');
    dropOn(container, (info) => this.s.load('cutter', info));
    main.append(container);
    if (!this.media) {
      const target = el('div', null, 'drop-area');
      target.append(
        el('div', '∿', 'wave-icon'),
        el('h3', 'Track hierher ziehen'),
        el('p', 'WAV · FLAC · MP3 · AIFF · OGG · M4A'),
        button('Track öffnen', open, null, 'primary'),
      );
      container.append(target);
      aside.append(
        section('Beatgrid', el('p', 'Tempo, Downbeat und Schnittpunkte werden nach dem Import angezeigt.')),
      );
      return;
    }
    const b = this.media.buffer,
      g = this.data.grid,
      a = this.media.analysis;
    const wrap = el('div', null, 'wave-frame');
    this.wave = el('canvas');
    this.wave.className = 'detail-wave';
    this.line = el('i', null, 'playhead');
    wrap.append(this.wave, this.line);
    this.overview = el('canvas', null, 'overview');
    this.time = el('output', formatTime(0));
    container.append(
      row(
        el('span', b.sampleRate + ' Hz · ' + b.numberOfChannels + ' ch · ' + formatTime(b.duration)),
        this.time,
        button('Öffnen', open),
      ),
      this.overview,
      wrap,
    );
    this.overview.onpointerdown = (e) => {
      const f = frameAt(e, this.overview, { left: 0, length: b.duration }, b);
      this.scale(this.zoom, f / this.sr);
      this.seek(f);
    };
    this.wave.onwheel = (e) => {
      e.preventDefault();
      this.scale(this.zoom * (e.deltaY < 0 ? 1.5 : 1 / 1.5), frameAt(e, this.wave, this.view(), b) / this.sr);
    };
    let drag;
    this.wave.onpointerdown = (e) => {
      const f = frameAt(e, this.wave, this.view(), b),
        tol = (this.view().length * this.sr * 8) / this.wave.clientWidth;
      const r = this.current;
      const side = r && Math.abs(r.start - f) < tol ? 0 : r && Math.abs(r.end - f) < tol ? 1 : -1;
      drag = {
        f,
        x: e.clientX,
        side,
        r,
        move: e.shiftKey && r && f >= r.start && f <= r.end,
        sel: this.sel.slice(),
      };
      this.wave.setPointerCapture(e.pointerId);
    };
    this.wave.onpointermove = (e) => {
      if (!drag || Math.abs(e.clientX - drag.x) < 3) return;
      const f = this.snap(frameAt(e, this.wave, this.view(), b));
      if (drag.move) {
        const len = drag.r.end - drag.r.start;
        const start = clamp(this.snap(drag.r.start + f - drag.f), 0, b.length - len);
        this.sel = [start, start + len];
      } else if (drag.side === 0) this.sel = [Math.min(f, drag.r.end - 1), drag.r.end];
      else if (drag.side === 1) this.sel = [drag.r.start, Math.max(f, drag.r.start + 1)];
      else this.sel = [this.snap(drag.f), f].sort((x, y) => x - y);
      this.draw();
    };
    this.wave.onpointerup = act((e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (Math.abs(e.clientX - d.x) < 3) {
        this.seek(d.f);
        return;
      }
      if (d.move || d.side >= 0)
        this.edit(() => {
          [d.r.start, d.r.end] = this.sel;
        });
      else {
        this.selected.clear();
        this.s.refresh();
      }
    });
    this.wave.onpointercancel = () => {
      if (drag) this.sel = drag.sel;
      drag = null;
      this.draw();
    };
    container.append(
      row(
        button('▶ / Ⅱ', () => this.play()),
        button('■', () => this.seek(0), 'Anfang'),
        check('Loop', this.loop, (v) => {
          this.stop();
          this.loop = v;
        }),
        button('−', () => this.scale(this.zoom / 2, this.cursor / this.sr)),
        button('+', () => this.scale(this.zoom * 2, this.cursor / this.sr)),
        button('Fit', () => this.scale(1, 0)),
        button('Auswahl zoomen', () =>
          this.scale(
            b.length / Math.max(1, this.sel[1] - this.sel[0]),
            (this.sel[0] + this.sel[1]) / (2 * this.sr),
          ),
        ),
        field(
          'Position',
          this.pan,
          (v) => {
            this.pan = v;
            this.draw();
          },
          { type: 'range', min: 0, max: 1, step: 0.001 },
        ),
      ),
    );
    container.append(
      row(
        check('Stereo', this.s.settings.ui.stereo, async (v) => {
          await this.s.setting({ ui: { stereo: v } });
          this.draw();
        }),
        check('RGB', this.s.settings.ui.waveColor === 'rgb', async (v) => {
          await this.s.setting({ ui: { waveColor: v ? 'rgb' : 'mono' } });
          this.draw();
        }),
      ),
    );
    const factor = {
      Sekunden: this.sr,
      Frames: 1,
      Beats: (60 * this.sr) / g.bpm,
      Takte: (240 * this.sr) / g.bpm,
    }[this.unit];
    const boundary = (label, side) =>
      field(label, Number((this.sel[side] / factor).toFixed(8)), (v) => {
        const f = Math.round(v * factor);
        if (f < 0 || f > b.length || (side ? f <= this.sel[0] : f >= this.sel[1]))
          throw Error('Schnittgrenzen prüfen');
        this.sel[side] = f;
        this.draw();
      });
    const cuts = section(
      'Schnittbereiche',
      row(
        choice('Einheit', this.unit, ['Sekunden', 'Frames', 'Beats', 'Takte'], (v) => {
          this.unit = v;
          this.s.refresh();
        }),
        boundary('Start', 0),
        boundary('Ende', 1),
        button('+ Cut', () => this.add(), null, 'primary'),
        button('Übernehmen', () =>
          this.edit(() => {
            if (!this.current) throw Error('Cut auswählen');
            [this.current.start, this.current.end] = this.sel;
          }),
        ),
      ),
    );
    main.append(cuts);
    for (const r of this.regions) {
      const title = button(
        r.name,
        (e) => this.select(r, e.ctrlKey),
        'Auswählen · Strg für Mehrfachauswahl',
        'region-title',
      );
      cuts.append(
        row(
          check('Wählen', this.selected.has(r.id), () => this.select(r, true)),
          title,
          el('code', formatTime(r.start / this.sr) + ' – ' + formatTime(r.end / this.sr)),
          button(
            '▶',
            () => {
              this.select(r);
              return this.play(true);
            },
            'Region vorhören',
          ),
        ),
      );
    }
    cuts.append(
      row(
        button('Duplizieren', () =>
          this.edit(() =>
            this.regions.push(
              ...this.regions.filter((r) => this.selected.has(r.id)).map((r) => duplicateRegion(r, b.length)),
            ),
          ),
        ),
        button('Teilen', () =>
          this.edit(() => {
            const i = this.regions.indexOf(this.current);
            if (i < 0) throw Error('Cut auswählen');
            this.regions.splice(i, 1, ...splitRegion(this.current, this.cursor));
          }),
        ),
        button('Verbinden', () =>
          this.edit(() => {
            const r = mergeRegions(this.regions.filter((r) => this.selected.has(r.id)));
            this.data.regions = this.regions.filter((r) => !this.selected.has(r.id)).concat(r);
            this.selected = new Set([r.id]);
          }),
        ),
        button('Löschen', () => this.remove()),
        button('↶', () => this.historyMove(), 'Rückgängig'),
        button('↷', () => this.historyMove(true), 'Wiederholen'),
      ),
    );
    const r = this.current;
    if (r)
      cuts.append(
        row(
          field(
            'Name',
            r.name,
            (v) =>
              this.edit(() => {
                r.name = v;
              }),
            { type: 'text' },
          ),
          ...['fadeIn', 'fadeOut', 'crossfade', 'gainDb'].map((k, i) =>
            field(
              ['Fade in · s', 'Fade out · s', 'Crossfade · s', 'Gain · dB'][i],
              r[k],
              (v) =>
                this.edit(() => {
                  r[k] = v;
                }),
              { min: i === 3 ? -60 : 0, max: i === 3 ? 24 : 60 },
            ),
          ),
          check('Normalisieren', r.normalize, (v) =>
            this.edit(() => {
              r.normalize = v;
            }),
          ),
          check('DC entfernen', r.dcRemove, (v) =>
            this.edit(() => {
              r.dcRemove = v;
            }),
          ),
        ),
      );
    cuts.append(
      row(
        this.s.targetSelect(),
        button('An Sampler', () => this.s.sendCuts()),
        button('Auswahl exportieren', () => this.s.exportCuts(false)),
        button('Alle exportieren', () => this.s.exportCuts(true)),
      ),
    );
    const change = (fn) =>
      this.edit(() => {
        this.data.grid = fn(this.data.grid);
      });
    const ag = () => ({ ...grid.createGrid(a.bpm || 142, a.firstDownbeat), phraseAnchor: a.phraseAnchor });
    aside.append(
      section(
        'Beatgrid',
        el(
          'p',
          a.bpm
            ? a.bpm.toFixed(2) +
                ' BPM · Konfidenz ' +
                Math.round(a.confidence * 100) +
                ' % · Downbeat geschätzt'
            : 'Tempo manuell setzen',
        ),
        row(
          field('BPM', g.bpm, (v) => change((x) => grid.setBpm(x, v)), { min: 20, max: 300 }),
          field('Offset · s', g.anchor, (v) => change((x) => grid.shiftGrid(x, v - x.anchor))),
          check('Sperren', g.locked, (v) => change((x) => ({ ...x, locked: v }))),
        ),
        row(
          button('½', () => change(grid.halfBpm)),
          button('×2', () => change(grid.doubleBpm)),
          button('Tap', () => {
            const now = performance.now() / 1000;
            if (now - this.taps.at(-1) > 2) this.taps = [];
            this.taps.push(now);
            const v = tapTempo(this.taps);
            if (v) change((x) => grid.setBpm(x, v));
          }),
        ),
        row(
          button('−1 ms', () => change((x) => grid.shiftGrid(x, -0.001))),
          button('+1 ms', () => change((x) => grid.shiftGrid(x, 0.001))),
          button('−0.01 BPM', () => change((x) => grid.stretchGrid(x, -0.01))),
          button('+0.01 BPM', () => change((x) => grid.stretchGrid(x, 0.01))),
        ),
        row(
          button('Downbeat hier', () => change((x) => grid.setDownbeatAt(x, this.cursor / this.sr))),
          button('Beat hier', () => change((x) => grid.setMarkerAt(x, this.cursor / this.sr))),
          button('Reset', () =>
            change((x) => {
              if (x.locked) throw Error('Beatgrid gesperrt');
              return ag();
            }),
          ),
          button('Neu analysieren', () => this.s.reanalyze()),
        ),
        el(
          'p',
          (a.candidates || [])
            .slice(0, 5)
            .map((c) => c.bpm + ' BPM')
            .join(' · '),
        ),
        el(
          'p',
          (a.key?.name || 'Tonart unbekannt') +
            ' · RMS ' +
            a.rmsDb.toFixed(1) +
            ' dBFS · Peak ' +
            a.peakDb.toFixed(1) +
            ' dBFS' +
            (a.drift.variable ? ' · Tempo schwankt' : ''),
        ),
      ),
    );
    let bars = this.barLength || 16;
    aside.append(
      section(
        'Auswahl',
        choice('Quantisierung', this.quant, QUANT_GRID, (v) => (this.quant = v)),
        check('Nulldurchgang', this.zero, (v) => (this.zero = v)),
        row(
          field(
            'Takte',
            bars,
            (v) => {
              bars = this.barLength = v;
            },
            { min: 1, max: 128, step: 1 },
          ),
          button('Ab Spielkopf', () => {
            const f = this.snap(this.cursor);
            this.selected.clear();
            this.sel = [f, Math.min(b.length, f + Math.round((bars * 240 * this.sr) / g.bpm))];
            this.s.refresh();
          }),
        ),
        row(
          ...this.roll.map((v, i) =>
            field(i ? 'Post-roll · s' : 'Pre-roll · s', v, (n) => (this.roll[i] = n), { min: 0, max: 30 }),
          ),
        ),
      ),
    );
    const structure = section(
      'Strukturvorschläge',
      button('Auto Create DJ Tools', () =>
        this.edit(() => {
          const proposals = suggestTools({ ...a, sections: this.data.sections }, b.duration);
          if (!proposals.length) throw Error('Keine passenden Regionen erkannt');
          this.regions.push(
            ...proposals.map((p) =>
              createRegion(p.start * this.sr, p.end * this.sr, p.name, { kind: p.kind }),
            ),
          );
        }),
      ),
    );
    for (const s of this.data.sections || [])
      structure.append(
        row(
          field(
            'Start · s',
            s.start,
            (v) =>
              this.edit(() => {
                if (v >= s.end) throw Error('Endpunkt prüfen');
                s.start = v;
                s.bars = ((s.end - v) * g.bpm) / 240;
              }),
            { min: 0, max: b.duration },
          ),
          field(
            'Ende · s',
            s.end,
            (v) =>
              this.edit(() => {
                if (v <= s.start) throw Error('Startpunkt prüfen');
                s.end = v;
                s.bars = ((v - s.start) * g.bpm) / 240;
              }),
            { min: 0, max: b.duration },
          ),
          field(
            'Abschnitt',
            s.label,
            (v) =>
              this.edit(() => {
                s.label = v;
              }),
            { type: 'text' },
          ),
          button('+ Cut', () =>
            this.edit(() => this.regions.push(createRegion(s.start * this.sr, s.end * this.sr, s.label))),
          ),
          button('×', () =>
            this.edit(() => {
              this.data.sections = this.data.sections.filter((item) => item !== s);
            }),
          ),
        ),
      );
    aside.append(structure);
    requestAnimationFrame(() => this.draw());
  }
}
