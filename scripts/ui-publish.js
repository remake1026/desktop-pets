const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const folder = path.join(root, '界面发布');
const privateDir = path.join(os.homedir(), '.config', 'line-puppy-studio');
const keyFile = path.join(privateDir, 'ui-ed25519.pem');
const config = path.join(root, '源码', 'ui-channel.json');
const demo = path.join(root, '.demo-data');
const preview = path.join(demo, 'ui-preview.json');

function init() {
  if (fs.existsSync(config)) throw Error('已有发布公钥，不能自动替换。');
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(config, JSON.stringify({
    repository: 'remake1026/desktop-pets', branch: 'ui-live',
    publicKey: publicKey.export({ format: 'pem', type: 'spki' })
  }, null, 2) + '\n', { flag: 'wx' });
  console.log('公钥已写入客户端。请妥善备份私钥', keyFile);
}

function pack(css, until, key, publicKey, revision = Date.now()) {
  const { validate, readPackage } = require('../源码/ui-channel');
  const payload = JSON.stringify(validate({ schema: 1, revision, until, css }));
  const signature = crypto.sign(null, Buffer.from(payload), key).toString('base64');
  const body = JSON.stringify({ payload, signature }) + '\n';
  readPackage(body, publicKey);
  return body;
}

function push(remote, branch, body, publicKey, { preserveCurrent = false } = {}) {
  if (branch !== 'ui-live') throw Error('只允许覆盖 ui-live 发布分支，已停止。');
  const { readPackage } = require('../源码/ui-channel');
  let current = body === null ? null : readPackage(body, publicKey);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'puppy-ui-'));
  // Publish just the signed bundle, never files from the application working tree.
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 90000,
    stdio: ['inherit', 'pipe', 'inherit'] });
  try {
    git('init', '--quiet', '-b', branch);
    const ref = 'refs/heads/' + branch;
    let expected = '';
    if (git('ls-remote', '--heads', remote, ref).trim()) {
      git('fetch', '--quiet', '--depth=1', remote, ref);
      expected = git('rev-parse', 'FETCH_HEAD').trim();
      if (git('ls-tree', '--name-only', 'FETCH_HEAD').trim() !== 'ui.json')
        throw Error('发布分支含其他文件，已停止以免覆盖。');
      const previousBody = git('show', 'FETCH_HEAD:ui.json');
      const previous = readPackage(previousBody, publicKey);
      if (preserveCurrent) {
        body = previousBody;
        current = previous;
      } else if (current && previous.revision >= current.revision) {
        throw Error('远端版本更新，请核对系统时间后重试。');
      }
    } else if (preserveCurrent) return false;
    // Do not attach FETCH_HEAD as a parent: every publication is a new root commit.
    if (current) fs.writeFileSync(path.join(cwd, 'ui.json'), body, { flag: 'wx' });
    if (current) git('add', '--', 'ui.json');
    git('-c', 'user.name=Line Puppy Studio', '-c', 'user.email=ui@users.noreply.github.com',
      'commit', '--quiet', '--allow-empty', '-m',
      current ? (current.css ? 'Publish ' : 'Withdraw ') + current.revision : 'Permission check');
    // Refuse to overwrite another publisher's concurrent update.
    git('push', ...(current ? [] : ['--dry-run']), `--force-with-lease=${ref}:${expected}`, remote, 'HEAD:' + ref);
    return true;
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

function run(action) {
  if (action === 'init') return init();
  if (action === 'reset') {
    fs.rmSync(preview, { force: true });
    return console.log('已结束本机预览，恢复跟随线上界面。');
  }
  if (!['preview', 'publish', 'withdraw', 'check', 'prune'].includes(action)) throw Error('请选择预览、发布、撤回或清理历史。');
  const { repository, branch, publicKey } = require(config);
  const { atomicWrite } = require('../源码/ui-channel');
  const remote = `https://github.com/${repository}.git`;
  if (action === 'prune') {
    const pruned = push(remote, branch, null, publicKey, { preserveCurrent: true });
    return console.log(pruned ? '已清理 ui-live 历史，仅保留当前签名界面。' : '尚未发布过界面，无需清理。');
  }
  if (!fs.existsSync(keyFile)) throw Error('本机缺少发布私钥，请从备份恢复 ' + keyFile);
  if (action === 'check') {
    console.log('即将检查 GitHub 推送权限，不会上传任何改动。首次登录请按 Git 提示操作。');
    console.log('如终端询问 Password，请使用有该仓库写入权限的 GitHub 访问令牌。');
    push(remote, branch, null, publicKey);
    return console.log('Git 模拟推送成功。未更改线上界面。');
  }
  let css = '', until = 0;
  if (action !== 'withdraw') {
    css = fs.readFileSync(path.join(folder, '界面.css'), 'utf8').trim();
    if (!css.replace(/\/\*[\s\S]*?\*\//g, '').trim()) throw Error('请先编辑 界面.css。恢复原版请使用撤回。');
    const endFile = path.join(folder, '结束时间.txt');
    const end = fs.existsSync(endFile) ? fs.readFileSync(endFile, 'utf8').trim() : '';
    if (end) {
      until = Date.parse(end);
      if (!Number.isFinite(until) || until <= Date.now()) throw Error('结束时间应为将来时间，留空表示手动撤回。');
    }
  }
  const body = pack(css, until, fs.readFileSync(keyFile), publicKey);
  if (action === 'preview') {
    fs.mkdirSync(demo, { recursive: true });
    atomicWrite(preview, body);
    return console.log('仅本机 Demo 生效。可在控制台检查效果，双击「结束预览」恢复。');
  }
  push(remote, branch, body, publicKey);
  fs.rmSync(preview, { force: true });
  console.log(css ? '已发布。客户端将在同步后应用。' : '已撤回。客户端将在同步后恢复默认界面。');
}

if (require.main === module) {
  try { run(process.argv[2]); }
  catch (error) { console.error('操作未完成。', error.message); process.exitCode = 1; }
}
module.exports = { pack, push };
