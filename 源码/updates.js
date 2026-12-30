const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const delta = require('./delta');

const repository = 'remake1026/desktop-pets';
const releasesURL = `https://api.github.com/repos/${repository}/releases?per_page=30`;

function versionOf(tag) {
  // Upstream uses 2.1.1, V.2.1.2 and v1.2.2-mac, among others.
  return /^(?:v\.?)?([0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8})(?:-(?:mac|macos|win|windows))?$/i.exec(tag)?.[1];
}

function compare(a, b) {
  const right = b.split('.');
  return a.split('.').reduce((result, part, i) => result || Number(part) - Number(right[i]), 0);
}

function installerKind(name, platform, arch, version) {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  // Only Studio builds are upgrades for this app.
  if (platform === "darwin" && ["x64", "arm64"].includes(arch) && name === `Line-Puppy-Studio-${version}-macOS-universal.pkg`) return "studio";
  const suffix = platform === 'darwin' ? `macOS-${arch}.dmg` : `Windows-${arch}-Setup.exe`;
  if (name === `Line-Puppy-Studio-${version}-${suffix}`) return 'studio';
  if (!/^[a-z0-9.-]+$/i.test(name) || !/^(?:line[.-]puppy|linedog)-[v.0-9]+-/i.test(name)) return null;
  if (platform === 'darwin' && /-mac(?:os)?-(arm64|x64|universal)(?:\.\d+)?\.dmg$/i.test(name)) {
    return name.toLowerCase().includes('-' + arch + '.') || /-universal[.]/i.test(name) ? 'original' : null;
  }
  if (platform === 'win32' && arch === 'x64' && /-win(?:dows|10-11)?(?:-x64)?-set\.?up\.exe$/i.test(name)) return 'original';
  return null;
}

function selectRelease(releases, current, platform, arch) {
  if (!Array.isArray(releases)) throw new Error('Invalid release list');
  let latest = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const version = versionOf(release.tag_name);
    if (!version || compare(version, current) <= 0) continue;
    for (const asset of release.assets || []) {
      if (asset.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0) continue;
      const kind = installerKind(asset.name, platform, arch, version);
      if (!kind) continue;
      // An upstream release should never hide an available Studio upgrade.
      if (latest && (kind === latest.kind ? compare(version, latest.version) <= 0 : kind === 'original')) continue;
      const url = `https://github.com/${repository}/releases/download/${release.tag_name}/${asset.name}`;
      if (asset.browser_download_url !== url || !/^sha256:[0-9a-f]{64}$/i.test(asset.digest)) {
        throw new Error('Invalid release asset');
      }
      latest = {
        version, kind, name: asset.name, size: asset.size, url, digest: asset.digest.toLowerCase(),
        notes: String(release.body || '').trim().slice(0, 4000)
      };
      if (kind === 'studio' && (platform === 'darwin' ? asset.name.endsWith('universal.pkg') : arch === 'x64')) {
        const file = delta.packageName({ platform, from: current, to: version });
        const patch = release.assets.find(item => item.name === file);
        const patchURL = `https://github.com/${repository}/releases/download/${release.tag_name}/${file}`;
        if (patch?.state === 'uploaded' && Number.isSafeInteger(patch.size) && patch.size > 0 &&
            patch.size < asset.size && patch.size <= delta.maxBytes && patch.browser_download_url === patchURL &&
            /^sha256:[0-9a-f]{64}$/i.test(patch.digest)) {
          latest.delta = { name: file, url: patchURL, size: patch.size, digest: patch.digest.toLowerCase() };
        }
      }
    }
  }
  return latest;
}

async function checkRelease(fetch, current, platform, arch) {
  const response = await fetch(releasesURL, {
    signal: AbortSignal.timeout(15000), credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json' }
  });
  if (!response.ok) throw new Error('Release check failed: ' + response.status);
  return selectRelease(await response.json(), current, platform, arch);
}

// Use Chromium's download manager so normal OS download protections are preserved.
// This session has no renderer and accepts only the chosen GitHub release asset.
function blockLateDownload(event) {
  event.preventDefault();
}
function receiveFile(session, asset, destination, onProgress) {
  return new Promise((resolve, reject) => {
    let item;
    let timer;
    let finished = false;
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      session.removeListener('will-download', start);
      session.on('will-download', blockLateDownload);
      if (error) reject(error);
      else resolve();
    }
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        item?.cancel();
        finish(new Error('Download timed out'));
      }, 60000);
    }
    function start(event, download) {
      const chain = download.getURLChain();
      if (chain[0] !== asset.url || !chain.slice(1).every(url =>
        /^https:\/\/(?:github\.com|(?:release-assets|objects|github-releases)\.githubusercontent\.com)\//.test(url))) {
        event.preventDefault();
        return finish(new Error('Unexpected download location'));
      }
      item = download;
      item.setSavePath(destination);
      item.on('updated', (_, state) => {
        if (state === 'interrupted' || item.getReceivedBytes() > asset.size) return item.cancel();
        resetTimeout();
        onProgress(Math.min(99, Math.floor(100 * item.getReceivedBytes() / asset.size)));
      });
      item.once('done', (_, state) => finish(state === 'completed' ? null : new Error(state)));
    }
    session.removeListener('will-download', blockLateDownload);
    session.once('will-download', start);
    resetTimeout();
    try { session.downloadURL(asset.url); } catch (error) { finish(error); }
  });
}

async function receiveVerified(session, asset, temp, onProgress) {
  await receiveFile(session, asset, temp, onProgress);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(temp)) hash.update(chunk);
  if ('sha256:' + hash.digest('hex') !== asset.digest || (await fs.promises.stat(temp)).size !== asset.size)
    throw new Error('下载校验失败。');
}

async function downloadInstaller(session, asset, downloads, onProgress) {
  const staging = await fs.promises.mkdtemp(path.join(downloads, '.line-puppy-'));
  const temp = path.join(staging, asset.name);
  try {
    await receiveVerified(session, asset, temp, onProgress);
    const { name, ext } = path.parse(asset.name);
    for (let i = 0; ; i++) {
      const file = path.join(downloads, i ? `${name} (${i})${ext}` : asset.name);
      try {
        await fs.promises.link(temp, file);
        return file;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  } finally {
    await fs.promises.rm(staging, {recursive:true, force:true}).catch(() => {});
  }
}

async function prepareDelta(session, update, root, directory, current, onProgress) {
  const file = path.join(directory, 'update.delta');
  await receiveVerified(session, update.delta, file, onProgress);
  const data = delta.unpack(fs.readFileSync(file), { platform: process.platform, from: current, to: update.version });
  delta.prepare(root, directory, data);
  // The helper must run outside the archive it is replacing.
  for (const name of ['delta.js', 'update-key.json'])
    fs.writeFileSync(path.join(directory, name), fs.readFileSync(path.join(__dirname, name)), { flag: 'wx' });
}

module.exports = { checkRelease, selectRelease, downloadInstaller, prepareDelta, compare, releasesURL };
