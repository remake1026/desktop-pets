const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectRelease, checkRelease, downloadInstaller } = require('../updates');

const data = Buffer.from('Local download test');
const tag = 'V.2.10.0';
const mac = 'Line-Puppy-Studio-2.10.0-macOS-arm64.dmg';
const win = 'Line-Puppy-Studio-2.10.0-Windows-x64-Setup.exe';
const original = 'line.puppy-2.9.1-mac-arm64.1.dmg';
function release(tag_name, ...names) {
  return { tag_name, assets: names.map(name => ({
    name, state: 'uploaded', size: data.length,
    digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
    browser_download_url: 'https://github.com/remake1026/desktop-pets/releases/download/' + tag_name + '/' + name
  })) };
}
const choose = list => selectRelease(list, '2.2.0', 'darwin', 'arm64');

test('matches stable versions numerically and only for the current OS and CPU', () => {
  const list = [
    release('2.2.0', original), release('v2.1.0-mac', original),
    { ...release(tag, mac), prerelease: true }, { ...release(tag, mac), draft: true },
    release('v3.0.0-rc', original), release(tag, win, mac.replace('arm64', 'x64'))
  ];
  assert.equal(choose(list), null);
  assert.equal(selectRelease(list, '2.2.0', 'win32', 'x64').name, win);
  assert.equal(selectRelease(list, '2.2.0', 'darwin', 'x64').name, mac.replace('arm64', 'x64'));
  list.push(release('2.9.0', original), release(tag, original, mac));
  assert.equal(choose(list).name, mac);
  assert.equal(choose(list.reverse()).kind, 'studio');
  list.push(release('2.11.0', original));
  assert.equal(choose(list).name, mac);
  assert.equal(choose(list.reverse()).name, mac);
});
test('labels upstream installers separately and reads the version from the tag', () => {
  const list = [release(tag, original), release('2.9.1', 'line.puppy-2.9.1-win10-11-set.up.exe')];
  assert.equal(choose(list).kind, 'original');
  assert.equal(choose(list).version, '2.10.0');
  assert.equal(selectRelease(list, '2.2.0', 'win32', 'x64').kind, 'original');
  assert.equal(selectRelease(list, '2.2.0', 'darwin', 'x64'), null);
});
test('rejects malformed metadata, foreign URLs and unavailable feeds', async () => {
  for (const bad of [{ digest: '' }, { browser_download_url: 'https://example.org/file' }]) {
    const row = release(tag, mac);
    Object.assign(row.assets[0], bad);
    assert.throws(() => choose([row]));
  }
  assert.equal(choose([release(tag, 'line.puppy-2.10.0-../../file-mac-arm64.dmg')]), null);
  await assert.rejects(checkRelease(async () => ({ ok: false, status: 403 }), '2.2.0', 'darwin', 'arm64'));
});
function fakeSession(redirect = 'https://release-assets.githubusercontent.com/fixture') {
  const session = new EventEmitter();
  session.downloadURL = url => {
    const item = new EventEmitter();
    let file;
    item.setSavePath = dest => { file = dest; };
    item.getURLChain = () => [url, redirect];
    item.getReceivedBytes = () => data.length;
    session.emit('will-download', { preventDefault() {} }, item);
    if (!file) return;
    fs.writeFileSync(file, data);
    item.emit('updated', {}, 'progressing');
    item.emit('done', {}, 'completed');
  };
  return session;
}
test('verifies a download, preserves existing files and cleans up rejected downloads', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puppy-updates-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asset = choose([release(tag, mac)]);
  const existing = path.join(dir, mac);
  fs.writeFileSync(existing, 'keep');
  const session = fakeSession();
  const saved = await downloadInstaller(session, asset, dir, () => {});
  let blocked = false;
  session.emit('will-download', { preventDefault() { blocked = true; } });
  assert.equal(blocked, true);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep');
  assert.deepEqual(fs.readFileSync(saved), data);
  await assert.rejects(downloadInstaller(session, { ...asset, digest: 'wrong' }, dir, () => {}), /verification/);
  await assert.rejects(downloadInstaller(fakeSession('https://example.org/'), asset, dir, () => {}), /location/);
  assert.equal(fs.readdirSync(dir).length, 2);
});

test('universal macOS PKG is valid for both Mac architectures only', () => {
  const name = 'Line-Puppy-Studio-2.10.0-macOS-universal.pkg';
  const list = [release(tag, name)];
  for (const arch of ['arm64', 'x64']) assert.equal(selectRelease(list,'2.2.0','darwin',arch).name, name);
  assert.equal(selectRelease(list,'2.2.0','win32','x64'), null);
});
