import { el, button, row, section, field, choice, check, range, dropOn, levelText } from './ui.js';
import { LOOP_LENGTHS, RECORD_LENGTHS } from './core/clock.js';
import { defaultTrackState } from './core/project.js';
import { paint } from './waveform.js';
import { formatTime } from './core/util.js';

export function performanceView(s, main, aside, mixing = false) {
  const tracks = s.project.tracks,
    e = s.engine;
  const strips = el('div', null, mixing ? 'mixer-grid' : 'track-list');
  main.append(
    row(
      el('h2', mixing ? 'Kanalzüge' : 'Performance Sampler'),
      button('+ Spur', () => {
        if (tracks.length >= 64) throw Error('64 Spuren erreicht');
        tracks.push(defaultTrackState(tracks.length));
        s.focus = tracks.length - 1;
        s.refresh();
      }),
    ),
    strips,
  );
  tracks.forEach((t, i) => {
    const slot = e.slots[i],
      active = i === s.focus;
    const strip = el('div', null, 'track-strip' + (active ? ' selected' : ''));
    strip.style.setProperty('--track', t.color);
    const select = button(
      String(i + 1).padStart(2, '0') + '  ' + t.name,
      () => {
        s.focus = i;
        s.refresh();
      },
      'Spur bearbeiten',
      'slot-name',
    );
    const meter = el('meter');
    meter.min = 0;
    meter.max = 1;
    meter.dataset.meter = i;
    const reading = el('code', null, 'level');
    reading.dataset.reading = i;
    const wave = el('canvas', null, 'strip-wave');
    wave.onclick = () => {
      s.focus = i;
      s.refresh();
    };
    const set = (k, v) => {
      t[k] = v;
      e.mixer?.update(s.project);
      s.changed();
    };
    strip.append(select);
    if (mixing)
      strip.append(
        range('Fader', t.volume, 0, 1.5, 0.005, (v) => set('volume', v)),
        range('Pan', t.pan, -1, 1, 0.01, (v) => set('pan', v)),
      );
    else {
      strip.append(
        wave,
        el('code', slot ? (t.sourceBpm || '—') + ' BPM' : t.source ? 'Quelle fehlt' : 'Leer'),
      );
    }
    const run = button('▶', () => e.launch([i], true), 'Play / Retrigger');
    run.disabled = !slot;
    run.dataset.playState = i;
    const stop = button('■', () => e.stopTrack(i), 'Quantisierter Stop');
    stop.disabled = !slot;
    strip.append(
      row(
        run,
        button('Ⅱ', () => e.stopTrack(i, true), 'Pause'),
        stop,
        button('Laden', () => s.pick(i)),
      ),
      row(
        check('M', t.mute, (v) => set('mute', v)),
        check('S', t.solo, (v) => set('solo', v)),
      ),
      meter,
      reading,
    );
    dropOn(strip, (info) => s.load(i, info));
    strips.append(strip);
    if (!mixing)
      requestAnimationFrame(() => {
        paint(wave, slot?.media, {
          color: t.color,
          regions: slot
            ? [
                {
                  start: t.regionStart * slot.media.buffer.sampleRate,
                  end: t.regionEnd * slot.media.buffer.sampleRate,
                  color: t.color,
                },
              ]
            : [],
        });
      });
  });
  const i = s.focus,
    t = tracks[i],
    slot = e.slots[i];
  const set = async (k, v, playback = false) => {
    const prev = t[k];
    t[k] = v;
    try {
      if (playback && slot && e.voices.has(i)) await e.launch([i]);
      else e.mixer?.update(s.project);
    } catch (err) {
      t[k] = prev;
      throw err;
    }
    s.refresh();
  };
  aside.append(
    section(
      'Spur ' + (i + 1),
      field('Name', t.name, (v) => set('name', v), { type: 'text' }),
      field('Farbe', t.color, (v) => set('color', v), { type: 'color' }),
      button('Audio laden', () => s.pick(i)),
      button('Entladen', () => {
        e.drop(i);
        tracks[i] = defaultTrackState(i);
        s.refresh();
      }),
    ),
  );
  if (!mixing)
    aside.append(
      section(
        'Wiedergabe',
        row(
          check('Loop', t.loop, (v) => set('loop', v, true)),
          check('Reverse', t.reverse, (v) => set('reverse', v, true)),
          check('Sync', t.sync, (v) => set('sync', v, true)),
          check('Quantisiert', t.quantize, (v) => set('quantize', v)),
        ),
        choice('Modus', t.keyLock ? 'Key Lock' : 'Vinyl', ['Vinyl', 'Key Lock'], (v) =>
          set('keyLock', v === 'Key Lock', true),
        ),
        field(
          'Quelltempo',
          t.sourceBpm || '',
          (v) => {
            t.bpmManual = true;
            return set('sourceBpm', v, true);
          },
          { min: 20, max: 300 },
        ),
        field('Pitch · st', t.pitch, (v) => set('pitch', v, true), { min: -24, max: 24 }),
        field('Phase · Beats', t.phaseOffset, (v) => set('phaseOffset', v, true), { min: -256, max: 256 }),
        field('Startoffset · s', t.startOffset, (v) => set('startOffset', v, true), {
          min: 0,
          max: slot?.media.buffer.duration,
        }),
        choice('Loop-Länge', t.loopLength, ['full', ...LOOP_LENGTHS], (v) => set('loopLength', v, true)),
        ...['regionStart', 'regionEnd'].map((k, j) =>
          field(
            j ? 'Loop-Ende · s' : 'Loop-Start · s',
            t[k],
            (v) => {
              if (j ? v <= t.regionStart : v >= t.regionEnd) throw Error('Loop-Grenzen prüfen');
              return set(k, v, true);
            },
            { min: 0, max: slot?.media.buffer.duration },
          ),
        ),
        row(
          button('Phase −', () => set('phaseOffset', t.phaseOffset - 0.03125, true)),
          button('Phase +', () => set('phaseOffset', t.phaseOffset + 0.03125, true)),
          button('Bend −', () => e.bend(i, -1)),
          button('Bend +', () => e.bend(i, 1)),
          button('Resync', () => e.launch([i])),
        ),
      ),
    );
  const mix = section('Kanal & Effekte');
  for (const [label, k, min, max, step] of [
    ['Volume', 'volume', 0, 1.5, 0.01],
    ['Gain · dB', 'gainDb', -36, 18, 0.1],
    ['Pan', 'pan', -1, 1, 0.01],
    ['Low · dB', 'eqLow', -36, 15, 0.1],
    ['Mid · dB', 'eqMid', -36, 15, 0.1],
    ['High · dB', 'eqHigh', -36, 15, 0.1],
    ['HP · Hz', 'hpf', 20, 18000, 1],
    ['LP · Hz', 'lpf', 40, 22000, 1],
    ['Echo send', 'sendDelay', 0, 1, 0.01],
    ['Reverb send', 'sendReverb', 0, 1, 0.01],
  ]) {
    mix.append(
      field(
        label,
        t[k],
        (v) => {
          t[k] = v;
          e.mixer?.update(s.project);
          s.changed();
        },
        { min, max, step },
      ),
    );
  }
  mix.append(button('Spur rendern', () => s.mixdown([i])));
  aside.append(mix);
  if (mixing)
    main.append(
      section(
        'Master',
        row(
          check('Limiter', s.project.master.limiter, (v) => {
            s.project.master.limiter = v;
            e.mixer?.update(s.project);
            s.changed();
          }),
          check('Kompressor', s.project.master.compressor, (v) => {
            s.project.master.compressor = v;
            e.mixer?.update(s.project);
            s.changed();
          }),
          field(
            'Echo · Beats',
            s.project.fx.delayBeats,
            (v) => {
              s.project.fx.delayBeats = v;
              e.mixer?.update(s.project);
              s.changed();
            },
            { min: 0.0625, max: 4 },
          ),
          field(
            'Feedback',
            s.project.fx.delayFeedback,
            (v) => {
              s.project.fx.delayFeedback = v;
              e.mixer?.update(s.project);
              s.changed();
            },
            { min: 0, max: 0.9 },
          ),
        ),
        button('Mixdown exportieren', () => s.mixdown()),
      ),
    );
}

export function recorderView(s, main, aside) {
  const r = s.project.recorder,
    take = s.take,
    e = s.engine;
  const wave = el('canvas', null, 'detail-wave');
  wave.id = 'take-wave';
  main.append(
    section(
      'Loop Recorder',
      row(
        choice('Länge', r.length, RECORD_LENGTHS, (v) => {
          r.length = v;
          s.changed();
        }),
        choice('Eingang', r.source, ['master', 'selected'], (v) => {
          r.source = v;
          s.refresh();
        }),
        field(
          'Vorlauf · Takte',
          r.preRollBars,
          (v) => {
            r.preRollBars = v;
            s.changed();
          },
          { min: 0, max: 16, step: 1 },
        ),
      ),
      row(
        button('● Aufnahme / Stop', () => s.record(), null, 'record'),
        button('Overdub', () => s.record(true)),
        button('Overdub rückgängig', () => {
          if (!s.previousTake) throw Error('Kein Overdub vorhanden');
          s.take = s.previousTake;
          s.previousTake = null;
          s.project.recorder.take = s.take.source;
          s.refresh();
        }),
      ),
      wave,
      el(
        'p',
        take
          ? formatTime(take.buffer.duration) +
              ' · ' +
              take.buffer.length +
              ' Frames · ' +
              take.buffer.sampleRate +
              ' Hz'
          : 'Noch keine Aufnahme',
      ),
    ),
  );
  if (r.source === 'selected') {
    const box = section('Aufnahmespuren');
    r.indices ||= [];
    s.project.tracks.forEach((t, i) =>
      box.append(
        check(t.name, r.indices.includes(i), (v) => {
          r.indices = v ? [...new Set([...r.indices, i])] : r.indices.filter((n) => n !== i);
          s.changed();
        }),
      ),
    );
    main.append(box);
  }
  requestAnimationFrame(() => paint(wave, take, { stereo: true }));
  aside.append(
    section(
      'Aufnahme bearbeiten',
      field(
        'Overdub-Feedback',
        r.feedback,
        (v) => {
          r.feedback = v;
          s.changed();
        },
        { min: 0, max: 1, step: 0.01 },
      ),
      button('▶ Vorhören / Stop', () => s.preview(take)),
      s.targetSelect(),
      button('An Sampler', () => {
        s.requireTake();
        s.assign(s.focus, take, take.source, take.bpm);
        s.tab('sampler');
      }),
      button('An Cutter', () => {
        s.requireTake();
        s.cutter.loaded(take, take.source);
        s.tab('cutter');
      }),
      button('In Bibliothek speichern', () => s.exportTake(true)),
      button('Aufnahme exportieren', () => s.exportTake(false)),
    ),
  );
}
export function updateMeters(s) {
  const mixer = s.engine.mixer;
  for (const node of document.querySelectorAll('[data-meter]'))
    node.value = mixer?.strips[node.dataset.meter]?.meter.level.peak || 0;
  for (const node of document.querySelectorAll('[data-reading]'))
    node.textContent = levelText(mixer?.strips[node.dataset.reading]?.meter.level);
  const level = mixer?.master.level;
  document.querySelector('#master-meter').value = level?.peak || 0;
  document.querySelector('#master-level').textContent =
    levelText(level) + (level?.inputPeak > 1 ? ' · CLIP' : '');
}
