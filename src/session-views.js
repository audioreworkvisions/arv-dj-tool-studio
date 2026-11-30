import { el, row, button, check, field, choice, section, status, act } from './ui.js';
import { formatTime } from './core/util.js';

export const shortcuts = {
  play: 'Space',
  home: 'Home',
  in: 'KeyI',
  out: 'KeyO',
  loop: 'KeyL',
  record: 'KeyR',
  sync: 'KeyS',
  undo: 'Ctrl+KeyZ',
  redo: 'Ctrl+Shift+KeyZ',
  save: 'Ctrl+KeyS',
  export: 'Ctrl+KeyE',
};
export const keyName = (e) =>
  [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.shiftKey ? 'Shift' : '', e.altKey ? 'Alt' : '', e.code]
    .filter(Boolean)
    .join('+');
export function projectView(s, main, aside) {
  const p = s.project;
  main.append(
    section(
      'Projekt',
      field(
        'Name',
        p.name,
        (v) => {
          p.name = v;
          s.changed();
        },
        { type: 'text' },
      ),
      el('p', s.path || 'Noch nicht gespeichert'),
      row(
        button('Neu', () => s.newProject()),
        button('Öffnen', () => s.openProject()),
        button('Speichern', () => s.save(), null, 'primary'),
        button('Speichern unter', () => s.save(true)),
        button('Mit Audio bündeln', () => s.save(true, true)),
      ),
    ),
  );
  const notes = el('textarea');
  notes.value = p.notes;
  notes.ariaLabel = 'Projektnotizen';
  notes.oninput = () => {
    p.notes = notes.value;
    s.changed();
  };
  main.append(section('Notizen', notes));
  const recent = section('Zuletzt geöffnet');
  for (const f of s.settings.recent) recent.append(button(f, () => s.openProject(f)));
  aside.append(recent);
  const missing = section('Fehlende Quellen');
  for (const [key, v] of s.missing) {
    missing.append(
      row(
        el('span', v.name),
        button('Neu verknüpfen', async () => {
          const info = await window.arv.project.relink();
          if (info) await s.relink(key, info);
        }),
      ),
    );
  }
  if (s.missing.size) main.append(missing);
  if (s.recovery)
    main.append(
      section(
        'Wiederherstellung',
        el('p', s.recovery.savedAt),
        button('Autosave öffnen', () => s.restoreRecovery()),
        button('Verwerfen', async () => {
          await window.arv.project.discardRecovery();
          s.recovery = null;
          s.refresh();
        }),
      ),
    );
  main.append(
    section(
      'Offline-Mixdown',
      field('Länge · Takte', s.mixBars, (v) => (s.mixBars = v), { min: 1, max: 128, step: 1 }),
      button('Mixdown exportieren', () => s.mixdown()),
    ),
  );
}
export async function libraryView(s, main, aside) {
  const l = s.lib,
    api = window.arv.library,
    query = await api.list(l);
  if (!main.isConnected || s.page !== 'library') return;
  const refresh = () => s.refresh(false);
  main.append(
    section(
      'Sample Library',
      row(
        field(
          'Suche',
          l.search,
          (v) => {
            l.search = v;
            l.offset = 0;
            refresh();
          },
          { type: 'search' },
        ),
        choice('Kategorie', l.category, [['', 'Alle'], ...s.categories], (v) => {
          l.category = v;
          l.offset = 0;
          refresh();
        }),
        check('Favoriten', l.favorite, (v) => {
          l.favorite = v;
          l.offset = 0;
          refresh();
        }),
      ),
      row(
        choice(
          'Sortieren',
          l.sort,
          ['name', 'bpm', 'key', 'duration', 'created', 'used', 'category'],
          (v) => {
            l.sort = v;
            refresh();
          },
        ),
        check('Absteigend', l.desc, (v) => {
          l.desc = v;
          refresh();
        }),
        button('Dateien hinzufügen', async () => {
          await api.addFiles(l.category || 'Custom Collections');
          refresh();
        }),
      ),
    ),
  );
  for (const r of query.rows) {
    const load = async (dest) => {
      const { info } = await api.open(r.id);
      await s.load(dest, info);
      s.tab(dest === 'cutter' ? 'cutter' : 'sampler');
    };
    main.append(
      row(
        button(
          r.favorite ? '★' : '☆',
          async () => {
            await api.update(r.id, { favorite: !r.favorite });
            refresh();
          },
          'Favorit',
        ),
        button(
          r.name,
          () => {
            s.libRow = r;
            refresh();
          },
          'Metadaten bearbeiten',
          'region-title',
        ),
        el('code', r.missing ? 'Quelle fehlt' : (r.bpm || '—') + ' BPM · ' + formatTime(r.duration)),
        button('▶', async () => {
          if (s.previewSource) {
            s.preview();
            return;
          }
          const { info } = await api.open(r.id);
          await s.preview(await s.read(info));
        }),
        button('Cutter', () => load('cutter')),
        button('Sampler', () => load(s.focus)),
      ),
    );
  }
  main.append(
    row(
      button('‹', () => {
        l.offset = Math.max(0, l.offset - l.limit);
        refresh();
      }),
      el(
        'span',
        query.total
          ? l.offset + 1 + '–' + Math.min(query.total, l.offset + l.limit) + ' / ' + query.total
          : 'Keine Samples gefunden',
      ),
      button('›', () => {
        if (l.offset + l.limit < query.total) l.offset += l.limit;
        refresh();
      }),
    ),
  );
  aside.append(section('Sampler-Ziel', s.targetSelect()));
  const r = s.libRow;
  if (!r) return;
  const editor = section('Metadaten');
  const change = async (k, v) => {
    s.libRow = await api.update(r.id, { [k]: v });
    refresh();
  };
  for (const k of ['name', 'tags', 'color', 'bpm', 'key', 'bars', 'artist', 'track'])
    editor.append(
      field(k, r[k], (v) => change(k, v), {
        type: ['bpm', 'bars'].includes(k) ? 'number' : k === 'color' ? 'color' : 'text',
      }),
    );
  editor.append(
    choice('Kategorie', r.category, s.categories, (v) => change('category', v)),
    el('p', r.path),
    el('p', 'Verwendungen ' + r.use_count + ' · ' + r.created),
    button('Aus Bibliothek entfernen', async () => {
      await api.remove(r.id);
      s.libRow = null;
      refresh();
    }),
  );
  aside.append(editor);
}
export async function enableMidi(s) {
  const access = s.midiAccess || (await navigator.requestMIDIAccess({ sysex: false }));
  s.midiAccess = access;
  const devices = () => {
    for (const port of access.inputs.values())
      port.onmidimessage = act(async (event) => {
        const [cmd, num, value] = event.data,
          type = cmd >> 4;
        if (type !== 9 && type !== 11) return;
        const code = [port.id, cmd, num].join('/');
        const midi = s.settings.midi;
        if (s.midiLearn) {
          midi.map = midi.map.filter((m) => m.code !== code && m.action !== s.midiLearn);
          midi.map.push({ code, action: s.midiLearn });
          s.midiLearn = null;
          await s.setting({ midi });
          s.refresh(false);
          return;
        }
        const m = midi.map.find((m) => m.code === code);
        if (!m || !midi.enabled) return;
        const [action, n] = m.action.split('/'),
          i = Number(n);
        if (action === 'volume' || action === 'filter') {
          const t = s.project.tracks[i];
          if (!t) return;
          if (action === 'volume') t.volume = value / 127;
          else t.lpf = 40 * Math.pow(500, value / 127);
          s.engine.mixer?.update(s.project);
          s.changed();
        } else if (value > 0) {
          if (action === 'trigger') await s.engine.launch([i]);
          else await s.command(action);
        }
      });
  };
  access.onstatechange = () => {
    devices();
    if (s.page === 'settings') s.refresh(false);
  };
  devices();
}
export async function settingsView(s, main, aside) {
  const set = s.settings,
    api = window.arv.settings;
  const apply = async (patch) => {
    await s.setting(patch);
    s.refresh(false);
  };
  const dirs = section('Speicherorte');
  for (const [k, label] of [
    ['exportDir', 'Export'],
    ['traktorDir', 'Traktor DJ Tools'],
    ['libraryDirs', 'Sample-Ordner'],
  ]) {
    dirs.append(
      row(
        button(label + ' wählen', async () => {
          s.settings = await api.chooseDir(k);
          s.refresh(false);
        }),
        el('span', Array.isArray(set[k]) ? set[k].join(' · ') : set[k] || 'Bei Export wählen'),
      ),
    );
  }
  for (const dir of set.libraryDirs)
    dirs.append(
      row(
        el('span', dir),
        button('Scannen', async () => {
          const r = await window.arv.library.scan(dir, 'Custom Collections');
          status(r.added + ' Samples hinzugefügt');
        }),
        button('Verschieben / relinken', async () => {
          const r = await window.arv.library.relocate(dir);
          if (r) {
            s.settings = r.settings;
            s.refresh(false);
          }
        }),
        button('Entfernen', async () => {
          s.settings = await api.removeLibraryDir(dir);
          s.refresh(false);
        }),
      ),
    );
  main.append(dirs);
  const audio = section(
    'Audioausgabe',
    choice('Latenz beim nächsten Start', set.audio.latency, ['interactive', 'balanced', 'playback'], (v) =>
      apply({ audio: { latency: v } }),
    ),
    choice(
      'Samplerate beim nächsten Start',
      String(set.audio.sampleRate),
      [['0', 'Gerätestandard'], '44100', '48000', '96000'],
      (v) => apply({ audio: { sampleRate: Number(v) } }),
    ),
    choice('Leistungsmodus', set.perfMode, ['eco', 'balanced', 'performance'], (v) => apply({ perfMode: v })),
  );
  main.append(audio);
  const opts = set.export,
    ex = section('Export');
  ex.append(
    choice('Format', opts.type, ['wav', 'mp3', 'flac'], (v) => apply({ export: { type: v } })),
    choice('MP3 · kbps', String(opts.mp3Kbps), ['128', '192', '256', '320'], (v) =>
      apply({ export: { mp3Kbps: Number(v) } }),
    ),
    choice('PCM', String(opts.bits), ['16', '24', '32f'], (v) =>
      apply({ export: { bits: v === '32f' ? v : Number(v) } }),
    ),
    choice('Hz', String(opts.rate), [['0', 'Original'], '44100', '48000', '96000'], (v) =>
      apply({ export: { rate: Number(v) } }),
    ),
    check('Dither', opts.dither, (v) => apply({ export: { dither: v } })),
    check('Loudness −14 LUFS', opts.loudnorm, (v) => apply({ export: { loudnorm: v } })),
    check('In Bibliothek eintragen', opts.addToLibrary, (v) => apply({ export: { addToLibrary: v } })),
    field('Namensvorlage', opts.template, (v) => apply({ export: { template: v } }), { type: 'text' }),
    field('Loop-Vorlage', opts.loopTemplate, (v) => apply({ export: { loopTemplate: v } }), { type: 'text' }),
  );
  main.append(ex);
  const keys = section('Tastatur');
  for (const [action, defaultKey] of Object.entries(shortcuts)) {
    const b = button(
      set.shortcuts[action] || defaultKey,
      () => {
        b.textContent = 'Taste drücken …';
        s.keyLearn = action;
      },
      'Neue Tastenkombination',
    );
    keys.append(row(el('span', action), b));
  }
  aside.append(keys);
  const midi = section(
    'MIDI',
    button(set.midi.enabled ? 'MIDI ausschalten' : 'MIDI aktivieren', async () => {
      if (!set.midi.enabled) await enableMidi(s);
      await apply({ midi: { ...set.midi, enabled: !set.midi.enabled } });
    }),
  );
  if (set.midi.enabled) {
    const actions = [
      'play',
      'record',
      ...s.project.tracks.flatMap((_, i) => ['trigger/' + i, 'volume/' + i, 'filter/' + i]),
    ];
    let target = actions[0];
    midi.append(
      el(
        'p',
        [...(s.midiAccess?.inputs.values() || [])].map((d) => d.name).join(', ') || 'Kein MIDI-Eingang',
      ),
      choice('Ziel', target, actions, (v) => (target = v)),
      button('MIDI Learn', () => {
        s.midiLearn = target;
        status('Controller betätigen');
      }),
      el('p', set.midi.map.length + ' Zuordnungen'),
    );
  }
  aside.append(midi);
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (!audio.isConnected) return;
  audio.append(
    choice(
      'Ausgang',
      set.audio.sinkId,
      [
        ['', 'Systemstandard'],
        ...devices
          .filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default')
          .map((d, i) => [d.deviceId, d.label || 'Ausgang ' + (i + 1)]),
      ],
      async (v) => {
        const ctx = await s.engine.ready();
        if (!ctx.setSinkId) throw Error('Ausgangswahl wird nicht unterstützt');
        await ctx.setSinkId(v);
        await apply({ audio: { sinkId: v } });
      },
    ),
  );
}
