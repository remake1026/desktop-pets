const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync, sign: signBytes } = require('node:crypto');
const { pack, push } = require('../../scripts/ui-publish');
const { createNotices, read: readNotice } = require('../notices');
const { readPackage, createChannel, limit, endpoint, download } = require('../ui-channel');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const revision = Date.now() - 500;
const style = '.sidebar { color: red }';
const sign = (css, seq = 0, until = 0) => pack(css, until, privateKey, publicKey, revision + seq);
function signNotice(draft, seq = 0) {
  const issued = revision + seq;
  const scheduled = Object.hasOwn(draft, 'startsAt');
  const payload = JSON.stringify({
    ...draft, schema: scheduled ? 'notice-v2' : 'notice-v1', revision: issued,
    until: (scheduled ? draft.startsAt : issued) + 48 * 3600000
  });
  return JSON.stringify({ payload, signature: signBytes(null, Buffer.from(payload), privateKey).toString('base64') });
}
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('greeting acknowledgement survives restart, while updates can notify every launch', async t => {
  const directory = temp(t);
  const received = [];
  const greeting = { type: 'greeting', title: '新年快乐', text: '祝你天天开心' };
  let body = signNotice(greeting, 0);
  const start = () => {
    const channel = createNotices({ directory, key: publicKey, fetch: async () => new Response(body),
      notify: item => { if (item) received.push(item.type); } });
    channel.start();
    return channel;
  };
  let channel = start();
  await channel.refresh();
  await channel.refresh();
  assert.deepEqual(received, ['greeting']);
  channel.dismiss(revision);
  channel.stop();
  channel = start();
  await channel.refresh();
  assert.equal(channel.active(), null);
  body = signNotice(greeting, 1);
  await channel.refresh();
  assert.equal(channel.active().revision, revision + 1);
  channel.dismiss(revision);
  assert.equal(channel.active().revision, revision + 1);
  body = signNotice({ type: 'update', version: '2.3.0', text: '' }, 2);
  await channel.refresh();
  channel.dismiss(revision + 2);
  channel.stop();
  channel = start();
  await channel.refresh();
  assert.deepEqual(received, ['greeting', 'greeting', 'update', 'update']);
  body = signNotice({ type: 'withdraw' }, 3);
  await channel.refresh();
  assert.equal(channel.active(), null);
  channel.stop();
});

test('scheduled greeting starts from cached data while offline, then expires or stays acknowledged', async t => {
  const directory = temp(t);
  const received = [];
  const startsAt = revision + 60000;
  const draft = { type: 'greeting', title: '新年快乐', text: '祝你天天开心', startsAt };
  const body = signNotice(draft);
  const makeChannel = fetch => createNotices({ directory, key: publicKey, fetch,
    notify: item => received.push(item?.type || null) });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: revision });
  let channel = makeChannel(async () => new Response(body));
  await channel.refresh();
  assert.equal(channel.active(), null);
  assert.deepEqual(received, [null]);
  channel.stop();

  channel = makeChannel(async () => { throw Error('offline'); });
  channel.start();
  t.after(() => channel.stop());
  await channel.refresh();
  t.mock.timers.tick(59999);
  assert.equal(channel.active(), null);
  t.mock.timers.tick(1);
  assert.equal(channel.active()?.title, draft.title);
  assert.deepEqual(received, [null, null, 'greeting']);
  await channel.refresh();
  assert.deepEqual(received, [null, null, 'greeting']);
  channel.dismiss(revision);
  assert.equal(makeChannel(async () => new Response(body)).active(), null);
  fs.unlinkSync(path.join(directory, 'notice-seen.txt'));
  t.mock.timers.tick(48 * 3600000);
  assert.equal(makeChannel(async () => new Response(body)).active(), null);
  assert.throws(() => readNotice(signNotice({ ...draft, startsAt: revision - 1 }), publicKey));
  assert.throws(() => readNotice(signNotice({ ...draft, type: 'update', version: '2.3.0' }), publicKey));
});

test('rejects tampering, external assets, malformed rules and invalid keys', () => {
  assert.equal(readPackage(sign(style), publicKey).css, style);
  assert.throws(() => readPackage(sign(style).replace('red','tan'), publicKey));
  assert.throws(() => readPackage(sign(style)));
  for (const css of ['@import "evil.css";', 'x{background:url(https://example.org)}', 'a{', '<script>bad()</script>', 'a{}' + ' '.repeat(limit)])
    assert.throws(() => sign(css));
});

test('bounded HTTPS fetch with no cookies, no redirects and no cache', async () => {
  assert.match(endpoint, /^https:\/\/raw\.githubusercontent\.com\/remake1026\/desktop-pets\/ui-live\/ui\.json$/);
  const result = await download(async (url, init) => {
    assert.equal(url, endpoint);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    return new Response('hello');
  });
  assert.equal(result, 'hello');
  await assert.rejects(() => download(async () => new Response('X'.repeat(limit+1))));
  await assert.rejects(() => download(async () => new Response('', { status: 404 })));
});

test('only verified, newer versions apply, cached on restart, withdrawal prevents replay', async t => {
  const directory = temp(t);
  let body = sign(style);
  const changes = [];
  const options = { publicKey, directory, fetch: async () => new Response(body), notify: css => changes.push(css) };
  let ui = createChannel(options);
  await ui.refresh();
  assert.equal(ui.render(), style);
  ui.stop();
  ui = createChannel(options);
  assert.equal(ui.render(), style);
  body = 'offline';
  await ui.refresh();
  assert.equal(ui.render(), style);
  body = sign('', 2);
  await ui.refresh();
  assert.equal(ui.render(), '');
  body = sign(style, 1);
  await ui.refresh();
  assert.deepEqual(changes, [style, style, '']);
  assert.equal(createChannel(options).render(), '');
  fs.writeFileSync(path.join(directory, 'ui-cache.json'), 'corrupt');
  assert.equal(createChannel(options).render(), '');
});

test('expiry works offline and preview only affects local Demo', async t => {
  const directory = temp(t);
  const changes = [];
  const opts = { directory, publicKey, notify: css => changes.push(css), fetch: async () => new Response(sign(style, 0, Date.now()+90)) };
  const ui = createChannel(opts);
  await ui.refresh();
  assert.equal(ui.render(), style);
  await new Promise(resolve => setTimeout(resolve, 170));
  assert.deepEqual(changes,[style,'']);
  fs.writeFileSync(path.join(directory, 'ui-preview.json'), sign(style));
  assert.equal(ui.render(), '');
  assert.equal(createChannel({ ...opts, demo: true }).render(), style);
});

test('git publisher pushes only ui.json, then withdraws without changing default branch', t => {
  const remote = temp(t);
  const git = (...args) => execFileSync('git', args, { cwd: remote, encoding: 'utf8' }).trim();
  git('init','--bare','-b','main','--quiet');
  push(remote, 'ui-live', null, publicKey);
  assert.equal(git('branch','--list'), '');
  for (const [seq, css] of [style, '.sidebar{color:blue}', ''].entries()) {
    push(remote, 'ui-live', sign(css, seq), publicKey);
    assert.equal(git('ls-tree','--name-only','ui-live'), 'ui.json');
    assert.equal(readPackage(git('show','ui-live:ui.json'), publicKey).css, css);
    assert.equal(git('symbolic-ref','HEAD'), 'refs/heads/main');
  }
  assert.throws(() => push(remote, 'ui-live', sign(style), publicKey));
});
