const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { shell, app } = require('electron');
const updates = require('../updates');

module.exports = async function testUpdates({ api, until, evaluate, capture }) {
  const click = id => evaluate('document.getElementById("' + id + '").click(); void 0;');
  const data = Buffer.from('This is only a local test.\n'.repeat(4096));
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length,
      'Content-Disposition': 'attachment; filename="fixture.txt"' });
    res.end(data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const realCheck = updates.checkRelease, realShow = shell.showItemInFolder;
  const downloads = app.getPath('downloads');
  const temp = fs.mkdtempSync(path.join(app.getPath('userData'), 'downloads-'));
  let revealed;
  try {
    app.setPath('downloads', temp);
    shell.showItemInFolder = file => { revealed = file; };
    updates.checkRelease = async () => null;
    await click('check-update');
    await until(() => evaluate('$("#toast").textContent.includes("暂无适用于本机")'), 'no updates');
    updates.checkRelease = async () => { throw new Error('offline'); };
    await click('check-update');
    await until(() => evaluate('$("#toast").textContent.includes("暂时无法检查")'), 'offline');
    const item = { version: '2.3.0', kind: 'original', name: 'original.txt', size: data.length,
      digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
      notes: '修复了已知问题。', url: 'http://127.0.0.1:' + server.address().port + '/fixture.txt' };
    updates.checkRelease = async () => item;
    await evaluate('$("#toast").hidden = true; $("#restore").click(); void 0;');
    await api.checkUpdates(true);
    assert.equal(await evaluate('$("#update-dialog").open'), false);
    await click('cancel-reset');
    await until(() => evaluate('$("#update-dialog").open'), 'queued update prompt');
    assert.equal(await evaluate('$("#download-update").textContent'), '下载原版');
    await capture('update-original.png');
    await click('update-later');
    await api.checkUpdates(true);
    await until(() => evaluate('petConsole.load().then(v => !v.runtime.update)'), 'notice dismissed');
    assert.equal(await evaluate('$("#update-dialog").open'), false);
    updates.checkRelease = async () => ({ ...item, name: 'studio.txt', kind: 'studio' });
    await click('check-update');
    await until(() => evaluate('$("#update-dialog").open'), 'manual update prompt');
    assert.equal(await evaluate('$("#download-update").textContent'), '立即更新');
    assert.ok(await evaluate('petConsole.downloadUpdate("other").then(v => v.error)'));
    await click('download-update');
    await until(() => evaluate('!$("#check-update").disabled'), 'download complete');
    assert.equal(await evaluate('$("#update-progress").value'), 100);
    assert.equal(await evaluate('$("#update-dialog").open'), false);
    assert.equal(revealed, path.join(temp, 'studio.txt'));
    assert.deepEqual(fs.readFileSync(revealed), data);
    console.log('PASS: manual/automatic update checks, staged notice, dismiss, offline, local download and verification');
  } finally {
    updates.checkRelease = realCheck;
    shell.showItemInFolder = realShow;
    app.setPath('downloads', downloads);
    server.close();
  }
};
