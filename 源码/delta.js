// Electron treats app.asar as a virtual directory. The updater needs its raw bytes.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { spawn, execFileSync } = require('node:child_process');
const { publicKey } = require('./update-key.json');

const maxBytes = 48 * 1024 * 1024;
const blockSize = 65536;
const helpers = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'];
const macFiles = [
  'Contents/Resources/app.asar', 'Contents/Resources/icon.icns',
  'Contents/Resources/native/MacInputListener', 'Contents/Resources/native/MacMusicListener',
  'Contents/Info.plist', 'Contents/_CodeSignature/CodeResources', 'Contents/MacOS/Line Puppy Studio',
  ...helpers.flatMap(suffix => {
    const name = 'Line Puppy Studio Helper' + suffix;
    const root = 'Contents/Frameworks/' + name + '.app/Contents/';
    return [root + 'Info.plist', root + '_CodeSignature/CodeResources', root + 'MacOS/' + name];
  })
];
const windowsFiles = ['resources/app.asar', 'resources/native/ScrollListener.exe',
  'resources/native/MusicListener.exe', 'Line Puppy Studio.exe'];
const layouts = {
  darwin: { files: macFiles, platform: 'macOS-universal', executable: 'Contents/MacOS/Line Puppy Studio' },
  win32: { files: windowsFiles, platform: 'Windows-x64', executable: 'Line Puppy Studio.exe' }
};
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function packageName({ platform, from, to }) {
  return 'Line-Puppy-Studio-' + to + '-' + layouts[platform].platform + '-from-' + from + '.delta';
}
function invalid() { throw Error('差异包不匹配或校验失败。'); }
function unpack(bytes, expected, key = publicKey) {
  if (bytes.length > maxBytes || bytes.length < 65 ||
      !crypto.verify(null, bytes.subarray(64), key, bytes.subarray(0, 64))) invalid();
  const data = JSON.parse(gunzipSync(bytes.subarray(64), { maxOutputLength: maxBytes }));
  const { platform, from, to, files } = data;
  if (data.schema !== 1 || platform !== expected.platform || from !== expected.from || to !== expected.to ||
      !layouts[platform] || !Array.isArray(files) || !files.some(file => file.name === layouts[platform].files[0])) invalid();
  const used = new Set();
  for (const file of files) {
    if (!layouts[platform].files.includes(file.name) || used.has(file.name) ||
        ![file.before, file.after].every(digest => /^[a-f0-9]{64}$/.test(digest)) ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 512 * 1024 * 1024 ||
        !Array.isArray(file.blocks) || !file.blocks.length) invalid();
    used.add(file.name);
    let last = -1;
    for (const [index, encoded] of file.blocks) {
      if (!Number.isSafeInteger(index) || index <= last || index * blockSize >= file.size ||
          typeof encoded !== 'string' || Buffer.from(encoded, 'base64').length !==
          Math.min(blockSize, file.size - index * blockSize)) invalid();
      last = index;
    }
  }
  return data;
}

function installedFile(root, name) {
  const file = path.join(fs.realpathSync(root), name);
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) invalid();
  return file;
}

// Rebuild each changed file from its original bytes. Never edit an installed file in place.
function prepare(root, directory, data) {
  for (const [i, file] of data.files.entries()) {
    const original = installedFile(root, file.name);
    const before = fs.readFileSync(original);
    if (hash(before) !== file.before) invalid();
    const result = Buffer.alloc(file.size);
    before.copy(result);
    for (const [index, encoded] of file.blocks) result.write(encoded, index * blockSize, 'base64');
    if (hash(result) !== file.after) invalid();
    fs.writeFileSync(path.join(directory, String(i)), result, { flag: 'wx', mode: fs.statSync(original).mode & 0o777 });
    fs.accessSync(path.dirname(original), fs.constants.W_OK);
  }
}

function install(root, directory, data, verify = verifyMac) {
  const changed = [];
  const parent = data.platform === 'darwin' ? path.dirname(root) : root;
  const backups = fs.mkdtempSync(path.join(parent, '.puppy-backup-'));
  try {
    for (const [i, file] of data.files.entries()) {
      const original = installedFile(root, file.name);
      const staged = path.join(directory, String(i));
      if (hash(fs.readFileSync(original)) !== file.before || hash(fs.readFileSync(staged)) !== file.after) invalid();
      const backup = path.join(backups, String(i));
      const next = original + '.puppy-new-' + crypto.randomUUID();
      fs.copyFileSync(staged, next, fs.constants.COPYFILE_EXCL);
      try {
        fs.renameSync(original, backup);
        changed.push({ original, backup });
        fs.renameSync(next, original);
      } finally {
        fs.rmSync(next, { force: true });
      }
    }
    if (data.platform === 'darwin') verify(root);
  } catch (error) {
    for (const { original, backup } of changed.reverse()) fs.renameSync(backup, original);
    fs.rmdirSync(backups);
    throw error;
  }
  for (const { backup } of changed) {
    try { fs.unlinkSync(backup); } catch { /* A leftover backup cannot invalidate the new version. */ }
  }
  try { fs.rmdirSync(backups); } catch { /* Keep any backup that could not be removed. */ }
}

function verifyMac(root) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', root], { timeout: 30000 });
}

async function runHelper() {
  process.noAsar = true;
  const [parent, root, from, to] = process.argv.slice(2);
  const directory = __dirname;
  const executable = path.join(root, layouts[process.platform].executable);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try { process.kill(Number(parent), 0); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (Date.now() >= deadline) return;
  let args = ['--puppy-updated'];
  try {
    const data = unpack(fs.readFileSync(path.join(directory, 'update.delta')), { platform: process.platform, from, to });
    install(root, directory, data);
  } catch {
    args = ['--puppy-full-update=' + to];
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, args, { env, cwd: root, detached: true, stdio: 'ignore' });
  child.unref();
  if (process.platform === 'darwin') fs.rmSync(directory, { recursive: true, force: true });
}

if (require.main === module) runHelper().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { layouts, packageName, maxBytes, blockSize, hash, unpack, prepare, install, verifyMac };
