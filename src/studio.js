import { Engine } from './audio/engine.js';
import { Cutter } from './cutter.js';
import { createProject, defaultTrackState } from './core/project.js';
import { QUANT_GRID, positionOf, tapTempo } from './core/clock.js';
import { createGrid } from './core/beatgrid.js';
import { formatTime, applyTemplate, NAME_TEMPLATES, clamp } from './core/util.js';
import { openMedia, inspect, cutBuffer, work, channelsOf, jobs } from './media.js';
import { performanceView, recorderView, updateMeters } from './performance.js';
import { libraryView, projectView, settingsView, keyName, shortcuts, enableMidi } from './session-views.js';
import { el, button, field, row, section, check, choice, range, act, status } from './ui.js';

const api = window.arv,
  $ = (id) => document.getElementById(id);
const pages = {
  cutter: 'Audio Cutter',
  sampler: 'Performance Sampler',
  recorder: 'Loop Recorder',
  mixer: 'Mixer',
  library: 'Sample Library',
  project: 'Projektmanager',
  settings: 'Einstellungen',
};
class Studio {
  async init() {
    this.settings = await api.settings.get();
    this.categories = await api.library.categories();
    this.project = createProject();
    this.engine = new Engine(this.project, this.settings);
    this.cutter = new Cutter(this);
    this.page = 'cutter';
    this.focus = 0;
    this.mixBars = 4;
    this.destination = 'export';
    this.taps = [];
    this.missing = new Map();
    this.loads = new Map();
    this.cache = new Map();
    this.savedAssets = new Map();
    this.saveQueue = Promise.resolve();
    this.generation = 0;
    this.revision = 0;
    this.savedRevision = 0;
    this.lib = { search: '', category: '', favorite: false, sort: 'name', desc: false, offset: 0, limit: 40 };
    const recovery = await api.project.recovery();
    if (recovery.available) {
      this.recovery = recovery;
      this.page = 'project';
    }
    document.onkeydown = act((e) => this.keys(e));
    document.ondragover = (e) => e.preventDefault();
    document.ondrop = (e) => e.preventDefault();
    $('collapse').onclick = () => {
      document.querySelector('nav').hidden = !document.querySelector('nav').hidden;
      this.cutter.draw();
    };
    $('cancel').onclick = () => {
      this.abortLoads();
      api.exporter.cancel();
    };
    api.exporter.onProgress((p) => status('Export ' + p.done + '/' + p.total + ' ' + p.name));
    if (this.settings.midi.enabled) enableMidi(this).catch((e) => status(e.message));
    navigator.mediaDevices?.addEventListener(
      'devicechange',
      act(async () => {
        const ctx = this.engine.ctx;
        if (
          ctx?.sinkId &&
          !(await navigator.mediaDevices.enumerateDevices()).some((d) => d.deviceId === ctx.sinkId)
        )
          await ctx.setSinkId('');
      }),
    );
    this.refresh(false);
    status(recovery.available ? 'Autosave zur Wiederherstellung verfügbar' : 'Bereit');
    new ResizeObserver(() => {
      if (this.page === 'cutter') this.cutter.draw();
    }).observe($('center'));
    let last = 0;
    const frame = (now) => {
      if (now - last > ({ eco: 100, balanced: 50, performance: 25 }[this.settings.perfMode] || 50)) {
        last = now;
        this.indicate();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setInterval(
      act(async () => {
        const m = await api.perf(),
          e = this.engine;
        $('metrics').textContent =
          m.cpu.toFixed(1) +
          '% CPU · ' +
          Math.round(m.memoryMb) +
          ' MB · ' +
          e.voices.size +
          ' Spuren' +
          (e.ctx ? ' · ' + e.ctx.sampleRate + ' Hz' : '') +
          ' · ' +
          jobs.size +
          ' Jobs' +
          (Number.isFinite(e.ctx?.playbackStats?.underrunEvents)
            ? ' · ' + e.ctx.playbackStats.underrunEvents + ' Underruns'
            : '');
      }),
      2000,
    );
  }
  async setting(patch) {
    this.settings = await api.settings.set(patch);
    this.engine.settings = this.settings;
  }
  changed() {
    this.revision++;
    clearTimeout(this.autotimer);
    if (!this.recovery && !this.restoring)
      this.autotimer = setTimeout(() => act(() => this.save(false, false, true))(), 1800);
  }
  tab(page) {
    this.page = page;
    this.refresh(false);
  }
  refresh(dirty = true) {
    if (dirty) this.changed();
    this.renderTransport();
    $('nav').replaceChildren(
      ...Object.entries(pages).map(([k, v]) =>
        button(v, () => this.tab(k), null, this.page === k ? 'active' : ''),
      ),
    );
    $('browser').replaceChildren(
      ...this.project.tracks.map((t, i) =>
        button(
          i + 1 + '  ' + t.name,
          () => {
            this.focus = i;
            this.tab('sampler');
          },
          'Sampler-Spur auswählen',
          this.focus === i ? 'active' : '',
        ),
      ),
    );
    $('page-title').textContent = pages[this.page];
    $('session-title').textContent = this.project.name;
    const main = el('div'),
      aside = el('div');
    $('center').replaceChildren(main);
    $('inspector').replaceChildren(aside);
    switch (this.page) {
      case 'cutter':
        this.cutter.render(main, aside);
        break;
      case 'sampler':
      case 'mixer':
        performanceView(this, main, aside, this.page === 'mixer');
        break;
      case 'recorder':
        recorderView(this, main, aside);
        break;
      case 'project':
        projectView(this, main, aside);
        break;
      case 'library':
        act(() => libraryView(this, main, aside))();
        break;
      case 'settings':
        act(() => settingsView(this, main, aside))();
        break;
    }
    if (this.page !== 'settings')
      aside.append(
        section(
          'Exportziel',
          choice(
            'Ordner',
            this.destination,
            [
              ['export', 'Exportordner'],
              ['traktor', 'Traktor DJ Tools'],
              ['dialog', 'Ordner wählen'],
            ],
            (v) => (this.destination = v),
          ),
          choice('Format', this.settings.export.type, ['wav', 'mp3', 'flac'], async (v) => {
            await this.setting({ export: { type: v } });
            this.refresh(false);
          }),
        ),
      );
  }
  indicate() {
    const e = this.engine,
      pos = positionOf(e.beat());
    $('position').textContent =
      'P' + pos.phrase + ' · ' + String(pos.bar).padStart(3, '0') + ' . ' + pos.beat;
    if (e.recording) {
      const r = e.recording,
        now = e.ctx.currentTime * r.sr;
      $('position').textContent +=
        now < r.start
          ? ' · In ' + ((r.start - now) / r.sr).toFixed(1)
          : ' · REC ' + formatTime((now - r.start) / r.sr);
    }
    for (const node of document.querySelectorAll('[data-play-state]')) {
      const voice = e.voices.get(Number(node.dataset.playState));
      node.classList.toggle('active', !!voice);
      node.textContent = !voice ? '▶' : voice.when > e.ctx.currentTime ? '◷' : '▶';
      node.title =
        voice && Number.isFinite(voice.phaseMs)
          ? 'Rasterabweichung (Zeitmodell) ' + voice.phaseMs.toFixed(2) + ' ms'
          : 'Play / Retrigger';
    }
    const canvas = this.page === 'recorder' && $('take-wave'),
      peaks = e.recording?.peaks;
    if (canvas && peaks && canvas.dataset.blocks !== String(peaks.length) + ':' + peaks.at(-1)) {
      canvas.dataset.blocks = String(peaks.length) + ':' + peaks.at(-1);
      const g = canvas.getContext('2d'),
        w = canvas.width,
        h = canvas.height;
      g.fillStyle = '#10171b';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#ec9d87';
      const step = w / Math.max(80, peaks.length);
      peaks.forEach((p, i) => g.fillRect(i * step, ((1 - p) * h) / 2, Math.max(1, step), Math.max(1, p * h)));
    }
    if (this.page === 'cutter') this.cutter.indicate();
    updateMeters(this);
  }
  renderTransport() {
    const e = this.engine,
      m = this.project.master;
    $('transport').replaceChildren(
      button('▶', () => e.launch(undefined, true), 'Transport Play'),
      button('Ⅱ', () => e.stop(true), 'Transport Pause'),
      button('■', () => e.stop(), 'Transport Stop'),
      button(
        '↺',
        async () => {
          e.stop();
          await e.launch();
        },
        'Neustart',
      ),
      field('BPM', Number(m.bpm.toFixed(3)), (v) => this.setTempo(v), {
        min: 20,
        max: 300,
        id: 'master-bpm',
      }),
      button('Tap', () => {
        const now = performance.now() / 1000;
        if (now - this.taps.at(-1) > 2) this.taps = [];
        this.taps.push(now);
        const bpm = tapTempo(this.taps);
        if (bpm) return this.setTempo(bpm);
      }),
      choice('Q', m.quantize, QUANT_GRID, (v) => {
        m.quantize = v;
        this.changed();
      }),
      check('Sync', m.sync !== false, async (v) => {
        if (e.recording) throw Error('Sync ist während der Aufnahme gesperrt');
        const previous = m.sync;
        m.sync = v;
        try {
          await e.tempo(m.bpm);
        } catch (err) {
          m.sync = previous;
          throw err;
        }
        this.changed();
      }),
      check('Click', m.metronome, (v) => {
        m.metronome = v;
        this.changed();
      }),
      range('Master', m.volume, 0, 1, 0.01, (v) => {
        m.volume = v;
        e.mixer?.update(this.project);
        this.changed();
      }),
      button('●', () => this.record(), 'Masteraufnahme', 'record'),
    );
  }
  async setTempo(v) {
    await this.engine.tempo(v);
    this.refresh();
  }
  targetSelect() {
    return choice(
      'Zielspur',
      String(this.focus),
      this.project.tracks.map((t, i) => [String(i), i + 1 + ' · ' + t.name]),
      (v) => {
        this.focus = Number(v);
      },
    );
  }
  async pick(dest) {
    const [info] = await api.files.open();
    if (info) await this.load(dest, info);
  }
  abortLoads() {
    for (const c of this.loads.values()) c.abort();
    this.loads.clear();
    this.showCancel();
  }
  showCancel() {
    $('cancel').hidden = !this.loads.size && !this.exporting;
  }
  async read(info, signal, force = false) {
    const key = [info.path, info.size, info.mtimeMs].join('|');
    const prior = this.cache.get(key)?.deref();
    if (prior && !force) return prior;
    const media = await openMedia(info, signal, force);
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, new WeakRef(media));
    return media;
  }
  async load(dest, info) {
    this.loads.get(dest)?.abort();
    const c = new AbortController();
    this.loads.set(dest, c);
    this.showCancel();
    status('Audio & Analyse · ' + info.name);
    try {
      const media = await this.read(info, c.signal);
      if (c.signal.aborted) return;
      const source = { type: 'file', path: info.path };
      this.missing.delete(dest);
      if (dest === 'cutter') this.cutter.loaded(media, source);
      else this.assign(dest, media, source);
      this.refresh();
      status(info.name + ' geladen');
    } finally {
      if (this.loads.get(dest) === c) this.loads.delete(dest);
      this.showCancel();
    }
  }
  async reanalyze() {
    const c = this.cutter;
    if (c.data.grid.locked) throw Error('Beatgrid gesperrt');
    const original = c.media;
    this.loads.get('cutter')?.abort();
    const ctrl = new AbortController();
    this.loads.set('cutter', ctrl);
    this.showCancel();
    try {
      const media = await inspect(original.buffer, original.info, null, ctrl.signal);
      if (original !== c.media || ctrl.signal.aborted) return;
      c.media = media;
      const a = media.analysis;
      c.edit(() => {
        c.data.grid = { ...createGrid(a.bpm || 142, a.firstDownbeat), phraseAnchor: a.phraseAnchor };
        c.data.sections = structuredClone(a.sections);
      });
    } finally {
      if (this.loads.get('cutter') === ctrl) this.loads.delete('cutter');
      this.showCancel();
    }
  }
  assign(i, media, source, bpm, region) {
    const old = this.project.tracks[i],
      a = media.analysis;
    this.project.tracks[i] = {
      ...defaultTrackState(i),
      color: old.color,
      source,
      cut: region || null,
      name: media.info?.name || 'Sample',
      sourceBpm: bpm || a.bpm || 0,
      regionStart:
        region || media.source?.type === 'asset'
          ? 0
          : clamp(a.firstDownbeat || 0, 0, media.buffer.duration - 1 / media.buffer.sampleRate),
      regionEnd: media.buffer.duration,
    };
    this.engine.attach(i, media);
    this.missing.delete(i);
    this.changed();
  }
  async regionMedia(media, r, bpm) {
    const buffer = await cutBuffer(media, r);
    const cached = {
      ...media.analysis,
      bpm,
      firstDownbeat: 0,
      phraseAnchor: 0,
      sections: [],
      loopCandidates: [],
    };
    return inspect(buffer, { name: r.name }, cached);
  }
  async sendCuts() {
    const c = this.cutter,
      regions = c.regions.filter((r) => c.selected.has(r.id));
    if (!regions.length) regions.push(c.selectionRegion());
    const start = this.focus;
    if (start + regions.length > 64) throw Error('Zu viele Regionen');
    const src = c.data.source,
      bpm = c.data.grid.bpm;
    for (const [n, r] of regions.entries()) {
      const i = start + n;
      if (!this.project.tracks[i]) this.project.tracks.push(defaultTrackState(i));
      const media = await this.regionMedia(c.media, r, bpm);
      this.assign(i, media, src, bpm, structuredClone(r));
      this.engine.slots[i].original = c.media;
      const beats = ((c.data.grid.anchor - r.start / c.sr) * bpm) / 60;
      this.project.tracks[i].phaseOffset = ((beats % 4) + 4) % 4;
    }
    this.refresh();
    status(regions.length + ' Cut(s) ab Spur ' + (start + 1) + ' geladen');
  }
  async preview(media) {
    if (this.previewSource) {
      this.previewSource.stop();
      this.previewSource = null;
      return;
    }
    if (!media) return;
    const ctx = await this.engine.ready(),
      node = ctx.createBufferSource();
    node.buffer = media.buffer;
    node.connect(ctx.destination);
    node.start();
    this.previewSource = node;
    node.onended = () => {
      node.disconnect();
      if (this.previewSource === node) this.previewSource = null;
    };
  }
  requireTake() {
    if (!this.take) throw Error('Zuerst eine Aufnahme erstellen');
  }
  async record(overdub = false) {
    const e = this.engine;
    if (e.recording) {
      e.endRecording();
      return;
    }
    if (this.finishing) throw Error('Aufnahme wird verarbeitet');
    const r = this.project.recorder;
    if (overdub) this.requireTake();
    if (this.previewSource) this.preview();
    const prior = this.take,
      bpm = this.project.master.bpm,
      generation = this.generation;
    await e.arm(
      {
        ...r,
        indices: r.source === 'selected' ? r.indices || [] : null,
        overdub: overdub ? prior.buffer : null,
      },
      act(async (buffer) => {
        if (!buffer) {
          status('Aufnahme abgebrochen');
          return;
        }
        this.finishing = true;
        try {
          const media = await inspect(buffer, { name: 'Master Take' }, null);
          if (generation !== this.generation) return;
          media.source = { type: 'asset', file: crypto.randomUUID() + '.wav' };
          media.bpm = bpm;
          this.previousTake = overdub ? prior : null;
          this.take = media;
          r.take = media.source;
          r.takeBpm = bpm;
          this.refresh();
          status('Aufnahme · ' + buffer.length + ' Frames');
        } finally {
          this.finishing = false;
        }
      }),
    );
    this.indicate();
  }
  item(buffer, name, bpm, source, info, category) {
    const tags = info?.probe?.tags || {},
      bars = (buffer.duration * bpm) / 240;
    const vars = {
      artist: tags.artist,
      title: tags.title || info?.name?.replace(/\.[^.]+$/, ''),
      name,
      bpm,
      bars: Math.round(bars * 100) / 100,
      session: this.project.name,
    };
    const template =
      category === 'Recorded Performances'
        ? NAME_TEMPLATES.session
        : category?.includes('Loops')
          ? this.settings.export.loopTemplate
          : this.settings.export.template;
    const filename = applyTemplate(template, vars);
    return {
      name: filename,
      sampleRate: buffer.sampleRate,
      channels: channelsOf(buffer),
      meta: {
        ...tags,
        title: filename,
        artist: vars.artist,
        bpm,
        key: tags.initialkey || tags.tkey || info?.key,
        category,
        bars,
        sourcePath: source?.path,
        comment: [tags.comment, source?.path, bpm + ' BPM', vars.bars + ' bars'].filter(Boolean).join(' · '),
      },
    };
  }
  async exportItems(items, library = false) {
    if (this.exporting) throw Error('Export läuft');
    if (!items.length) throw Error('Keine Schnitte ausgewählt');
    this.exporting = true;
    this.showCancel();
    try {
      const r = await api.exporter.run({
        items,
        format: this.settings.export,
        dest: library ? 'library' : this.destination,
        addToLibrary: this.settings.export.addToLibrary,
        category: items[0].meta.category,
      });
      status(
        r ? r.results.map((v) => (v.ok ? v.name : 'Fehler · ' + v.error)).join(' | ') : 'Export abgebrochen',
      );
      return r;
    } finally {
      this.exporting = false;
      this.showCancel();
    }
  }
  async exportCuts(all) {
    const c = this.cutter;
    if (!c.media) throw Error('Track öffnen');
    const items = [];
    for (const r of c.regions.filter((r) => all || c.selected.has(r.id)))
      items.push(
        this.item(
          await cutBuffer(c.media, r),
          r.name,
          c.data.grid.bpm,
          c.data.source,
          { ...c.media.info, key: c.media.analysis.key?.name },
          r.kind,
        ),
      );
    return this.exportItems(items);
  }
  async exportTake(library) {
    this.requireTake();
    return this.exportItems(
      [this.item(this.take.buffer, 'Master Take', this.take.bpm, null, null, 'Recorded Performances')],
      library,
    );
  }
  async mixdown(indices = this.engine.slots.map((s, i) => (s ? i : null)).filter(Number.isInteger)) {
    if (!indices.length) throw Error('Spur laden');
    status('Offline-Rendering …');
    const b = await this.engine.render(indices, this.mixBars);
    return this.exportItems([
      this.item(
        b,
        indices.length === 1 ? this.project.tracks[indices[0]].name : this.project.name,
        this.project.master.bpm,
        null,
        null,
        indices.length > 1 ? 'Recorded Performances' : 'Drum Loops',
      ),
    ]);
  }
  async payload(known = []) {
    const data = structuredClone(this.project),
      assets = [],
      seen = new Set(known);
    const add = async (source, media) => {
      if (source?.type !== 'asset' || seen.has(source.file) || !media) return;
      if (media.info?.token) {
        seen.add(source.file);
        assets.push({ file: source.file, token: media.info.token });
        return;
      }
      seen.add(source.file);
      const buffer = media.buffer || media;
      const bytes = await work({ task: 'wav', channels: channelsOf(buffer), rate: buffer.sampleRate });
      assets.push({ file: source.file, bytes });
    };
    await add(data.recorder.take, this.take);
    await add(data.cutter?.source, this.cutter.media);
    for (const [i, t] of data.tracks.entries())
      await add(t.source, this.engine.slots[i]?.original || this.engine.slots[i]?.media);
    return { data, assets };
  }
  save(as = false, bundle = false, auto = false) {
    const revision = this.revision,
      generation = this.generation;
    const action = async () => {
      if (
        generation !== this.generation ||
        (auto && (this.recovery || this.restoring || this.savedRevision === revision))
      )
        return;
      const key = auto ? 'autosave' : this.path;
      const payload = await this.payload(as || bundle ? [] : this.savedAssets.get(key));
      if (generation !== this.generation) return;
      const req = { ...payload, path: this.path, saveAs: as };
      const r = await (bundle
        ? api.project.bundle(req)
        : auto
          ? api.project.autosave(req)
          : api.project.save(req));
      if (!r) return;
      if (!auto && !bundle) {
        this.path = r.path;
        this.settings.recent = r.recent;
        this.savedRevision = revision;
        if (!this.recovery) {
          await api.project.discardRecovery();
          this.savedAssets.delete('autosave');
        }
      }
      if (!bundle) this.savedAssets.set(auto ? 'autosave' : r.path, r.assets);
      if (!auto) {
        this.refresh(false);
        status('Gespeichert · ' + r.path);
      }
      return r;
    };
    this.saveQueue = this.saveQueue.catch(() => {}).then(action);
    return this.saveQueue;
  }
  async clear() {
    if (this.engine.recording || this.finishing) throw Error('Aufnahme zuerst beenden');
    this.generation++;
    clearTimeout(this.autotimer);
    this.abortLoads();
    this.cutter.reset();
    if (this.previewSource) this.preview();
    this.engine.stop();
    this.engine.slots.forEach((_, i) => this.engine.drop(i));
    if (this.engine.ctx) await this.engine.ctx.close();
    this.take = null;
    this.previousTake = null;
    this.path = null;
    this.missing.clear();
    this.savedAssets.clear();
    this.focus = 0;
    this.revision = this.savedRevision = 0;
  }
  async beforeClose() {
    if (this.engine.recording || this.finishing) {
      status('Aufnahme vor dem Schließen beenden');
      return false;
    }
    clearTimeout(this.autotimer);
    await this.saveQueue.catch(() => {});
    if (this.revision === this.savedRevision) return true;
    const choice = await api.project.confirmClose();
    if (choice === 3) return false;
    if (choice === 0 && !(await this.save())) return false;
    if (choice === 1) {
      if (this.recovery) {
        if (!(await this.save(true))) return false;
      } else await this.save(false, false, true);
    }
    if (choice === 2) await api.project.discardRecovery();
    return true;
  }
  async confirmReplace() {
    if (this.revision === this.savedRevision) return true;
    return api.project.confirmReplace();
  }
  async newProject() {
    if (!(await this.confirmReplace())) return;
    await this.saveQueue.catch(() => {});
    await this.clear();
    if (!this.recovery) await api.project.discardRecovery();
    this.project = createProject();
    this.engine = new Engine(this.project, this.settings);
    this.tab('cutter');
    status('Neues Projekt');
  }
  async openProject(path) {
    if (!(await this.confirmReplace())) return;
    const r = await api.project.open(path);
    if (r) await this.restore(r);
  }
  async restoreRecovery() {
    const r = await api.project.recover();
    await this.restore(r);
    this.recovery = null;
    this.changed();
  }
  async restore(r) {
    await this.saveQueue.catch(() => {});
    await this.clear();
    this.restoring = true;
    try {
      this.project = r.data;
      this.path = r.path;
      this.engine = new Engine(this.project, this.settings);
      if (r.recent) this.settings.recent = r.recent;
      status('Projekt lädt …');
      for (const [key, info] of [
        ['cutter', r.resolved.cutter],
        ['take', r.resolved.take],
        ...r.resolved.tracks.entries(),
      ]) {
        if (!info) continue;
        if (info.missing) {
          this.missing.set(key, info);
          continue;
        }
        try {
          await this.restoreMedia(key, await this.read(info));
        } catch {
          this.missing.set(key, info);
        }
      }
      if (!r.recovered && !this.recovery) await api.project.discardRecovery();
      this.tab(this.missing.size ? 'project' : 'sampler');
      status(this.missing.size ? this.missing.size + ' Quellen fehlen' : 'Projekt geladen');
    } finally {
      this.restoring = false;
    }
  }
  async restoreMedia(key, media) {
    if (key === 'cutter') {
      this.cutter.loaded(media, this.project.cutter.source, this.project.cutter);
      return;
    }
    if (key === 'take') {
      this.take = {
        ...media,
        source: this.project.recorder.take,
        bpm: this.project.recorder.takeBpm || this.project.master.bpm,
      };
      return;
    }
    const t = this.project.tracks[key],
      clip = t.cut ? await this.regionMedia(media, t.cut, t.sourceBpm) : media;
    this.engine.attach(key, clip);
    if (t.cut) this.engine.slots[key].original = media;
  }
  async relink(key, info) {
    const media = await this.read(info),
      src = { type: 'file', path: info.path };
    if (key === 'take') this.project.recorder.take = src;
    else (key === 'cutter' ? this.project.cutter : this.project.tracks[key]).source = src;
    await this.restoreMedia(key, media);
    this.missing.delete(key);
    this.refresh();
  }
  async command(cmd) {
    const c = this.cutter,
      e = this.engine;
    switch (cmd) {
      case 'play':
        if (this.page === 'cutter') return c.play();
        if (e.running) return e.stop(true);
        return e.launch(e.paused.size ? [...e.paused.keys()] : undefined, true);
      case 'home':
        if (this.page === 'cutter') return c.seek(0);
        return e.stop();
      case 'in':
      case 'out':
        if (this.page === 'cutter' && c.media) {
          const f = c.snap(c.frame());
          if (cmd === 'in') c.sel = [Math.min(f, c.sel[1] - 1), c.sel[1]];
          else c.sel = [c.sel[0], Math.max(c.sel[0] + 1, f)];
          this.refresh(false);
        }
        break;
      case 'loop':
        if (this.page === 'cutter') {
          c.stop();
          c.loop = !c.loop;
        } else {
          const t = this.project.tracks[this.focus];
          t.loop = !t.loop;
          if (e.voices.has(this.focus)) await e.launch([this.focus]);
        }
        this.refresh();
        break;
      case 'record':
        return this.record();
      case 'sync': {
        const t = this.project.tracks[this.focus];
        t.sync = !t.sync;
        if (e.voices.has(this.focus)) await e.launch([this.focus]);
        this.refresh();
        break;
      }
      case 'undo':
      case 'redo':
        if (this.page === 'cutter') c.historyMove(cmd === 'redo');
        break;
      case 'save':
        return this.save();
      case 'export':
        return this.page === 'recorder'
          ? this.exportTake(false)
          : this.page === 'cutter'
            ? this.exportCuts(false)
            : this.mixdown();
    }
  }
  async keys(e) {
    if (this.keyLearn) {
      e.preventDefault();
      if (['ControlLeft', 'ShiftLeft', 'AltLeft', 'ControlRight', 'ShiftRight', 'AltRight'].includes(e.code))
        return;
      const k = keyName(e),
        map = { ...shortcuts, ...this.settings.shortcuts };
      if (Object.entries(map).some(([a, n]) => a !== this.keyLearn && n === k))
        throw Error('Taste bereits zugeordnet');
      await this.setting({ shortcuts: { ...this.settings.shortcuts, [this.keyLearn]: k } });
      this.keyLearn = null;
      this.refresh(false);
      return;
    }
    if (e.repeat || e.target.closest('input,select,textarea,[contenteditable=true]')) return;
    if (e.code === 'F11') {
      e.preventDefault();
      return api.toggleFullscreen();
    }
    const cmd = Object.entries({ ...shortcuts, ...this.settings.shortcuts }).find(
      ([, v]) => v === keyName(e),
    )?.[0];
    if (cmd) {
      e.preventDefault();
      await this.command(cmd);
    }
  }
}
export const studio = new Studio();
export const initialized = studio.init().catch((e) => {
  status('Startfehler · ' + e.message);
  throw e;
});
