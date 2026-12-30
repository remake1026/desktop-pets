const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const { pack, push } = require('../../scripts/ui-publish');
const { readPackage, createChannel, limit, endpoint, download } = require('../ui-channel');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const revision = Date.now() - 500;
const style = '.sidebar { color: red }';
const sign = (css, seq = 0, until = 0) => pack(css, until, privateKey, publicKey, revision + seq);
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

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
    assert.equal(git('rev-list','--count','ui-live'), '1');
    assert.equal(readPackage(git('show','ui-live:ui.json'), publicKey).css, css);
    assert.equal(git('symbolic-ref','HEAD'), 'refs/heads/main');
  }
  assert.throws(() => push(remote, 'ui-live', sign(style), publicKey));
  assert.throws(() => push(remote, 'main', sign(style), publicKey));

  // Simulate a legacy branch with multiple commits, then prune without changing its signed package.
  const latest = git('show','ui-live:ui.json');
  const legacy = git('-c','user.name=Test','-c','user.email=test@example.com','commit-tree','ui-live^{tree}','-p','ui-live','-m','Legacy history');
  git('update-ref','refs/heads/ui-live',legacy);
  assert.equal(git('rev-list','--count','ui-live'), '2');
  push(remote, 'ui-live', null, publicKey, { preserveCurrent: true });
  assert.equal(git('rev-list','--count','ui-live'), '1');
  assert.equal(git('show','ui-live:ui.json'), latest);
  assert.equal(git('symbolic-ref','HEAD'), 'refs/heads/main');
});
