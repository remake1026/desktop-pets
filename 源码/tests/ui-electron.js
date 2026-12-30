const assert = require('node:assert/strict');
const http = require('node:http');
const { generateKeyPairSync } = require('node:crypto');
const { net, app } = require('electron');
const { pack } = require('../../scripts/ui-publish');
const { createChannel } = require('../ui-channel');

module.exports = async function ({ api, evaluate, until }) {
  const css = '.sidebar { background: #e1ece3; } .workspace > .toolbar::before, .workspace > .toolbar::after { content: ""; -webkit-app-region: drag; }';
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const revision = Date.now();
  let body = pack(css, 0, privateKey, publicKey, revision);
  const server = http.createServer((_req, res) => res.end(body));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ui = createChannel({
    publicKey, directory: app.getPath('userData'), notify: api.deliverUI,
    fetch: (_url, opts) => net.fetch('http://127.0.0.1:' + server.address().port, opts)
  });
  try {
    const color = () => evaluate('getComputedStyle(document.querySelector(".sidebar")).backgroundColor');
    const original = await color();
    const defaultRegion = await evaluate('getComputedStyle(document.body).webkitAppRegion');
    await evaluate('$("#enable-scroll").click(); window.beforeUpdate = $("#enable-scroll"); void 0');
    const draft = await evaluate('JSON.stringify(draft)');
    await ui.refresh();
    await until(async () => await color() === 'rgb(225, 236, 227)', 'live CSS applied');
    assert.equal(await evaluate('document.querySelector("#published-ui").textContent'), css);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".toolbar"), "::after").webkitAppRegion'), defaultRegion);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".toolbar"), "::before").pointerEvents'), 'none');
    body = pack('', 0, privateKey, publicKey, revision + 1);
    await ui.refresh();
    await until(async () => await color() === original, 'live CSS withdrawn');
    assert.equal(await evaluate('window.beforeUpdate === $("#enable-scroll")'), true);
    assert.equal(await evaluate('JSON.stringify(draft)'), draft);
    await evaluate('$("#enable-scroll").click(); void 0');
    console.log('PASS: signed UI applied over HTTP, withdrawn without reload or draft loss');
  } finally { ui.stop(); server.close(); }
};
