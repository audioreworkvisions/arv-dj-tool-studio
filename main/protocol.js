// Custom app protocol. The renderer is served from arv://app/ (a secure,
// standard origin) so ES modules, workers and AudioWorklets load under a
// strict CSP. Audio files are only reachable through opaque tokens that the
// main process hands out after validating a path.
const { protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const SCHEME = 'arv';
const AUDIO_EXT = /\.(mp3|wav|flac|aiff?|m4a|ogg)$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const media = new Map();
const byPath = new Map();
const fingerprints = new Map();

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

async function registerMedia(filePath) {
  if (typeof filePath !== 'string' || filePath.length > 2000 || !AUDIO_EXT.test(filePath))
    throw new Error('Nicht unterstütztes Audioformat');
  const resolved = path.resolve(filePath);
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new Error('Keine Datei');
  let token = byPath.get(resolved);
  const signature = stat.size + '|' + stat.mtimeMs;
  if (token && fingerprints.get(token) !== signature) {
    media.delete(token);
    fingerprints.delete(token);
    token = null;
  }
  if (!token) {
    if (media.size >= 4096) {
      const oldest = media.keys().next().value;
      byPath.delete(media.get(oldest));
      media.delete(oldest);
      fingerprints.delete(oldest);
    }
    token = crypto.randomBytes(16).toString('hex');
    fingerprints.set(token, signature);
    media.set(token, resolved);
    byPath.set(resolved, token);
  }
  return {
    token,
    path: resolved,
    name: path.basename(resolved),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    url: `${SCHEME}://app/media/${token}`,
  };
}

function mediaPath(token) {
  return typeof token === 'string' ? media.get(token) || null : null;
}

// extraRoots: additional static directories (used by the test harness).
function handleProtocol(appRoot, extraRoots = {}) {
  const roots = {
    src: path.join(appRoot, 'src'),
    ...extraRoots,
  };
  const topLevel = new Set(['index.html', 'style.css', 'renderer.js']);
  protocol.handle(SCHEME, async (req) => {
    try {
      const url = new URL(req.url);
      if (url.hostname !== 'app') return new Response(null, { status: 404 });
      const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
      if (parts[0] === 'media') {
        const file = media.get(parts[1]);
        if (!file) return new Response(null, { status: 404 });
        return net.fetch(pathToFileURL(file).href, { headers: req.headers });
      }
      let file;
      if (!parts.length) file = path.join(appRoot, 'index.html');
      else if (parts.length === 1 && topLevel.has(parts[0])) file = path.join(appRoot, parts[0]);
      else if (roots[parts[0]]) {
        const root = roots[parts[0]];
        file = path.resolve(root, ...parts.slice(1));
        if (!file.startsWith(root + path.sep)) return new Response(null, { status: 403 });
      } else return new Response(null, { status: 404 });
      const type = MIME[path.extname(file).toLowerCase()];
      if (!type) return new Response(null, { status: 403 });
      const body = await fs.readFile(file);
      return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-cache' } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

module.exports = {
  SCHEME,
  AUDIO_EXT,
  fingerprints,
  registerScheme,
  handleProtocol,
  registerMedia,
  mediaPath,
};
