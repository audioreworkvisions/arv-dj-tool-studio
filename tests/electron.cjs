// Real main, preload, renderer, FFmpeg and AudioWorklet; dialogs pick isolated test fixtures.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises'),
  sync = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const tmp = sync.mkdtempSync(path.join(os.tmpdir(), 'arv-electron-test-'));
const root = process.env.ARV_PACKAGED_ASAR || path.resolve(__dirname, '..');
const profile = path.join(tmp, 'profile');
app.setPath('userData', profile);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-timer-throttling');
let nextFile = path.join(tmp, 'Groove.wav');
const project = path.join(tmp, 'Session.arvproj');
dialog.showOpenDialog = async (_, options) => ({
  canceled: false,
  filePaths: [options.properties.includes('openDirectory') ? tmp : nextFile],
});
dialog.showSaveDialog = async () => ({ canceled: false, filePath: project });
dialog.showMessageBox = async () => ({ response: 1 });
const errors = [];
const timeout = setTimeout(() => {
  console.error('Timeout');
  app.exit(1);
}, 120000);
app.on('browser-window-created', (_, win) => {
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  win.webContents.on('did-finish-load', async () => {
    const execute = (fn) => win.webContents.executeJavaScript('(' + fn.toString() + ')()', true);
    try {
      const { encodeWav } = await import('../src/core/wav.js'),
        { drumLoop } = await import('../src/core/testsignals.js');
      const pcm = drumLoop({ bpm: 142, beats: 16, sr: 44100, syncopated: true });
      await fs.writeFile(nextFile, encodeWav([pcm], 44100, { bits: 24 }));
      const original = await fs.readFile(nextFile);
      const boot = await execute(async () => {
        const mod = await import('arv://app/src/studio.js');
        await mod.initialized;
        window.studioTest = mod.studio;
        return { tracks: mod.studio.project.tracks.length, version: (await window.arv.info()).version };
      });
      assert.equal(boot.tracks, 8);
      console.log('Boot: ' + JSON.stringify(boot));
      const imported = await execute(async () => {
        const s = window.studioTest;
        await [...document.querySelectorAll('button')]
          .find((b) => b.textContent === 'Track öffnen')
          .onclick();
        const c = s.cutter;
        c.sel = [0, c.media.buffer.length];
        c.add();
        c.current.name = 'Groove Loop';
        c.current.fadeIn = c.current.fadeOut = 0;
        await s.sendCuts();
        c.sel = [100, 2000];
        c.add();
        return [
          c.media.buffer.sampleRate,
          c.media.analysis.bpm,
          c.regions.length,
          s.engine.slots[0].media.buffer.length,
        ];
      });
      assert.equal(imported[0], 44100);
      assert.ok(Math.abs(imported[1] - 142) < 0.25);
      assert.equal(imported[2], 2);
      assert.equal(imported[3], pcm.length);
      console.log('Import / cutter / sampler: ' + JSON.stringify(imported));
      if (process.env.ARV_QA_SCREEN)
        await fs.writeFile(process.env.ARV_QA_SCREEN, (await win.webContents.capturePage()).toPNG());
      const exports = await execute(async () => {
        const s = window.studioTest;
        await window.arv.settings.chooseDir('exportDir');
        const result = [];
        for (const type of ['wav', 'mp3', 'flac']) {
          await s.setting({ export: { type, bits: 24 } });
          const r = await s.exportCuts(true);
          result.push(r.results.every((v) => v.ok));
        }
        return result;
      });
      assert.deepEqual(exports, [true, true, true]);
      const live = await execute(async () => {
        const s = window.studioTest,
          e = s.engine,
          m = s.cutter.media,
          src = s.cutter.data.source;
        for (let i = 1; i < 8; i++) s.assign(i, m, src, [138, 145, 132, 148][i % 4]);
        s.project.tracks.forEach((t, i) => {
          t.loopLength = '1 bar';
          t.volume = 0.15;
          t.regionStart = 0;
          t.keyLock = i === 4;
        });
        s.project.master.quantize = '1 beat';
        await e.launch();
        const times = [...e.voices.values()].map((v) => v.when);
        if (new Set(times).size !== 1) throw Error('Ungleicher Start');
        await e.tempo(145);
        const recorded = await new Promise((resolve, reject) => {
          e.arm({ length: '1 bar', preRollBars: 0, indices: null }, resolve).catch(reject);
        });
        let peak = 0;
        for (const n of recorded.getChannelData(0)) peak = Math.max(peak, Math.abs(n));
        const v = e.voices.get(0);
        e.stopTrack(0);
        const stopBeat = e.map.beatAt(v.ends);
        const runtime = await window.arv.perf();
        const output = {
          cpu: runtime.cpu,
          memoryMb: runtime.memoryMb,
          underruns: e.ctx.playbackStats?.underrunEvents,
          tracks: e.voices.size,
          frames: recorded.length,
          sr: recorded.sampleRate,
          peak,
          stopBeat,
        };
        e.stop();
        return output;
      });
      assert.equal(live.tracks, 8);
      assert.equal(live.frames, Math.round((live.sr * 240) / 145));
      assert.ok(live.peak > 0.005 && live.peak <= 0.978);
      assert.ok(Math.abs(live.stopBeat - Math.round(live.stopBeat)) < 1e-6);
      console.log('Live engine / retime / recording: ' + JSON.stringify(live));
      const take = await execute(async () => {
        const s = window.studioTest;
        s.project.recorder.length = '1 bar';
        s.project.master.quantize = 'off';
        await s.engine.launch();
        await s.record();
        const wait = async (test) => {
          const end = Date.now() + 12000;
          while (!test()) {
            if (Date.now() > end) throw Error('Take fehlte');
            await new Promise((r) => setTimeout(r, 40));
          }
        };
        await wait(() => s.take && !s.finishing);
        const first = s.take;
        await s.record(true);
        await wait(() => s.take !== first && !s.finishing);
        s.engine.stop();
        const id = s.take.source.file;
        s.assign(7, s.take, s.take.source, s.take.bpm);
        s.cutter.loaded(s.take, s.take.source);
        const result = await s.save();
        return { id, frames: s.take.buffer.length, prior: first.buffer.length, path: result.path };
      });
      assert.equal(take.path, project);
      assert.equal(take.prior, take.frames);
      console.log('Overdub / asset: ' + take.frames + ' frames');
      nextFile = project;
      const loaded = await execute(async () => {
        const s = window.studioTest;
        await s.openProject();
        const tabs = [];
        for (const page of ['cutter', 'sampler', 'mixer', 'recorder', 'library', 'project', 'settings']) {
          s.tab(page);
          await new Promise((r) => setTimeout(r, 80));
          tabs.push(document.getElementById('center').innerText.length > 8);
        }
        const rendered = await s.engine.render([0, 4], 1);
        let peak = 0;
        for (const n of rendered.getChannelData(0)) peak = Math.max(peak, Math.abs(n));
        return {
          missing: s.missing.size,
          take: s.take.buffer.length,
          cut: s.cutter.media.buffer.length,
          slot: s.engine.slots[7].media.buffer.length,
          tabs,
          peak,
        };
      });
      assert.deepEqual(loaded.tabs, Array(7).fill(true));
      assert.equal(loaded.missing, 0);
      assert.equal(loaded.take, take.frames);
      assert.equal(loaded.slot, take.frames);
      assert.equal(loaded.cut, take.frames);
      assert.ok(loaded.peak > 0.001);
      const mixerSignals = await execute(async () => {
        const s = window.studioTest,
          t = s.project.tracks[0];
        const peak = (channel) => channel.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
        t.mute = true;
        const muted = await s.engine.render([0], 1);
        t.mute = false;
        t.pan = 1;
        const panned = await s.engine.render([0], 1);
        t.pan = 0;
        return [
          peak(muted.getChannelData(0)),
          peak(panned.getChannelData(0)),
          peak(panned.getChannelData(1)),
        ];
      });
      assert.equal(mixerSignals[0], 0);
      assert.ok(mixerSignals[1] < 1e-5 && mixerSignals[2] > 0.001);
      console.log('Mute and pan verified in rendered PCM: ' + mixerSignals.join(', '));
      console.log('Session restore / offline mixdown: ' + JSON.stringify(loaded));
      assert.deepEqual(await fs.readFile(path.join(tmp, 'Groove.wav')), original);
      await fs.rename(path.join(tmp, 'Groove.wav'), path.join(tmp, 'Moved.wav'));
      const missing = await execute(async () => {
        const s = window.studioTest;
        await s.openProject();
        return s.missing.size;
      });
      assert.ok(missing > 0);
      nextFile = path.join(tmp, 'Moved.wav');
      const relinked = await execute(async () => {
        const s = window.studioTest;
        await s.relink(0, await window.arv.project.relink());
        return !!s.engine.slots[0];
      });
      assert.equal(relinked, true);
      console.log('Source fingerprint unchanged; missing sources: ' + missing + '; relink passed');
      const recorderEdges = await execute(async () => {
        const sr = 8000,
          ctx = new OfflineAudioContext(2, 4096, sr);
        await ctx.audioWorklet.addModule('arv://app/src/audio/processor.js');
        const node = new AudioWorkletNode(ctx, 'arv-recorder', {
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
        });
        const src = ctx.createBufferSource(),
          b = ctx.createBuffer(1, 4096, sr);
        for (let i = 0; i < 4096; i++) b.getChannelData(0)[i] = i / 4096;
        src.buffer = b;
        src.connect(node).connect(ctx.destination);
        src.start();
        const chunks = [],
          done = new Promise((resolve) => {
            node.port.onmessage = ({ data }) => {
              if (data.channels) chunks.push(data.channels[0]);
              if (data.done) resolve(data.count);
            };
          });
        node.port.postMessage({ type: 'arm', start: 281, end: 1399, id: 1 });
        await ctx.startRendering();
        return { count: await done, first: chunks[0][0], last: chunks.at(-1).at(-1) };
      });
      assert.equal(recorderEdges.count, 1118);
      assert.equal(recorderEdges.first, 281 / 4096);
      assert.equal(recorderEdges.last, 1398 / 4096);
      console.log('Recorder quantum boundary samples matched');
      const drift = await execute(require('./long-sync.cjs'));
      console.log('30-minute offline drift: ' + JSON.stringify(drift));
      assert.ok(Math.max(...drift.maxFrameErrors) <= 3);
      const repeated = await execute(async () => {
        const s = window.studioTest,
          info = (await window.arv.files.open())[0],
          baseline = await window.arv.perf();
        for (let i = 0; i < 12; i++) {
          await s.load(1, info);
          s.engine.drop(1);
        }
        const after = await window.arv.perf();
        return {
          loads: 12,
          beforeMb: baseline.memoryMb,
          afterMb: after.memoryMb,
          cacheEntries: s.cache.size,
          activeVoices: s.engine.voices.size,
        };
      });
      console.log('Repeated load: ' + JSON.stringify(repeated));
      assert.equal(repeated.activeVoices, 0);
      assert.ok(repeated.cacheEntries <= 64);
      assert.deepEqual(errors, []);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, errors);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});
require(path.join(root, 'main.js'));
process.on('exit', () => {
  try {
    sync.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* Windows may still hold the Electron profile during shutdown. */
  }
});
