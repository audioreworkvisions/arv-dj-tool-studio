// IPC surface of the main process. Every channel validates its arguments;
// the renderer never receives raw filesystem or process access.
const { app, dialog, ipcMain } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const crypto = require('node:crypto');
const { audioJob } = require('./audio-jobs');
const { run, normalizeFormat } = require('../export');
const { registerMedia, mediaPath, AUDIO_EXT, fingerprints } = require('./protocol');
const { CATEGORIES } = require('./library');

const AUDIO_FILTER = [{ name: 'Audio', extensions: ['mp3', 'wav', 'flac', 'aiff', 'aif', 'm4a', 'ogg'] }];
const PROJECT_FILTER = [{ name: 'ARV Projekt', extensions: ['arvproj'] }];
const ANALYSIS_VERSION = 4;

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Ungültige Anfrage');
}

// Parse `ffmpeg -i` diagnostics: native sample rate, channels, duration, tags.
function parseProbe(text) {
  const out = { sampleRate: 0, channels: 0, duration: 0, codec: '', tags: {} };
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  if (dur) out.duration = Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]);
  const st = /Stream #\d+:\d+[^\n]*?: Audio: ([^\s,]+)[^\n]*?(\d+) Hz, ([^,\n]+)/.exec(text);
  if (st) {
    out.codec = st[1];
    out.sampleRate = Number(st[2]);
    const layout = st[3].trim();
    out.channels = layout.startsWith('mono')
      ? 1
      : layout.startsWith('stereo')
        ? 2
        : Number(/(\d+) channels/.exec(layout)?.[1]) || 2;
  }
  const head = text.split(/\n\s*Duration:/)[0];
  for (const line of head.split('\n')) {
    const m = /^\s{4}([\w ]+?)\s*:\s(.*)$/.exec(line.replace(/\r$/, ''));
    if (m) out.tags[m[1].trim().toLowerCase()] = m[2].trim().slice(0, 300);
  }
  return out;
}

function registerIpc({ getWindow, store, library, ffmpegPath, core }) {
  const stretchJobs = new Map();
  const { sanitizeFileName } = core.util;
  const { migrateProject, validateProject } = core.project;
  const exportState = { cancelled: false, controller: null, running: false };

  async function probe(file) {
    try {
      // FFmpeg exits non-zero without an output file; the stream info is in stderr.
      await run(ffmpegPath, [
        '-hide_banner',
        '-nostdin',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        { mp3: 'mp3', wav: 'wav', flac: 'flac', aif: 'aiff', aiff: 'aiff', ogg: 'ogg', m4a: 'mov' }[
          path.extname(file).slice(1).toLowerCase()
        ],
        '-i',
        file,
      ]);
    } catch (e) {
      return parseProbe(String(e.message || ''));
    }
    return parseProbe('');
  }

  async function describe(file) {
    const info = await registerMedia(file);
    info.probe = await probe(info.path);
    return info;
  }

  function infoForToken(token) {
    const file = mediaPath(token);
    assert(file, 'Unbekannte Audiodatei');
    const stat = fsSync.statSync(file);
    assert(
      fingerprints.get(token) === stat.size + '|' + stat.mtimeMs,
      'Audiodatei wurde geändert. Bitte neu laden.',
    );
    return { path: file, size: stat.size, mtimeMs: stat.mtimeMs };
  }

  const handle = (channel, fn) =>
    ipcMain.handle(channel, async (event, ...args) => {
      assert(
        event.senderFrame === getWindow()?.webContents.mainFrame &&
          event.senderFrame?.url === 'arv://app/index.html',
        'Unbekannter Absender',
      );
      return fn(...args);
    });

  // ---- files ----
  handle('file:open', async (opts) => {
    const r = await dialog.showOpenDialog(getWindow(), {
      properties: opts?.multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: AUDIO_FILTER,
    });
    if (r.canceled) return [];
    const out = [];
    for (const f of r.filePaths.slice(0, 64)) out.push(await describe(f));
    return out;
  });
  handle('file:register', async (file) => describe(file));

  handle('file:decode', (token) => {
    const file = mediaPath(token);
    assert(file, 'Audioquelle fehlt');
    return audioJob(ffmpegPath, { kind: 'decode', file });
  });
  handle('audio:stretch', async (id, item, ratio, pitch, loop) => {
    validateItem(item);
    assert(typeof id === 'string' && id.length <= 80 && !stretchJobs.has(id));
    assert(
      Number.isFinite(ratio) &&
        ratio >= 0.05 &&
        ratio <= 20 &&
        Number.isFinite(pitch) &&
        pitch >= 0.25 &&
        pitch <= 4,
    );
    const controller = new AbortController();
    stretchJobs.set(id, controller);
    try {
      return await audioJob(
        ffmpegPath,
        { kind: 'stretch', item, ratio, pitch, loop: !!loop },
        controller.signal,
      );
    } finally {
      stretchJobs.delete(id);
    }
  });
  handle('audio:cancel', (id) => stretchJobs.get(id)?.abort());
  // ---- analysis cache ----
  handle('cache:get', async (token) => store.cacheGet(infoForToken(token), ANALYSIS_VERSION));
  handle('cache:set', async (token, analysis) => {
    assert(
      analysis && typeof analysis === 'object' && analysis.version === ANALYSIS_VERSION,
      'Ungültige Analyse',
    );
    return store.cacheSet(infoForToken(token), analysis);
  });
  handle('cache:clear', async (token) => store.cacheDelete(infoForToken(token)));

  // ---- settings ----
  handle('settings:get', async () => store.settings);
  handle('settings:set', async (patch) => store.patchSettings(patch));
  handle('settings:chooseDir', async (key) => {
    assert(['traktorDir', 'exportDir', 'libraryDirs'].includes(key));
    const r = await dialog.showOpenDialog(getWindow(), { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return store.settings;
    return store.setDir(key, r.filePaths[0]);
  });
  handle('settings:clearDir', async (key) => {
    assert(['traktorDir', 'exportDir'].includes(key));
    return store.setDir(key, '');
  });
  handle('settings:removeLibraryDir', async (dir) => store.removeLibraryDir(String(dir)));

  // ---- export ----
  async function uniqueDest(dir, base, ext) {
    for (let i = 0; i < 10000; i++) {
      const dest = path.join(dir, base + (i ? ` (${i})` : '') + '.' + ext);
      if (!fsSync.existsSync(dest)) return dest;
    }
    throw new Error('Kein freier Dateiname');
  }

  function validateItem(item) {
    assert(item && typeof item.name === 'string', 'Export: Name fehlt');
    assert(
      Array.isArray(item.channels) && item.channels.length >= 1 && item.channels.length <= 2,
      'Export: Kanäle ungültig',
    );
    const len = item.channels[0].length;
    for (const c of item.channels)
      assert(c instanceof Float32Array && c.length === len && len > 0, 'Export: Audiodaten ungültig');
    assert(
      Number.isInteger(item.sampleRate) && item.sampleRate >= 8000 && item.sampleRate <= 192000,
      'Export: Samplerate ungültig',
    );
  }

  handle('export:run', async (job) => {
    assert(!exportState.running, 'Es läuft bereits ein Export');
    assert(
      job && Array.isArray(job.items) && job.items.length > 0 && job.items.length <= 500,
      'Keine gültige Auswahl',
    );
    const format = normalizeFormat(job.format);
    job.items.forEach(validateItem);
    let dir;
    exportState.running = true;
    exportState.cancelled = false;
    exportState.controller = new AbortController();
    try {
      if (job.dest === 'traktor') dir = store.settings.traktorDir;
      else if (job.dest === 'export' && store.settings.exportDir) dir = store.settings.exportDir;
      else if (job.dest === 'library') {
        assert(store.settings.libraryDirs.length, 'Kein Bibliotheksordner eingerichtet (Einstellungen)');
        dir = path.join(
          store.settings.libraryDirs[0],
          CATEGORIES.includes(job.category) ? job.category : 'Custom Collections',
        );
      } else {
        const d = await dialog.showOpenDialog(getWindow(), {
          properties: ['openDirectory', 'createDirectory'],
        });
        if (d.canceled) return null;
        dir = d.filePaths[0];
      }
      assert(dir, 'Zielordner ist nicht eingerichtet (Einstellungen)');
      await fs.mkdir(dir, { recursive: true });
      const results = [];
      const win = getWindow();
      for (let i = 0; i < job.items.length; i++) {
        const item = job.items[i];
        if (exportState.cancelled) {
          results.push({ name: item.name, ok: false, error: 'Abgebrochen' });
          continue;
        }
        const dest = await uniqueDest(dir, sanitizeFileName(item.name), format.type);
        win?.webContents.send('export:progress', {
          done: i,
          total: job.items.length,
          name: path.basename(dest),
        });
        try {
          await audioJob(ffmpegPath, { kind: 'export', item, dest, format }, exportState.controller.signal);
          let libraryRow = null;
          if (job.addToLibrary || job.dest === 'library') {
            libraryRow = library.add({
              path: dest,
              name: path.parse(dest).name,
              category: item.meta?.category || job.category,
              bpm: item.meta?.bpm,
              key: item.meta?.key,
              duration: item.channels[0].length / item.sampleRate,
              bars: item.meta?.bars,
              artist: item.meta?.artist,
              track: item.meta?.title,
              source_path: item.meta?.sourcePath,
            });
          }
          results.push({
            name: path.basename(dest),
            path: dest,
            ok: true,
            libraryId: libraryRow?.id ?? null,
          });
        } catch (e) {
          results.push({
            name: path.basename(dest),
            ok: false,
            error: exportState.cancelled ? 'Abgebrochen' : String(e.message || e).slice(0, 400),
          });
        }
      }
      win?.webContents.send('export:progress', { done: job.items.length, total: job.items.length, name: '' });
      return { dir, results };
    } finally {
      exportState.running = false;
    }
  });
  handle('export:cancel', async () => {
    exportState.cancelled = true;
    exportState.controller?.abort();
    return true;
  });

  // ---- library ----
  handle('library:categories', async () => CATEGORIES);
  handle('library:list', async (query) => library.list(query && typeof query === 'object' ? query : {}));
  handle('library:update', async (id, patch) =>
    library.update(id, patch && typeof patch === 'object' ? patch : {}),
  );
  handle('library:remove', async (id) => library.remove(id));
  handle('library:open', async (id) => {
    const row = library.get(id);
    assert(row, 'Eintrag nicht gefunden');
    const info = await describe(row.path);
    library.touch(id);
    return { row, info };
  });
  handle('library:addFiles', async (category) => {
    const r = await dialog.showOpenDialog(getWindow(), {
      properties: ['openFile', 'multiSelections'],
      filters: AUDIO_FILTER,
    });
    if (r.canceled) return 0;
    let n = 0;
    for (const f of r.filePaths.slice(0, 2000)) {
      const p = await probe(f);
      library.add({
        path: f,
        category,
        duration: p.duration,
        artist: p.tags.artist,
        track: p.tags.title,
        bpm: Number(p.tags.tbpm || p.tags.bpm) || 0,
        key: p.tags.tkey || p.tags.initialkey || '',
      });
      n++;
    }
    return n;
  });
  handle('library:scan', async (dir, category) => {
    assert(store.settings.libraryDirs.includes(dir), 'Ordner ist kein Bibliotheksordner');
    return library.scan(dir, category);
  });
  handle('library:relocate', async (oldDir) => {
    assert(typeof oldDir === 'string' && oldDir.length > 0);
    const r = await dialog.showOpenDialog(getWindow(), {
      title: 'Neuen Speicherort des Ordners wählen',
      properties: ['openDirectory'],
    });
    if (r.canceled) return null;
    const moved = library.relocate(oldDir, r.filePaths[0]);
    if (store.settings.libraryDirs.includes(oldDir)) {
      await store.removeLibraryDir(oldDir);
      await store.setDir('libraryDirs', r.filePaths[0]);
    }
    return { moved, dir: r.filePaths[0], settings: store.settings };
  });

  // ---- projects ----
  handle(
    'project:confirmClose',
    async () =>
      (
        await dialog.showMessageBox(getWindow(), {
          type: 'question',
          buttons: ['Speichern', 'Für Wiederherstellung behalten', 'Verwerfen', 'Abbrechen'],
          defaultId: 0,
          cancelId: 3,
          message: 'Ungespeichertes Projekt schließen?',
        })
      ).response,
  );
  handle(
    'project:confirmReplace',
    async () =>
      (
        await dialog.showMessageBox(getWindow(), {
          type: 'question',
          buttons: ['Abbrechen', 'Änderungen verwerfen'],
          defaultId: 0,
          cancelId: 0,
          message: 'Ungespeicherte Änderungen verwerfen und Projekt wechseln?',
        })
      ).response === 1,
  );
  async function resolveSources(data, assetsDir) {
    const resolveOne = async (source) => {
      if (!source) return null;
      const file = source.type === 'asset' ? path.join(assetsDir, path.basename(source.file)) : source.path;
      try {
        return await describe(file);
      } catch {
        return { missing: true, path: file, name: path.basename(file) };
      }
    };
    const tracks = [];
    for (const t of data.tracks) tracks.push(await resolveOne(t.source));
    return {
      tracks,
      cutter: await resolveOne(data.cutter?.source),
      take: await resolveOne(data.recorder?.take),
    };
  }

  function validateAssets(assets) {
    assert(Array.isArray(assets) && assets.length <= 200, 'Ungültige Assets');
    for (const a of assets) {
      assert(a && typeof a.file === 'string', 'Ungültiges Asset');
      if (a.token) {
        a.sourcePath = mediaPath(a.token);
        assert(a.sourcePath, 'Quelle fehlt');
      } else {
        delete a.sourcePath;
        assert(a.bytes instanceof Uint8Array, 'Ungültiges Asset');
      }
    }
    return assets;
  }

  async function openProjectFile(file, assetsDir) {
    const data = migrateProject(await store.readProject(file));
    return { path: file, data, resolved: await resolveSources(data, assetsDir || store.assetsDirFor(file)) };
  }

  handle('project:save', async ({ path: current, saveAs, data, assets }) => {
    validateProject(data);
    validateAssets(assets || []);
    let file =
      typeof current === 'string' && !saveAs && store.settings.recent.includes(current) ? current : null;
    if (!file) {
      const r = await dialog.showSaveDialog(getWindow(), {
        filters: PROJECT_FILTER,
        defaultPath: sanitizeFileName(data.name || 'Projekt') + '.arvproj',
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath.toLowerCase().endsWith('.arvproj') ? r.filePath : r.filePath + '.arvproj';
    }
    data.savedAt = new Date().toISOString();
    await store.writeProject(file, data, assets || []);
    await store.addRecent(file);
    const existing = fsSync.existsSync(store.assetsDirFor(file))
      ? await fs.readdir(store.assetsDirFor(file))
      : [];
    return { path: file, savedAt: data.savedAt, assets: existing, recent: store.settings.recent };
  });

  handle('project:open', async (recentPath) => {
    let file;
    if (typeof recentPath === 'string') {
      assert(store.settings.recent.includes(recentPath), 'Projekt nicht in der Liste');
      file = recentPath;
    } else {
      const r = await dialog.showOpenDialog(getWindow(), {
        properties: ['openFile'],
        filters: PROJECT_FILTER,
      });
      if (r.canceled) return null;
      file = r.filePaths[0];
    }
    const out = await openProjectFile(file);
    await store.addRecent(file);
    out.recent = store.settings.recent;
    return out;
  });

  handle('project:assetList', async (current) => {
    if (typeof current !== 'string' || !store.settings.recent.includes(current)) return [];
    const dir = store.assetsDirFor(current);
    return fsSync.existsSync(dir) ? fs.readdir(dir) : [];
  });

  handle('project:autosave', async ({ data, assets }) => {
    validateProject(data);
    validateAssets(assets || []);
    data.savedAt = new Date().toISOString();
    await store.writeProject(store.autosaveFile, data, assets || []);
    return {
      savedAt: data.savedAt,
      assets: await fs.readdir(store.assetsDirFor(store.autosaveFile)).catch(() => []),
    };
  });
  handle('project:recovery', async () => store.recoveryInfo());
  handle('project:recover', async () => {
    const out = await openProjectFile(store.autosaveFile);
    out.path = null;
    out.recovered = true;
    return out;
  });
  handle('project:discardRecovery', async () => store.clearAutosave());

  handle('project:relink', async () => {
    const r = await dialog.showOpenDialog(getWindow(), {
      title: 'Fehlende Audiodatei neu verknüpfen',
      properties: ['openFile'],
      filters: AUDIO_FILTER,
    });
    if (r.canceled) return null;
    return describe(r.filePaths[0]);
  });

  // Self-contained export: project file plus copies of all referenced audio.
  handle('project:bundle', async ({ data, assets }) => {
    validateProject(data);
    validateAssets(assets || []);
    const r = await dialog.showSaveDialog(getWindow(), {
      title: 'Eigenständiges Projekt exportieren',
      filters: PROJECT_FILTER,
      defaultPath: sanitizeFileName((data.name || 'Projekt') + ' Bundle') + '.arvproj',
    });
    if (r.canceled || !r.filePath) return null;
    const file = r.filePath.toLowerCase().endsWith('.arvproj') ? r.filePath : r.filePath + '.arvproj';
    const dir = store.assetsDirFor(file);
    await fs.mkdir(dir, { recursive: true });
    const copy = structuredClone(data);
    const copied = new Map();
    let missing = 0;
    const embed = async (source) => {
      if (!source || source.type !== 'file') return source;
      if (!AUDIO_EXT.test(source.path) || !fsSync.existsSync(source.path)) {
        missing++;
        return source;
      }
      let name = copied.get(source.path);
      if (!name) {
        name =
          crypto.createHash('sha1').update(source.path).digest('hex').slice(0, 8) +
          '-' +
          sanitizeFileName(path.parse(source.path).name)
            .replace(/[^\w.\- ]/g, '_')
            .slice(0, 80) +
          path.extname(source.path).toLowerCase();
        await fs.copyFile(source.path, path.join(dir, name), fsSync.constants.COPYFILE_EXCL).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
        copied.set(source.path, name);
      }
      return { type: 'asset', file: name };
    };
    for (const t of copy.tracks) t.source = await embed(t.source);
    if (copy.cutter) copy.cutter.source = await embed(copy.cutter.source);
    if (copy.recorder?.take) copy.recorder.take = await embed(copy.recorder.take);
    copy.savedAt = new Date().toISOString();
    await store.writeProject(file, validateProject(copy), assets || []);
    return { path: file, copied: copied.size, missing };
  });

  // ---- misc ----
  handle('perf:metrics', async () => {
    let cpu = 0,
      memKb = 0;
    for (const m of app.getAppMetrics()) {
      cpu += m.cpu.percentCPUUsage;
      memKb += m.memory.workingSetSize;
    }
    return { cpu: cpu, cpuRaw: cpu, memoryMb: memKb / 1024, cores: os.cpus().length };
  });
  handle('window:fullscreen', async () => {
    const win = getWindow();
    win.setFullScreen(!win.isFullScreen());
    return win.isFullScreen();
  });
  handle('app:info', async () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    ffmpeg: fsSync.existsSync(ffmpegPath),
    userData: app.getPath('userData'),
    platform: process.platform,
  }));
}

module.exports = { registerIpc, parseProbe, ANALYSIS_VERSION };
