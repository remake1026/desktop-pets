const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const S = require('../settings');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const binary = process.argv[2];
if (!binary) throw new Error('Pass the packaged application executable path.');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puppy-packaged-'));
const config = S.defaults(); config.features.startup.enabled = false; config.features.click.enabled = false; config.general.scale = 1.1;
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(config));
const env = { ...process.env, LINE_PUPPY_TEST: '1', LINE_PUPPY_USER_DATA: dir }; delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(binary, ['--remote-debugging-port=0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const closed = new Promise(resolve => child.once('exit', resolve));
let output = ''; child.stderr.on('data', chunk => output += chunk);
async function connect(url) {
  const socket = new WebSocket(url); await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0; const pending = new Map();
  socket.onmessage = event => { const message = JSON.parse(event.data); if (message.id) { const item = pending.get(message.id); pending.delete(message.id); if (message.error) item.reject(message.error); else item.resolve(message.result); } };
  return { socket, send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++next; pending.set(id, {resolve, reject}); socket.send(JSON.stringify({id, method, params})); }); } };
}
(async () => {
  let connections = [];
  try {
    let port;
    for (let i = 0; i < 100; i++) { const match = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (match) { port = match[1]; break; } if (child.exitCode !== null) throw new Error(output); await wait(100); }
    assert.ok(port, 'packaged app exposes debugging endpoint for verification');
    let targets;
    for (let i = 0; i < 100; i++) { targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json()); if (targets.some(t=>t.url.endsWith('/console.html')) && targets.some(t=>t.url.endsWith('/index.html'))) break; await wait(100); }
    for (const suffix of ['/console.html', '/index.html']) {
      const target = targets.find(t => t.url.endsWith(suffix)); assert.ok(target, suffix);
      const connection = await connect(target.webSocketDebuggerUrl); connections.push(connection);
      const expression = suffix === '/console.html' ? 'Boolean(window.petConsole && document.querySelector("#enable-click") && !document.querySelector("#enable-click").checked && !document.querySelector("#startup-toggle"))' : 'Boolean(petConfig.features.click.enabled === false && Math.abs(scale - 1.1) < .001 && pet.complete && pet.naturalWidth > 0)';
      let good = false;
      for (let i = 0; i < 100; i++) { const result = await connection.send('Runtime.evaluate', {expression, returnByValue: true}); if (result.result?.value) { good = true; break; } await wait(50); }
      assert.ok(good, `packaged ${suffix} loaded saved configuration and assets`);
      if (suffix === '/console.html') {
        const result = await connection.send('Runtime.evaluate', {expression: 'petConsole.load().then(x => x.runtime.packaged)', awaitPromise: true, returnByValue: true});
        assert.equal(result.result.value, true);
      }
    }
    console.log('PASS: packaged macOS app launches, loads both windows, reads persisted settings, decodes GIFs, and reports packaged mode');
  } finally {
    connections.forEach(c => c.socket.close()); child.kill('SIGTERM'); await closed; fs.rmSync(dir, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
