const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../settings');
const local = (day, hour, minute) => new Date(2026, 11, 20 + day, hour, minute);
test('reset restores only the selected group, including deleted and custom timers', () => {
  const config = S.defaults();
  config.features.click.enabled = false;
  config.general.scale = 1.5;
  S.removeSchedule(config, 'mealtime');
  config.features['timer-12345678-1234-1234-1234-123456789abc'] = { name: '自定义', enabled: true, asset: 'sleep.gif', windows: [{ start: '03:00', end: '04:00' }], days: [1] };
  S.resetGroup(config, 'schedule');
  assert.deepEqual(config.features.mealtime, S.defaults().features.mealtime);
  assert.deepEqual(config.removedSchedules, []);
  assert.equal(Object.keys(config.features).some(id => id.startsWith('timer-')), false);
  assert.equal(config.features.click.enabled, false);
  assert.equal(config.general.scale, 1.5);
  assert.deepEqual(S.validate(config).features.mealtime, S.defaults().features.mealtime);
  S.resetGroup(config, 'general');
  assert.equal(config.general.scale, 1);
  assert.equal(config.features.click.enabled, false);
  assert.throws(() => S.resetGroup(config, 'unknown'));
});
test('defaults round trip and animation path whitelist', () => {
  const config = S.defaults();
  assert.deepEqual(S.validate(config), config);
  config.features.click.asset = '../../outside.html';
  assert.throws(() => S.validate(config), /动画设置无效/);
});
test('invalid times, dates, equal endpoints, and non-finite scale are rejected', () => {
  for (const bad of ['24:00', '1:00', '09:99', '']) {
    const c = S.defaults(); c.features.mealtime.windows[0].start = bad;
    assert.throws(() => S.validate(c));
  }
  const c = S.defaults(); c.features.mealtime.days = []; assert.throws(() => S.validate(c));
  c.features.mealtime.days = [1]; c.features.mealtime.windows = [{ start: '12:00', end: '12:00' }]; assert.throws(() => S.validate(c));
  c.general.scale = NaN; assert.throws(() => S.validate(c));
});
test('time windows include the start and exclude the end', () => {
  const c = S.defaults();
  assert.equal(S.active(c, 'mealtime', local(1, 12, 0)), true);
  assert.equal(S.active(c, 'mealtime', local(1, 13, 0)), false);
  c.features.mealtime.enabled = false;
  assert.equal(S.active(c, 'mealtime', local(1, 12, 30)), false);
});
test('overnight schedules follow the starting weekday', () => {
  const c = S.defaults(); c.features.sleep.windows = [{ start: '23:00', end: '02:00' }]; c.features.sleep.days = [1];
  assert.equal(S.active(c, 'sleep', local(1, 23, 30)), true);
  assert.equal(S.active(c, 'sleep', local(2, 1, 0)), true);
  assert.equal(S.active(c, 'sleep', local(2, 2, 0)), false);
  assert.equal(S.active(c, 'sleep', local(1, 1, 0)), false);
});

test('legacy settings migrate and imported GIF ids remain within the asset directory', () => {
  const c = S.defaults(); delete c.customAssets;
  assert.deepEqual(S.validate(c).customAssets, {});
  c.customAssets = { '../outside.gif': { name: 'outside.gif', durationMs: 1000 } };
  assert.throws(() => S.validate(c), /素材信息无效/);
});
test('local GIF folders stay flat and keep legacy unfiled assets', () => {
  const config = S.defaults();
  const id = 'custom-12345678-1234-1234-1234-123456789abc.gif';
  config.customAssets[id] = { name: '小狗.gif', durationMs: 500 };
  delete config.gifFolders;
  assert.deepEqual(S.validate(config).gifFolders, []);
  config.gifFolders = ['日常', '节日'];
  config.customAssets[id].folder = '日常';
  assert.deepEqual(S.validate(config), config);
  for (const gifFolders of [['日常/周末'], ['日常', '日常'], ['..'], [{name: '日常'}]]) {
    assert.throws(() => S.validate({ ...config, gifFolders }));
  }
  config.customAssets[id].folder = '未知';
  assert.throws(() => S.validate(config));
});

test('GIF parser rejects truncation and reads frame duration from real assets', () => {
  const { readGifDuration } = require('../gif');
  const fs = require('node:fs'), path = require('node:path');
  const data = fs.readFileSync(path.join(__dirname, '../assets/heart.gif'));
  assert.equal(readGifDuration(data), 1440);
  assert.throws(() => readGifDuration(data.subarray(0, 40)), /GIF/);
  assert.throws(() => readGifDuration(Buffer.from('not a gif')), /GIF/);
});

const timer = 'timer-7d69239c-145c-400a-90d2-d776f3ddc16e';
function withTimer(start, end, days = [1]) {
  const c = S.defaults();
  c.features[timer] = { name: '喝水', enabled: true, asset: 'heart.gif', windows: [{start,end}], days };
  return c;
}
test('custom timers persist, require a valid id, label and GIF, and trigger on selected days', () => {
  const c = withTimer('08:00','08:30');
  const saved = S.validate(JSON.parse(JSON.stringify(c)));
  assert.deepEqual(saved, c);
  assert.equal(S.active(saved, timer, local(1,8,0)), true);
  assert.equal(S.active(saved, timer, local(2,8,0)), false);
  assert.equal(S.active(saved, timer, local(1,8,30)), false);
  c.features['timer-bad'] = c.features[timer];
  assert.throws(() => S.validate(c)); delete c.features['timer-bad'];
  c.features[timer].name = ' '; assert.throws(() => S.validate(c));
  c.features[timer].name = '喝水'; c.features[timer].asset = '../x.gif';
  assert.throws(() => S.validate(c));
});
test('conflicts include names and shared minutes, ignore disabled and adjacent schedules', () => {
  assert.equal(S.conflict(S.defaults()), null);
  assert.equal(S.conflict(withTimer('08:30','09:30')), null);
  const c = withTimer('09:20','09:50');
  assert.match(S.conflict(c,timer).message, /好好吃饭.*周一 09:30–09:50/);
  c.features.mealtime.days = [2]; assert.equal(S.conflict(c), null);
  c.features.mealtime.days = [1]; c.features.mealtime.enabled = false;
  assert.equal(S.conflict(c), null);
  c.features[timer].windows.push({start:'09:21',end:'09:23'});
  assert.match(S.conflict(c,timer).message,/时段 1.*时段 2.*09:21–09:23/);
  assert.equal(S.conflict(c,'sleep'), null);
});
test('built-in names round trip independently of assets, trigger IDs and defaults', () => {
  const config = S.defaults();
  for (const {id} of S.features) config.features[id].name = '  新名字 ' + id + '  ';
  const saved = S.validate(JSON.parse(JSON.stringify(config)));
  for (const {id,name,asset} of S.listFeatures(saved)) {
    assert.equal(name, '新名字 ' + id);
    assert.equal(saved.features[id].name, name);
    assert.equal(saved.features[id].asset, asset);
  }
  assert.deepEqual(S.listFeatures(S.defaults()), S.features);
  const conflict = withTimer('09:40','09:50');
  conflict.features.mealtime.name = '用餐提醒';
  assert.match(S.conflict(conflict,timer).message, /用餐提醒/);
  for (const name of [' ', 'a'.repeat(33), 1, null]) {
    config.features.hover.name = name;
    assert.throws(() => S.validate(config), /卡片名称/);
  }
});
test('conflict checks split overnight intervals including week rollover', () => {
  const c = withTimer('22:10','01:20',[6]);
  c.features.sleep.enabled = false;
  c.features.sleep2.days = [0];
  assert.match(S.conflict(c,timer).message,/安心睡觉.*周日 00:00–01:20/);
  c.features.sleep2.days = [6];
  assert.equal(S.conflict(c),null);
  c.features[timer].windows.push({start:'22:40',end:'23:20'});
  assert.match(S.conflict(c).message,/周六 22:40–23:20/);
});
test('new times start in a free half hour on the selected days', () => {
  const c = withTimer('08:00','09:00');
  assert.deepEqual(S.suggestWindow(c,[1]), {start:'09:00', end:'09:30'});
  assert.deepEqual(S.suggestWindow(c,[2]), {start:'08:00', end:'08:30'});
});

test('fixed catalog order and appended custom timers survive edits, deletion and reload', () => {
  const c = withTimer('16:00','16:30');
  const second = 'timer-11111111-2222-4333-8444-555555555555';
  c.features[second] = { ...c.features[timer], name: '早餐', windows: [{start:'06:00',end:'06:30'}] };
  const order = config => S.listFeatures(config).filter(f => f.group === 'schedule').map(f => f.id);
  const builtIns = ['love520','love521','mealtime','afterWork','morningReading','morningDrink','sleep','sleep2'];
  const reload = () => S.validate(JSON.parse(JSON.stringify(c)));
  assert.deepEqual(order(reload()), [...builtIns,timer,second]);
  c.features[timer].name = '运动';
  S.removeSchedule(c,'mealtime');
  S.removeSchedule(c,'default');
  const saved = reload();
  assert.deepEqual(order(saved), [...builtIns.filter(id => id !== 'mealtime'),timer,second]);
  assert.equal(saved.features.mealtime, undefined);
  assert.equal(S.active(saved,'mealtime',local(1,12,10)), false);
  assert.ok(saved.features.default.enabled);
  assert.ok(S.assets.includes('mealtime.gif'));
  c.features[second].windows = [{start:'12:00',end:'13:00'}];
  assert.equal(S.conflict(reload()), null);
  S.removeSchedule(c,timer);
  assert.equal(order(reload()).at(-1),second);
  for (const id of order(c)) S.removeSchedule(c,id);
  assert.deepEqual(order(reload()),[]);
  assert.deepEqual(order(S.defaults()), builtIns);
  assert.throws(() => S.validate({...c,removedSchedules:['click']}));
  const legacy = S.defaults(); delete legacy.removedSchedules;
  assert.deepEqual(order(S.validate(legacy)),builtIns);
});
test('music keeps two independently selected GIFs and migrates the old single selection', () => {
  const c = S.defaults();
  const music = c.features.music;
  assert.equal(music.secondAsset, 'music-dance.gif');
  delete music.secondAsset;
  assert.equal(S.validate(c).features.music.secondAsset, 'music-dance.gif');
  music.asset = 'music-dance.gif';
  assert.equal(S.validate(c).features.music.secondAsset, 'music.gif');
  music.secondAsset = 'jump.gif';
  assert.deepEqual(S.validate(c).features.music, music);
  music.secondAsset = '../other.gif';
  assert.throws(() => S.validate(c), /第二张/);
});

test('old configurations acquire the typing GIF without losing user choices', () => {
  const old = S.defaults();
  old.features.send.enabled = false;
  old.features.click.name = '抱抱';
  delete old.features.typing;
  const next = S.validate(old);
  assert.deepEqual(next.features.typing, { enabled: true, asset: 'pause.gif' });
  assert.equal(next.features.send.enabled, false);
  assert.equal(next.features.click.name, '抱抱');
  const file = require('node:fs').readFileSync(require('node:path').join(__dirname, '../assets/pause.gif'));
  assert.equal(require('../gif').readGifDuration(file), S.durations['pause.gif']);
  next.features.typing.enabled = false;
  assert.deepEqual(S.validate(next), next);
});
