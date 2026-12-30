const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { gzipSync } = require('node:zlib');
const delta = require('../delta');
const { selectRelease } = require('../updates');

const expected = { platform: 'darwin', from: '2.3.0', to: '2.3.1' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
function sign(files) {
  const payload = gzipSync(JSON.stringify({ ...expected, schema: 1, files }));
  return Buffer.concat([crypto.sign(null, payload, privateKey), payload]);
}
function change(name, before, after) {
  const blocks = [];
  for (let offset = 0; offset < after.length; offset += delta.blockSize) {
    const next = after.subarray(offset, offset + delta.blockSize);
    if (!next.equals(before.subarray(offset, offset + delta.blockSize))) {
      blocks.push([offset / delta.blockSize, next.toString('base64')]);
    }
  }
  return { name, before: delta.hash(before), after: delta.hash(after), size: after.length,
    blocks };
}
test('only a smaller exact-version delta paired with the correct full installer is offered', () => {
  const asset = (name, size) => ({ name, size, state: 'uploaded', digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: 'https://github.com/remake1026/desktop-pets/releases/download/v2.3.1/' + name });
  const patch = asset(delta.packageName(expected), 30);
  const full = asset('Line-Puppy-Studio-2.3.1-macOS-universal.pkg', 100);
  const list = [{ tag_name: 'v2.3.1', assets: [patch, full] }];
  const choose = version => selectRelease(list, version, 'darwin', 'arm64');
  assert.equal(choose('2.3.0').delta.name, patch.name);
  assert.equal(choose('2.2.0').delta, undefined);
  patch.size = 100;
  assert.equal(choose('2.3.0').delta, undefined);
  patch.size = 30;
  patch.digest = '';
  assert.equal(choose('2.3.0').name, full.name);
  assert.equal(choose('2.3.0').delta, undefined);
  list[0].assets = [patch];
  assert.equal(choose('2.3.0'), null);
});
test('signature, version and file constraints reject invalid packages before installation', () => {
  const file = change(delta.layouts.darwin.files[0], Buffer.from('old'), Buffer.from('new'));
  const signed = sign([file]);
  assert.throws(() => delta.unpack(signed, { ...expected, from: '2.2.0' }, publicKey));
  assert.throws(() => delta.unpack(sign([file, { ...file, name: '../settings.json' }]), expected, publicKey));
  assert.throws(() => delta.unpack(sign([file, file]), expected, publicKey));
  signed[70] ^= 1;
  assert.throws(() => delta.unpack(signed, expected, publicKey));
});
test('reconstructs only changed blocks, rolls back both files on failure, preserves unrelated files', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'puppy-delta-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const root = path.join(folder, 'app');
  const stage = path.join(folder, 'stage');
  fs.mkdirSync(stage);
  const original = Buffer.alloc(150000, 1);
  const updated = Buffer.concat([original, Buffer.from('new')]);
  const names = delta.layouts.darwin.files.slice(0, 2);
  const paths = names.map(name => path.join(root, name));
  fs.mkdirSync(path.dirname(paths[0]), { recursive: true });
  for (const file of paths) fs.writeFileSync(file, original);
  const untouched = path.join(root, 'other');
  fs.writeFileSync(untouched, 'keep');
  const inode = fs.statSync(untouched).ino;
  const data = delta.unpack(sign(names.map(name => change(name, original, updated))), expected, publicKey);
  assert.equal(data.files[0].blocks.length, 1);
  delta.prepare(root, stage, data);
  assert.throws(() => delta.install(root, stage, data, () => { throw Error('invalid signature'); }));
  for (const file of paths) assert.deepEqual(fs.readFileSync(file), original);
  delta.install(root, stage, data, () => {});
  for (const file of paths) assert.deepEqual(fs.readFileSync(file), updated);
  assert.equal(fs.statSync(untouched).ino, inode);
  assert.throws(() => delta.prepare(root, stage, data));
});
