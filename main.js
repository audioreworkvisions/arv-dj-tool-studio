const { app, BrowserWindow, Menu, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { registerScheme, handleProtocol } = require('./main/protocol');
const { Store } = require('./main/store');
const { Library } = require('./main/library');
const { registerIpc } = require('./main/ipc');

let ffmpegPath = require('ffmpeg-static');
if (app.isPackaged || __dirname.includes('app.asar'))
  ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');

let win = null,
  store = null,
  library = null;

registerScheme();

// Shared ES modules (WAV writer, naming, project schema) are also used by the
// renderer and the tests; load them once.
async function loadCore() {
  const load = (name) => import(pathToFileURL(path.join(__dirname, 'src', 'core', name)).href);
  const [wav, util, project] = await Promise.all([load('wav.js'), load('util.js'), load('project.js')]);
  return { wav, util, project };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0f1115',
    show: false,
    title: 'ARV DJ Tool Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.ARV_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
  win.loadURL('arv://app/index.html');
  let closeAllowed = false,
    closing = false;
  win.on('close', (event) => {
    if (closeAllowed || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    // Renderer flushes pending project writes before the window can be destroyed.
    win.webContents
      .executeJavaScript("import('arv://app/src/studio.js').then(m=>m.studio.beforeClose())")
      .then((ok) => {
        if (ok && win) {
          closeAllowed = true;
          win.close();
        }
      })
      .catch(async (error) => {
        const { dialog } = require('electron');
        const result = await dialog.showMessageBox(win, {
          type: 'warning',
          message: 'Projekt konnte vor dem Schließen nicht gesichert werden.',
          detail: error.message,
          buttons: ['Zurück', 'Trotzdem schließen'],
          cancelId: 0,
        });
        if (result.response === 1 && win) {
          closeAllowed = true;
          win.close();
        }
      })
      .finally(() => {
        closing = false;
      });
  });
  win.on('closed', () => {
    win = null;
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    // Only the permissions the app needs: MIDI controllers and choosing the
    // audio output device. Everything else (camera, microphone, ...) is denied.
    const allowed = new Set(['midi', 'speaker-selection']);
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => allowed.has(permission));

    store = new Store(app.getPath('userData'));
    await store.init();
    library = new Library(path.join(app.getPath('userData'), 'library.sqlite'));
    const core = await loadCore();
    handleProtocol(__dirname);
    registerIpc({ getWindow: () => win, store, library, ffmpegPath, core });
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    library?.close();
    try {
      require('node:fs').rmSync(store.lockFile, { force: true });
    } catch {
      /* ignore */
    }
  });
}
