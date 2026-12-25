const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const requireMain = require('node:module').createRequire(require.resolve('../main'));
const { test } = require('node:test');

function fixture(items = [], packaged = false) {
  const writes = [];
  const listeners = new Map();
  const app = {
    isPackaged: packaged,
    getAppPath: () => 'C:\\Pets with spaces\\source',
    disableHardwareAcceleration() {}, setAppUserModelId() {},
    requestSingleInstanceLock: () => false, quit() {},
    getLoginItemSettings: () => ({ launchItems: items }),
    setLoginItemSettings: options => writes.push(options),
  };
  const context = vm.createContext({
    require: name => name === 'electron' ? { app, ipcMain: { on: (name, fn) => listeners.set(name, fn), handle() {} } } : requireMain(name),
    process: { env: {}, platform: 'win32', execPath: 'C:\\Pets with spaces\\line puppy.exe', argv: [] },
    __dirname: path.resolve(__dirname, '..'),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), context);
  return { writes, listeners, run: code => vm.runInContext(code, context) };
}

function typingFixture() {
  const { run, listeners } = fixture();
  const sent = [];
  const sender = run('petWindow = { isDestroyed: () => false, webContents: {} }; petWindow.webContents');
  sender.send = (channel, action) => {
    assert.equal(channel, 'pet:keyboard-effect');
    assert.equal(action.effect, 'typing');
    sent.push(action.pressed);
  };
  return {
    sent, run, down: () => run('handleInputAction("typing-down")'),
    up: () => run('handleInputAction("typing-up")'),
    ready: (source = sender) => listeners.get('pet:typing-ready')({ sender: source }),
  };
}

test('early typing survives renderer setup as one tap or hold, then releases normally', () => {
  for (const held of [true, false]) {
    const f = typingFixture();
    f.down(); f.up();
    for (let i = 0; i < 26; ++i) f.down();
    if (!held) f.up();
    f.ready({});
    assert.deepEqual(f.sent, []);
    f.ready(); f.ready();
    assert.deepEqual(f.sent, held ? [true] : [true, false]);
    if (held) f.up();
    f.down(); f.up();
    assert.deepEqual(f.sent, [true, false, true, false]);
  }
});

test('startup ignores stray releases, disabled typing and queued completion animations', () => {
  const stray = typingFixture();
  stray.up(); stray.ready();
  assert.deepEqual(stray.sent, []);
  for (const setup of ['settings.features.typing.enabled = false', 'pendingTaskComplete = true']) {
    const f = typingFixture();
    f.down(); f.up(); f.run(setup); f.ready();
    assert.deepEqual(f.sent, []);
  }
});

test('login arguments retain spaces without embedding literal double quotes', () => {
  for (const packaged of [false, true]) {
    const f = fixture([], packaged);
    const options = JSON.parse(JSON.stringify(f.run('getWindowsLoginOptions()')));
    assert.equal(options.path, 'C:\\Pets with spaces\\line puppy.exe');
    assert.deepEqual(options.args, packaged ? ['--background'] : ['C:\\Pets with spaces\\source']);
  }
});

test('legacy startup name migrates without changing the disabled choice', () => {
  const oldName = String.fromCodePoint(0x7ebf, 0x6761, 0x5c0f, 0x72d7);
  const f = fixture([{ name: oldName, scope: 'user', enabled: false, args: ['"C:\\Pets with spaces\\source"'] }]);
  f.run('repairWindowsLoginItem()');
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[0].name, 'Line Puppy Studio');
  assert.equal(f.writes[0].enabled, false);
  assert.equal(f.writes[0].openAtLogin, true);
  assert.equal(f.writes[0].args[0], 'C:\\Pets with spaces\\source');
  assert.equal(f.writes[1].name, oldName);
  assert.equal(f.writes[1].openAtLogin, false);
});

test('correct and absent startup items do not cause registry writes', () => {
  for (const items of [[], [{ name: 'Line Puppy Studio', scope: 'user', enabled: true, args: ['C:\\Pets with spaces\\source'] }]]) {
    const f = fixture(items);
    f.run('repairWindowsLoginItem()');
    assert.equal(f.writes.length, 0);
  }
});

test('unrelated and machine startup entries are not migrated', () => {
  const f = fixture([{ name: 'unrelated', scope: 'user', args: [] },
    { name: String.fromCodePoint(0x7ebf, 0x6761, 0x5c0f, 0x72d7), scope: 'machine', args: [] }]);
  f.run('repairWindowsLoginItem()');
  assert.equal(f.writes.length, 0);
});

test('Windows installed login opens in the background, including when the path contains spaces', () => {
  const item = { name: 'Line Puppy Studio', scope: 'user', enabled: true, args: ['--background'] };
  const f = fixture([item], true);
  f.run('repairWindowsLoginItem()');
  assert.equal(f.writes.length, 0);
  assert.equal(f.run('isStartupEnabled()'), true);
  assert.equal(f.run('getWindowsLoginQueryOptions().path'), '"C:\\Pets with spaces\\line puppy.exe"');
});
