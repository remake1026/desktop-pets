const fs = require('node:fs');
const path = require('node:path');
const { readPackage, download, atomicWrite, interval } = require('./ui-channel');
const { repository, publicKey } = require('./ui-channel.json');
const branch = 'notice-live';
const filename = 'notice.json';
const endpoint = `https://raw.githubusercontent.com/${repository}/${branch}/${filename}`;
const maxScheduleDelay = 366 * 86400000;

function validate(data) {
  if (!['notice-v1', 'notice-v2'].includes(data?.schema) || !Number.isSafeInteger(data.revision) ||
      data.revision <= 0 || data.revision > Date.now() + 300000)
    throw Error('通知时间或格式无效。');
  const scheduled = data.schema === 'notice-v2';
  if (scheduled ? data.type !== 'greeting' || !Number.isSafeInteger(data.startsAt) ||
      data.startsAt <= data.revision || data.startsAt - data.revision > maxScheduleDelay :
      Object.hasOwn(data, 'startsAt'))
    throw Error('定时祝福须安排在未来一年内。');
  const start = scheduled ? data.startsAt : data.revision;
  if (!Number.isSafeInteger(data.until) || data.until <= start || data.until - start > 7 * 86400000)
    throw Error('通知时间或格式无效。');
  const { type, title, text, version } = data;
  const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
  if (type === 'greeting' && validText(title, 24) && validText(text, 600)) return data;
  if (type === 'update' && typeof version === 'string' && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version) &&
      typeof text === 'string' && text.length <= 4000) return data;
  if (type === 'withdraw') return data;
  throw Error('请检查通知标题、正文或版本号。');
}
function read(body, key = publicKey) {
  return readPackage(body, key, validate);
}
function createNotices({ directory, fetch, notify, key = publicKey }) {
  const cache = path.join(directory, 'notice-cache.json');
  const seen = path.join(directory, 'notice-seen.txt');
  let current, dismissed = 0, timer, transition, pending, stopped = false;
  let delivered;
  try { current = read(fs.readFileSync(cache, 'utf8'), key); } catch {}
  try { dismissed = Number(fs.readFileSync(seen, 'utf8')) || 0; } catch {}
  const eligible = () => current && current.until > Date.now() && current.type !== 'withdraw' &&
    (current.type !== 'greeting' || current.revision > dismissed);
  const active = () => eligible() && (!current.startsAt || current.startsAt <= Date.now()) ? current : null;
  function deliver() {
    if (stopped) return;
    clearTimeout(transition);
    const notice = active();
    if (eligible()) {
      const next = notice ? notice.until : current.startsAt;
      transition = setTimeout(deliver, Math.max(1, Math.min(next - Date.now(), 2147483647))).unref();
    }
    if (notice !== delivered) {
      delivered = notice;
      notify(notice);
    }
  }
  function dismiss(revision) {
    if (active()?.type !== 'greeting' || revision !== current.revision) return;
    atomicWrite(seen, String(revision));
    dismissed = revision;
    deliver();
  }
  function refresh() {
    deliver();
    if (pending) return pending;
    pending = download(fetch, endpoint).then(body => {
      const item = read(body, key);
      if (stopped || item.revision <= (current?.revision || 0)) return;
      atomicWrite(cache, body);
      current = item;
      deliver();
    }).catch(() => {}).finally(() => { pending = null; });
    return pending;
  }
  function start() {
    deliver();
    void refresh();
    timer = setInterval(refresh, interval).unref();
  }
  function stop() { stopped = true; clearInterval(timer); clearTimeout(transition); }
  return { start, stop, refresh, active, dismiss };
}
module.exports = { branch, filename, endpoint, validate, read, createNotices };
