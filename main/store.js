// Settings, analysis cache, project files, autosave and crash recovery.
// All paths are created inside Electron's userData directory or chosen by the
// user through native dialogs.
const path = require('node:path');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const crypto = require('node:crypto');

const DEFAULT_SETTINGS = {
  libraryDirs: [],
  traktorDir: '',
  exportDir: '',
  perfMode: 'balanced',
  audio: { sinkId: '', previewSinkId: '', latency: 'interactive', sampleRate: 0 },
  export: {
    type: 'wav',
    bits: 24,
    rate: 0,
    mp3Kbps: 320,
    dither: true,
    loudnorm: false,
    template: '{artist} - {title} - ARV {name}',
    loopTemplate: '{artist} - {title} - ARV {name} - {bpm}BPM - {bars}Bars',
    addToLibrary: true,
  },
  shortcuts: {},
  midi: { enabled: false, map: [] },
  recent: [],
  ui: {
    leftWidth: 250,
    dockHeight: 250,
    leftCollapsed: false,
    dockCollapsed: false,
    waveColor: 'rgb',
    stereo: false,
  },
};

const DIR_KEYS = new Set(['traktorDir', 'exportDir']);

function isPlain(o) {
  return o && typeof o === 'object' && !Array.isArray(o);
}

function merge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
    out[k] = isPlain(v) && isPlain(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

class Store {
  constructor(userData) {
    this.dir = userData;
    this.settingsFile = path.join(userData, 'settings.json');
    this.cacheDir = path.join(userData, 'analysis-cache');
    this.autosaveDir = path.join(userData, 'autosave');
    this.lockFile = path.join(userData, 'session.lock');
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.writeQueue = Promise.resolve();
    this.cacheQueue = Promise.resolve();
    this.crashed = false;
  }

  async init() {
    await fs.mkdir(this.cacheDir, { recursive: true });
    await fs.mkdir(this.autosaveDir, { recursive: true });
    try {
      const raw = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      if (isPlain(raw)) this.settings = merge(DEFAULT_SETTINGS, raw);
    } catch {
      /* first start or unreadable settings: defaults */
    }
    this.crashed = fsSync.existsSync(this.lockFile);
    await fs.writeFile(this.lockFile, String(Date.now()));
  }

  async cleanExit() {
    try {
      await fs.rm(this.lockFile, { force: true });
    } catch {
      /* ignore */
    }
  }

  async saveSettings() {
    const json = JSON.stringify(this.settings, null, 2);
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        const tmp = this.settingsFile + '.tmp';
        await fs.writeFile(tmp, json);
        await fs.rename(tmp, this.settingsFile);
      });
    await this.writeQueue;
  }

  // Renderer-supplied patch. Directory settings are excluded here; they can
  // only be changed through a native folder dialog (setDir).
  async patchSettings(patch) {
    if (!isPlain(patch)) throw new Error('Ungültige Einstellungen');
    const allowed = {};
    for (const key of ['perfMode', 'audio', 'export', 'shortcuts', 'midi', 'ui'])
      if (key in patch) allowed[key] = patch[key];
    if (JSON.stringify(allowed).length > 200000) throw new Error('Einstellungen zu groß');
    if ('perfMode' in allowed && !['eco', 'balanced', 'performance'].includes(allowed.perfMode))
      delete allowed.perfMode;
    // shortcuts and midi maps are replaced as a whole, not deep-merged.
    const { shortcuts, midi, ...rest } = allowed;
    this.settings = merge(this.settings, rest);
    if (isPlain(shortcuts)) this.settings.shortcuts = shortcuts;
    if (isPlain(midi))
      this.settings.midi = {
        enabled: !!midi.enabled,
        map: Array.isArray(midi.map) ? midi.map.slice(0, 500) : [],
      };
    await this.saveSettings();
    return this.settings;
  }

  async setDir(key, dir) {
    if (key === 'libraryDirs') {
      if (dir && !this.settings.libraryDirs.includes(dir)) this.settings.libraryDirs.push(dir);
    } else if (DIR_KEYS.has(key)) this.settings[key] = dir || '';
    else throw new Error('Unbekannter Ordner-Schlüssel');
    await this.saveSettings();
    return this.settings;
  }

  async removeLibraryDir(dir) {
    this.settings.libraryDirs = this.settings.libraryDirs.filter((d) => d !== dir);
    await this.saveSettings();
    return this.settings;
  }

  async addRecent(file) {
    this.settings.recent = [file, ...this.settings.recent.filter((f) => f !== file)].slice(0, 12);
    await this.saveSettings();
  }

  // ---- analysis cache: keyed by path + size + mtime, so a changed file is
  // re-analysed automatically ----
  cacheKey(info) {
    return crypto.createHash('sha1').update(`${info.path}|${info.size}|${info.mtimeMs}`).digest('hex');
  }

  async cacheGet(info, version) {
    try {
      const data = JSON.parse(
        await fs.readFile(path.join(this.cacheDir, this.cacheKey(info) + '.json'), 'utf8'),
      );
      return data && data.version === version ? data : null;
    } catch {
      return null;
    }
  }

  async cacheSet(info, analysis) {
    const json = JSON.stringify(analysis);
    if (json.length > 8_000_000) return false;
    this.cacheQueue = this.cacheQueue
      .catch(() => {})
      .then(async () => {
        const dest = path.join(this.cacheDir, this.cacheKey(info) + '.json');
        const tmp = dest + '.tmp';
        await fs.writeFile(tmp, json);
        await fs.rename(tmp, dest);
        const names = await fs.readdir(this.cacheDir);
        const entries = await Promise.all(
          names
            .filter((n) => /^[a-f0-9]{40}\.json$/.test(n))
            .map(async (name) => {
              const file = path.join(this.cacheDir, name),
                stat = await fs.stat(file);
              return { file, size: stat.size, mtime: stat.mtimeMs };
            }),
        );
        entries.sort((a, b) => b.mtime - a.mtime);
        let bytes = 0;
        for (const [i, e] of entries.entries()) {
          bytes += e.size;
          if (i >= 256 || bytes > 128 * 1024 * 1024) await fs.rm(e.file, { force: true });
        }
      });
    await this.cacheQueue;
    return true;
  }

  async cacheDelete(info) {
    await fs.rm(path.join(this.cacheDir, this.cacheKey(info) + '.json'), { force: true });
  }

  // ---- project files ----
  assetsDirFor(projectFile) {
    const p = path.parse(projectFile);
    return path.join(p.dir, p.name + ' Assets');
  }

  // assets: [{ file, bytes(Uint8Array WAV) }]; existing asset files are kept.
  async writeProject(projectFile, data, assets = []) {
    const dir = this.assetsDirFor(projectFile);
    if (assets.length) await fs.mkdir(dir, { recursive: true });
    for (const a of assets) {
      if (typeof a.file !== 'string' || !/^[\w.\- ]+\.(wav|mp3|flac|aiff?|m4a|ogg)$/i.test(a.file))
        throw new Error('Ungültiger Asset-Name');
      const dest = path.join(dir, a.file);
      await (
        a.sourcePath
          ? fs.copyFile(a.sourcePath, dest, fsSync.constants.COPYFILE_EXCL)
          : fs.writeFile(dest, a.bytes, { flag: 'wx' })
      ).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
    }
    const tmp = projectFile + '.' + crypto.randomUUID() + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(data, null, 1));
    await fs.rename(tmp, projectFile);
  }

  async readProject(projectFile) {
    const stat = await fs.stat(projectFile);
    if (stat.size > 50_000_000) throw new Error('Projektdatei zu groß');
    return JSON.parse(await fs.readFile(projectFile, 'utf8'));
  }

  get autosaveFile() {
    return path.join(this.autosaveDir, 'autosave.arvproj');
  }

  async recoveryInfo() {
    try {
      const stat = await fs.stat(this.autosaveFile);
      return { available: true, savedAt: stat.mtime.toISOString() };
    } catch {
      return { available: false, savedAt: null };
    }
  }

  async clearAutosave() {
    this.crashed = false;
    await fs.rm(this.autosaveDir, { recursive: true, force: true });
    await fs.mkdir(this.autosaveDir, { recursive: true });
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
