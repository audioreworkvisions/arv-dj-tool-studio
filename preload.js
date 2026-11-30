// Restricted bridge between the sandboxed renderer and the main process.
// Only explicit, named operations are exposed; no generic IPC or Node access.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('arv', {
  files: {
    open: (opts) => invoke('file:open', { multi: !!opts?.multi }),
    decode: (token) => invoke('file:decode', token),
    fromDrop: (file) => invoke('file:register', webUtils.getPathForFile(file)),
  },
  stretch: (id, item, ratio, pitch, loop) => invoke('audio:stretch', id, item, ratio, pitch, loop),
  cancelStretch: (id) => invoke('audio:cancel', id),
  cache: {
    get: (token) => invoke('cache:get', token),
    set: (token, analysis) => invoke('cache:set', token, analysis),
    clear: (token) => invoke('cache:clear', token),
  },
  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch),
    chooseDir: (key) => invoke('settings:chooseDir', key),
    clearDir: (key) => invoke('settings:clearDir', key),
    removeLibraryDir: (dir) => invoke('settings:removeLibraryDir', dir),
  },
  exporter: {
    run: (job) => invoke('export:run', job),
    cancel: () => invoke('export:cancel'),
    onProgress: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('export:progress', fn);
      return () => ipcRenderer.removeListener('export:progress', fn);
    },
  },
  library: {
    categories: () => invoke('library:categories'),
    list: (query) => invoke('library:list', query),
    update: (id, patch) => invoke('library:update', id, patch),
    remove: (id) => invoke('library:remove', id),
    open: (id) => invoke('library:open', id),
    addFiles: (category) => invoke('library:addFiles', category),
    scan: (dir, category) => invoke('library:scan', dir, category),
    relocate: (oldDir) => invoke('library:relocate', oldDir),
  },
  project: {
    confirmClose: () => invoke('project:confirmClose'),
    confirmReplace: () => invoke('project:confirmReplace'),
    save: (req) => invoke('project:save', req),
    open: (recentPath) => invoke('project:open', recentPath),
    assetList: (path) => invoke('project:assetList', path),
    autosave: (req) => invoke('project:autosave', req),
    recovery: () => invoke('project:recovery'),
    recover: () => invoke('project:recover'),
    discardRecovery: () => invoke('project:discardRecovery'),
    relink: () => invoke('project:relink'),
    bundle: (req) => invoke('project:bundle', req),
  },
  perf: () => invoke('perf:metrics'),
  toggleFullscreen: () => invoke('window:fullscreen'),
  info: () => invoke('app:info'),
});
