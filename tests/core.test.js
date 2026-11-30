import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { analyzeTrack } from '../src/core/analysis.js';
import { drumLoop, sine, silence, estimateFrequency, concat, clickTrack } from '../src/core/testsignals.js';
import { TempoMap, nextGridBeat, beatsToFrames, QUANT } from '../src/core/clock.js';
import { tempoRatio, foldToTempo, sourceOffsetSeconds } from '../src/core/sync.js';
import * as grid from '../src/core/beatgrid.js';
import { createRegion, splitRegion, mergeRegions, renderRegion, peakOf } from '../src/core/regions.js';
import { buildPeaks, pickLevel } from '../src/core/peaks.js';
import { decodeWav, encodeWav } from '../src/core/wav.js';
import { createProject, migrateProject, validateProject } from '../src/core/project.js';
const require = createRequire(import.meta.url),
  { audioJob } = require('../main/audio-jobs'),
  ffmpeg = require('ffmpeg-static');
const { Store } = require('../main/store'),
  { Library } = require('../main/library');
const sr = 22050;
for (const bpm of [120, 128, 132, 136, 140, 142, 145, 150, 160])
  test('syncopated drums ' + bpm + ' BPM', () => {
    const pcm = drumLoop({ bpm, beats: 32, sr, syncopated: true });
    const a = analyzeTrack([pcm], sr);
    assert.ok(Math.abs(a.bpm - bpm) < 0.15, 'detected ' + a.bpm);
    assert.ok(a.confidence > 0.3);
    assert.ok(a.kickOnsets.length >= 24);
    assert.ok(a.candidates.some((c) => c.relation === 'half-time'));
  });
test('known offset, click track, breakdown, tempo change and silence', () => {
  const offset = 0.126,
    bpm = 140;
  const pcm = drumLoop({
    bpm,
    sr,
    offset,
    sections: [
      { beats: 32, kicks: true, hats: true },
      { beats: 16, hats: true },
      { beats: 32, kicks: true, perc: true },
    ],
  });
  const a = analyzeTrack([pcm], sr);
  assert.ok(Math.abs(a.bpm - bpm) < 0.3);
  assert.ok(Math.abs(a.beatOffset - offset) < 0.025, 'offset ' + a.beatOffset);
  assert.equal(analyzeTrack([silence(3, sr)], sr).bpm, 0);
  assert.ok(Math.abs(analyzeTrack([clickTrack({ bpm: 128, seconds: 16, sr })], sr).bpm - 128) < 0.5);
  const drift = analyzeTrack(
    [concat(drumLoop({ bpm: 130, beats: 48, sr }), drumLoop({ bpm: 146, beats: 48, sr }))],
    sr,
  );
  assert.equal(drift.drift.variable, true);
});
test('quantization, locks, bar duration and continuous tempo change', () => {
  const g = grid.createGrid(140, 0.115);
  assert.equal(grid.snapFrame(g, 5100, 44100, 1), Math.round(0.115 * 44100));
  assert.throws(() => grid.setBpm({ ...g, locked: true }, 150));
  assert.equal(grid.halfBpm(grid.doubleBpm(g)).bpm, 140);
  for (const v of Object.values(QUANT)) assert.ok(nextGridBeat(3.31, v) >= 3.31);
  const m = new TempoMap(142);
  m.reset(0.123);
  const before = m.beatAt(2.4);
  m.setBpm(145, 2.4);
  assert.equal(m.beatAt(2.4), before);
  assert.equal(beatsToFrames(16, 142, 48000), 324507);
  for (const bpm of [138, 145, 132, 148]) {
    assert.equal(foldToTempo(bpm / 2, 142), bpm);
    const b = m.beatAt(1800);
    assert.ok(Math.abs(m.timeAt(b) - 1800) < 1e-10);
    assert.ok(
      Math.abs(
        sourceOffsetSeconds({ beat: b, launchBeat: 0, loopBeats: 4, regionStart: 0, sourceBpm: bpm }) /
          tempoRatio(145, bpm) -
          ((b % 4) * 60) / 145,
      ) < 1e-9,
    );
  }
});
test('sample-exact non-destructive rendering, peaks and PCM formats', () => {
  const pcm = sine({ freq: 440, sr, seconds: 4 }),
    original = pcm.slice();
  const r = createRegion(101, 9753, 'cut', {
    normalize: true,
    fadeIn: 0.001,
    fadeOut: 0.001,
    dcRemove: true,
  });
  const split = splitRegion(r, 500);
  assert.equal(mergeRegions(split).end, r.end);
  const out = renderRegion([pcm], sr, r);
  assert.equal(out[0].length, 9652);
  assert.ok(Math.abs(peakOf(out) - 10 ** (-1 / 20)) < 1e-5);
  assert.deepEqual(pcm, original);
  for (const bits of [16, 24, '32f']) {
    const decoded = decodeWav(encodeWav(out, sr, { bits, dither: true }));
    assert.equal(decoded.frames, 9652);
    assert.ok(Math.abs(decoded.channels[0][200] - out[0][200]) < 0.0001);
  }
  assert.ok(pickLevel(buildPeaks([pcm], sr), 4096).step >= 128);
});
test('Rubber Band changes tempo and preserves 440 Hz', async (t) => {
  const pcm = sine({ freq: 440, sr, seconds: 3 });
  for (const source of [132, 145, 148]) {
    const ratio = 142 / source;
    const [audio] = await audioJob(ffmpeg, {
      kind: 'stretch',
      item: { name: 'tone', sampleRate: sr, channels: [pcm] },
      ratio,
      pitch: 1,
      loop: true,
    });
    assert.equal(audio.length, Math.round(pcm.length / ratio));
    const frequency = estimateFrequency(audio.subarray(sr / 2, sr * 2), sr);
    t.diagnostic(source + ' → 142 BPM: ' + frequency.toFixed(3) + ' Hz, ' + audio.length + ' frames');
    assert.ok(Math.abs(frequency - 440) < 1);
  }
});
test('decode, batch output formats, resampling and existing-file protection', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arv-formats-'));
  try {
    const pcm = sine({ freq: 550, sr, seconds: 1 }),
      item = { name: 'fixture', channels: [pcm], sampleRate: sr, meta: { artist: 'ARV', bpm: 142 } };
    for (const type of ['wav', 'mp3', 'flac']) {
      const dest = path.join(dir, 'sample.' + type),
        job = { kind: 'export', dest, item, format: { type, bits: 24, rate: 48000, mp3Kbps: 192 } };
      await audioJob(ffmpeg, job);
      const original = await fs.readFile(dest);
      await assert.rejects(audioJob(ffmpeg, job));
      assert.deepEqual(await fs.readFile(dest), original);
      const decoded = decodeWav(await audioJob(ffmpeg, { kind: 'decode', file: dest }));
      assert.equal(decoded.sampleRate, 48000);
      assert.equal(decoded.frames, 48000);
    }
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
});
test('schema migration, cache invalidation, autosave, missing library files and relink', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arv-store-'));
  let lib;
  try {
    const store = new Store(dir);
    await store.init();
    const p = createProject();
    p.master.bpm = 145;
    p.notes = 'Test';
    const name = path.join(dir, 'performance.arvproj');
    await store.writeProject(name, p);
    assert.deepEqual(validateProject(await store.readProject(name)), p);
    assert.equal(migrateProject({ schema: 1, masterBpm: 132 }).tracks.length, 8);
    assert.throws(() => migrateProject({ schema: 999 }));
    const info = { path: name, size: 10, mtimeMs: 5 };
    await store.cacheSet(info, { version: 3, bpm: 142 });
    assert.equal((await store.cacheGet(info, 3)).bpm, 142);
    assert.equal(await store.cacheGet({ ...info, size: 11 }, 3), null);
    await store.writeProject(store.autosaveFile, p);
    const restarted = new Store(dir);
    await restarted.init();
    assert.equal((await restarted.recoveryInfo()).available, true);
    lib = new Library(path.join(dir, 'samples.sqlite'));
    const source = path.join(dir, 'old', 'sound.wav'),
      entry = lib.add({ path: source, tags: 'tribal', favorite: true });
    assert.equal(lib.list({ search: 'tribal' }).rows[0].missing, true);
    lib.relocate(path.dirname(source), dir);
    assert.equal(lib.get(entry.id).path, path.join(dir, 'sound.wav'));
  } finally {
    lib?.close();
    await fs.rm(dir, { force: true, recursive: true });
  }
});

test('stretched percussion aligns with the master beat after transient compensation', async (t) => {
  const rate = 44100;
  let worst = 0;
  for (const bpm of [132, 138, 145, 148]) {
    const pcm = drumLoop({ bpm, beats: 16, sr: rate, hats: false, claps: false });
    const [out] = await audioJob(ffmpeg, {
      kind: 'stretch',
      item: { name: 'Kick', channels: [pcm], sampleRate: rate },
      loop: true,
      ratio: 142 / bpm,
      pitch: 1,
    });
    for (let i = 1; i < 16; i++) {
      const anchor = Math.round((i * rate * 60) / 142);
      let j = anchor - Math.round(rate * 0.04);
      while (j < anchor + rate * 0.04 && Math.abs(out[j]) < 0.15) j++;
      worst = Math.max(worst, (Math.abs(j - anchor) / rate) * 1000);
    }
  }
  t.diagnostic('Maximum kick onset deviation ' + worst.toFixed(2) + ' ms');
  assert.ok(worst < 8);
});
test('competing encodes publish exactly one file without removing the winner', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arv-race-'));
  try {
    const job = {
      kind: 'export',
      item: { name: 'race', channels: [silence(0.2, sr)], sampleRate: sr },
      format: { type: 'wav', bits: 24 },
      dest: path.join(dir, 'same.wav'),
    };
    const result = await Promise.allSettled([audioJob(ffmpeg, job), audioJob(ffmpeg, job)]);
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(decodeWav(await fs.readFile(job.dest)).frames, Math.round(0.2 * sr));
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
});
