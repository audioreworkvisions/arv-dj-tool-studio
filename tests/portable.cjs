// Smoke-test the actual self-extracting executable with a disposable profile.
const fs = require('node:fs/promises'),
  os = require('node:os'),
  path = require('node:path'),
  { spawn } = require('node:child_process'),
  assert = require('node:assert/strict');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
  const pkg = require('../package.json'),
    file = path.resolve(__dirname, '../dist/performance/ARV DJ Tool Studio ' + pkg.version + '.exe');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arv-portable-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(
    file,
    [
      '--user-data-dir=' + dir,
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--mute-audio',
    ],
    { env, windowsHide: true, stdio: 'ignore' },
  );
  let socket;
  try {
    const end = Date.now() + 90000;
    let page;
    while (Date.now() < end && !page) {
      if (child.exitCode !== null) throw Error('Portable exited early: ' + child.exitCode);
      try {
        const [port] = (await fs.readFile(path.join(dir, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
        const targets = await (await fetch('http://127.0.0.1:' + Number(port) + '/json/list')).json();
        page = targets.find((t) => t.url === 'arv://app/index.html');
      } catch {
        /* Chromium may still be extracting or starting. */
      }
      if (!page) await delay(250);
    }
    assert.ok(page, 'Portable window unavailable');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const evaluate = new Promise((resolve, reject) => {
      socket.onmessage = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.id !== 1) return;
        if (msg.error || msg.result.exceptionDetails) reject(Error(JSON.stringify(msg)));
        else resolve(msg.result.result.value);
      };
    });
    socket.send(
      JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression:
            "(async()=>{const m=await import('arv://app/src/studio.js');await m.initialized;const info=await window.arv.info();return {version:info.version,ffmpeg:info.ffmpeg,tracks:m.studio.project.tracks.length,title:document.title}})()",
          awaitPromise: true,
          returnByValue: true,
        },
      }),
    );
    const result = await Promise.race([
      evaluate,
      delay(12000).then(() => {
        throw Error('Portable renderer timeout');
      }),
    ]);
    assert.equal(result.version, pkg.version);
    assert.equal(result.tracks, 8);
    assert.equal(result.ffmpeg, true);
    console.log(JSON.stringify(result));
  } finally {
    if (socket?.readyState === 1) {
      socket.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
      socket.close();
    }
    const limit = Date.now() + 8000;
    while (child.exitCode === null && Date.now() < limit) await delay(150);
    if (child.exitCode === null) child.kill();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
