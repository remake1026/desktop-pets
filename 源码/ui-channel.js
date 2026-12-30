const fs = require('node:fs');
const path = require('node:path');
const { verify } = require('node:crypto');
const channel = require('./ui-channel.json');

const limit = 1024 * 1024;
const interval = 5 * 60 * 1000;
const endpoint = `https://raw.githubusercontent.com/${channel.repository}/${channel.branch}/ui.json`;

// Only signed presentation data is accepted. No document replacement, script,
// navigation or remote asset requests. console.html also restricts resources via CSP.
function validate(data) {
  if (data?.schema !== 1 || !Number.isSafeInteger(data.revision) || data.revision <= 0 ||
      !Number.isSafeInteger(data.until) || data.until < 0 || typeof data.css !== 'string' ||
      (data.until && data.until <= data.revision) || data.revision > Date.now() + 300000)
    throw Error('界面版本或结束时间无效，请检查系统时间。');
  if (Object.keys(data).sort().join() !== 'css,revision,schema,until') throw Error('界面包包含未知字段。');
  const css = data.css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (css && (!css.includes('{') || !css.trimEnd().endsWith('}') ||
      (css.match(/{/g) || []).length !== (css.match(/}/g) || []).length))
    throw Error('请检查 CSS 规则和大括号。');
  if (/@import|@namespace|image-set\s*\(|\\|<\/?(?:script|style)|url\s*\((?!["']?data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(css))
    throw Error('仅允许独立 CSS 和内嵌位图，请移除外部资源、转义或脚本。');
  return data;
}

function readPackage(body, publicKey = channel.publicKey, validatePayload = validate) {
  if (Buffer.byteLength(body) > limit) throw Error('界面包超过 1 MB。');
  const { payload, signature } = JSON.parse(body);
  if (typeof payload !== 'string' || typeof signature !== 'string' ||
      !verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64')))
    throw Error('界面签名验证失败。');
  return validatePayload(JSON.parse(payload));
}

async function download(fetch, url = endpoint) {
  const result = await fetch(url, {
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000)
  });
  if (!result.ok || Number(result.headers.get('content-length')) > limit)
    throw Error('界面更新暂不可用。');
  const reader = result.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw Error('界面包过大。');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function atomicWrite(file, body) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, body, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function createChannel({ directory, fetch, notify, demo = false, publicKey = channel.publicKey }) {
  const file = path.join(directory, 'ui-cache.json');
  const preview = path.join(directory, 'ui-preview.json');
  const read = filename => {
    try {
      if (fs.statSync(filename).size <= limit) return readPackage(fs.readFileSync(filename, 'utf8'), publicKey);
    } catch { /* Missing, corrupt or unauthenticated cache: keep built-in UI. */ }
  };
  let current = read(file);
  let lastCSS = '', expiry, polling, previewTimer, pending;
  function render() {
    const active = (demo && read(preview)) || current;
    clearTimeout(expiry);
    const remaining = active?.until ? active.until - Date.now() : Infinity;
    if (remaining > 0 && Number.isFinite(remaining))
      expiry = setTimeout(render, Math.min(remaining, 2147483647)).unref();
    const css = remaining > 0 && active ? active.css : '';
    if (css !== lastCSS) { lastCSS = css; notify(css); }
    return css;
  }
  function refresh() {
    render();
    if (!pending) pending = download(fetch).then(body => {
      const update = readPackage(body, publicKey);
      // A withdrawal is a newer signed version with empty CSS. Never replay an older theme.
      if (current && update.revision <= current.revision) return;
      atomicWrite(file, body);
      current = update;
      render();
    }).catch(() => { /* Network failures never interrupt the pet or the settings editor. */ })
      .finally(() => { pending = null; });
    return pending;
  }
  function start() {
    void refresh();
    polling = setInterval(refresh, interval).unref();
    if (demo) previewTimer = setInterval(render, 1000).unref();
  }
  function stop() { clearInterval(polling); clearInterval(previewTimer); clearTimeout(expiry); }
  return { start, stop, render, refresh };
}

module.exports = { createChannel, validate, readPackage, download, atomicWrite, limit, endpoint, interval };
