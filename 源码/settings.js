(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PetSettings = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const groups = [
    { id: 'mouse', name: '鼠标互动', description: '每一次靠近，都有回应。' },
    { id: 'keyboard', name: '键盘互动', description: '敲下按键，小狗也在认真陪你。' },
    { id: 'schedule', name: '定时互动', description: '把日常的小习惯，交给小狗记住。' },
    { id: 'software', name: '软件互动', description: '开始、放松和完成，都有小狗陪伴。' },
    { id: 'general', name: '通用设置', description: '调整小狗在桌面上的样子。' },
  ];
  const features = [
    ['default', 'mouse', '安静陪伴', '没有互动时，安静待在桌面', 'sleep.gif'],
    ['hover', 'mouse', '鼠标悬停', '指针移到小狗身上', 'jump.gif'],
    ['click', 'mouse', '点击小狗', '轻点一下，收到一颗爱心', 'heart.gif'],
    ['drag', 'mouse', '拖拽小狗', '按住小狗，拖到喜欢的位置', 'special.gif'],
    ['scroll', 'mouse', '滚动互动', '触控板双指滚动或使用鼠标滚轮', 'scroll.gif'],
    ['send', 'keyboard', '发送', 'Enter / Return', 'send.gif'],
    ['good', 'keyboard', '保存成功', 'Ctrl + S / ⌘ S', 'good.gif'],
    ['undo', 'keyboard', '撤销', 'Ctrl + Z / ⌘ Z', 'undo.gif'],
    ['delete', 'keyboard', '删除', 'Delete / Backspace', 'delete.gif'],
    ['typing', 'keyboard', '打字', '连续打字时循环播放', 'pause.gif'],
    ['love520', 'schedule', '520 时刻', '给日常加一点喜欢', '520.gif'],
    ['love521', 'schedule', '521 时刻', '再多一点喜欢', '521.gif'],
    ['mealtime', 'schedule', '好好吃饭', '早餐、午餐和晚餐时间', 'mealtime.gif'],
    ['afterWork', 'schedule', '下班提醒', '忙了一天，该休息一下了', 'after-work.gif'],
    ['morningReading', 'schedule', '小白如厕', '小白的固定小习惯', 'morning-reading.gif'],
    ['morningDrink', 'schedule', '小鸡毛如厕', '小鸡毛的固定小习惯', 'morning-drink.gif'],
    ['sleep', 'schedule', '别再熬夜', '夜深了，小狗也困了', 'sleepy.gif'],
    ['sleep2', 'schedule', '安心睡觉', '一起进入熟睡时间', 'sleepy2.gif'],
    ['startup', 'software', '启动问好', '每次打开客户端时打招呼', 'turn on.gif'],
    ['music', 'software', '音乐陪伴', '检测到支持的播放器正在播放', 'music.gif'],
    ['taskComplete', 'software', '完成庆祝', '通过 --task-complete 参数触发', 'usageOver3Hours.gif'],
  ].map(([id, group, name, description, asset]) => ({ id, group, name, description, asset }));
  const durations = {"heart.gif": 1440, "sleepy.gif": 2520, "after-work.gif": 800, "special.gif": 1000, "morning-drink.gif": 800, "undo.gif": 2000, "sleepy2.gif": 2440, "521.gif": 2300, "520.gif": 2000, "turn on.gif": 2900, "delete.gif": 1840, "pause.gif": 500, "scroll.gif": 1440, "send.gif": 1740, "good.gif": 1000, "mealtime.gif": 1040, "jump.gif": 1760, "sleep.gif": 1000, "music-dance.gif": 1920, "morning-reading.gif": 2520, "music.gif": 1600, "usageOver3Hours.gif": 2060};
  const assets = [...new Set(features.map(f => f.asset)), 'music-dance.gif'];
  const initialWindows = {
    mealtime: [['09:30', '10:10'], ['12:00', '13:00'], ['20:00', '21:00']],
    love520: [['05:20', '05:21'], ['17:20', '17:21']],
    love521: [['05:21', '05:22'], ['17:21', '17:22']],
    morningReading: [['10:30', '10:40']], morningDrink: [['10:40', '10:50']],
    afterWork: [['18:00', '19:00']], sleep: [['23:00', '00:00']], sleep2: [['00:00', '02:00']],
  };
  function defaults() {
    return { version: 1, removedSchedules: [], customAssets: {}, gifFolders: [], general: { scale: 1, opacity: 1, alwaysOnTop: true }, features: Object.fromEntries(features.map(f => [f.id, {
      enabled: true, asset: f.asset,
      ...(f.id === 'music' ? { secondAsset: 'music-dance.gif' } : {}),
      ...(initialWindows[f.id] ? { windows: initialWindows[f.id].map(([start, end]) => ({ start, end })), days: [0, 1, 2, 3, 4, 5, 6] } : {}),
    }])) };
  }
  const isTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  function listFeatures(config) {
    const extra = Object.keys(config.features).filter(id => id.startsWith('timer-')).map(id => {
      const name = config.features[id]?.name;
      if (!/^timer-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
          typeof name !== 'string' || !name.trim() || name.length > 32) throw new Error('请填写 1–32 个字符的定时名称。');
      return { id, name: name.trim(), group: 'schedule', custom: true };
    });
    // Built-ins follow the catalog. Non-numeric timer keys retain insertion order in JSON.
    const builtIns = features.filter(f => !config.removedSchedules?.includes(f.id)).map(f => {
      const name = config.features[f.id]?.name;
      if (name === undefined) return f;
      if (typeof name !== 'string' || !name.trim() || name.length > 32) throw new Error('请填写 1–32 个字符的卡片名称。');
      return { ...f, name: name.trim() };
    });
    return builtIns.concat(extra);
  }
  function removeSchedule(config, id) {
    if (!config.features[id]?.windows) return;
    if (Object.hasOwn(initialWindows, id)) config.removedSchedules.push(id);
    delete config.features[id];
  }
  function resetGroup(config, group) {
    if (!groups.some(item => item.id === group)) throw new Error('设置分类无效。');
    const initial = defaults();
    if (group === 'general') {
      config.general = initial.general;
    } else {
      if (group === 'schedule') {
        for (const id of Object.keys(config.features)) {
          if (id.startsWith('timer-')) delete config.features[id];
        }
        config.removedSchedules = [];
      }
      for (const feature of features.filter(item => item.group === group)) {
        config.features[feature.id] = initial.features[feature.id];
      }
    }
    return config;
  }
  function folderName(value, folders) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 32 || /[\\/:*?"<>|\x00-\x1f]/.test(name) || name === '.' || name === '..')
      throw new Error('请填写 1–32 个字符的文件夹名称，不能包含路径或特殊符号。');
    if (folders.some(existing => existing.toLowerCase() === name.toLowerCase()))
      throw new Error('已有同名文件夹，请换个名称。');
    return name;
  }
  function validate(input) {
    if (!input || input.version !== 1 || !input.general || !input.features) throw new Error('设置格式无效，请恢复默认后重试。');
    const result = defaults();
    const removed = input.removedSchedules ?? [];
    if (!Array.isArray(removed) || removed.some(id => typeof id !== 'string' || !Object.hasOwn(initialWindows, id))) {
      throw new Error('已删除的定时记录无效。');
    }
    for (const id of removed) removeSchedule(result, id);
    const folders = input.gifFolders ?? [];
    if (!Array.isArray(folders)) throw new Error('GIF 文件夹格式无效。');
    for (const name of folders) result.gifFolders.push(folderName(name, result.gifFolders));
    const custom = input.customAssets || {};
    if (typeof custom !== 'object' || Array.isArray(custom) || Object.keys(custom).length > 100) throw new Error('自定义 GIF 素材最多保留 100 个。');
    for (const [id, meta] of Object.entries(custom)) {
      if (!/^custom-[a-f0-9-]{36}\.gif$/.test(id) || !meta || typeof meta.name !== 'string' || !meta.name.trim() || meta.name.length > 160 || !Number.isFinite(meta.durationMs) || meta.durationMs < 20 || meta.durationMs > 3600000) throw new Error('自定义 GIF 素材信息无效。');
      result.customAssets[id] = { name: meta.name, durationMs: meta.durationMs };
      if (meta.folder !== undefined) {
        if (!result.gifFolders.includes(meta.folder)) throw new Error('GIF 所属文件夹无效。');
        result.customAssets[id].folder = meta.folder;
      }
    }
    for (const [key, min, max] of [['scale', .6, 2], ['opacity', .3, 1]]) {
      const value = input.general[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('大小或透明度超出允许范围。');
      result.general[key] = value;
    }
    if (typeof input.general.alwaysOnTop !== 'boolean') throw new Error('置顶设置无效。');
    result.general.alwaysOnTop = input.general.alwaysOnTop;
    const validAsset = asset => typeof asset === 'string' && (assets.includes(asset) || Object.hasOwn(result.customAssets, asset));
    for (const feature of listFeatures(input)) {
      // Configurations saved before the typing effect inherit its defaults.
      if (feature.id === 'typing' && !Object.hasOwn(input.features, 'typing')) continue;
      const value = input.features[feature.id];
      if (!value || typeof value.enabled !== 'boolean' || !validAsset(value.asset)) throw new Error(`${feature.name}的动画设置无效。`);
      const target = { enabled: feature.id === 'default' ? true : value.enabled, asset: value.asset };
      if (feature.id === 'music') {
        // Older settings stored only the first GIF.
        const second = value.secondAsset ?? (value.asset === 'music-dance.gif' ? 'music.gif' : 'music-dance.gif');
        if (!validAsset(second)) throw new Error('音乐陪伴的第二张动画设置无效。');
        target.secondAsset = second;
      }
      if (value.name !== undefined) target.name = feature.name;
      if (feature.group === 'schedule') {
        if (!Array.isArray(value.windows) || value.windows.length < 1 || value.windows.length > 6 || value.windows.some(w => !isTime(w?.start) || !isTime(w.end) || w.start === w.end)) throw new Error(`${feature.name}需要 1–6 个起止时间不同的时段。`);
        if (!Array.isArray(value.days) || value.days.length < 1 || value.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error(`${feature.name}至少需要选择一天。`);
        target.windows = value.windows.map(({ start, end }) => ({ start, end }));
        target.days = [...new Set(value.days)].sort();
      }
      result.features[feature.id] = target;
    }
    return result;
  }
  const minute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const clock = n => [Math.floor(n / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':');
  // Split at midnight so Sunday rollover and [start,end) match active().
  function segments(config) {
    const result = [];
    for (const {id, name, group} of listFeatures(config)) {
      const rule = config.features[id];
      if (group !== 'schedule' || !rule.enabled) continue;
      rule.windows.forEach((w, index) => {
        const start = minute(w.start), end = minute(w.end);
        for (const day of rule.days) {
          result.push({ id, name, index, day, start, end: start < end ? end : 1440 });
          if (end < start && end > 0) result.push({ id, name, index, day: (day + 1) % 7, start: 0, end });
        }
      });
    }
    return result;
  }
  function dayLabel(days) {
    const key = [...days].sort().join('');
    if (key === '0123456') return '每天';
    if (key === '12345') return '工作日';
    if (key === '06') return '周末';
    return '周' + weekdays.filter(d => days.includes(d)).map(d => '日一二三四五六'[d]).join('、');
  }
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  function conflict(config, focusId) {
    const slots = segments(config);
    for (const a of slots) {
      if (focusId && a.id !== focusId) continue;
      const b = slots.find(b => b !== a && a.day === b.day && a.start < b.end && b.start < a.end);
      if (!b) continue;
      const matchingDays = slot => slots.filter(s => s.id === slot.id && s.index === slot.index &&
        s.start === slot.start && s.end === slot.end).map(s => s.day);
      const otherDays = matchingDays(b);
      const days = matchingDays(a).filter(day => otherDays.includes(day));
      const time = `${dayLabel(days)} ${clock(Math.max(a.start,b.start))}–${clock(Math.min(a.end,b.end))}`;
      const other = a.id === b.id ? `时段 ${b.index + 1}` : `「${b.name}」`;
      return { a, b, message: `时间冲突：${focusId ? '' : '「' + a.name + '」'}时段 ${a.index + 1} 与${other}在${time}重叠。` };
    }
    return null;
  }
  function suggestWindow(config, days) {
    const busy = segments(config).filter(s => days.includes(s.day));
    for (let i = 0; i < 48; i++) {
      const start = (480 + i * 30) % 1440;
      if (!busy.some(s => start < s.end && start + 30 > s.start)) {
        return { start: clock(start), end: clock((start + 30) % 1440) };
      }
    }
    return { start: '', end: '' };
  }
  function active(config, id, date = new Date()) {
    const feature = config.features[id];
    if (!feature?.enabled || !feature.windows) return false;
    const now = date.getHours() * 60 + date.getMinutes();
    return feature.windows.some(w => {
      const start = minute(w.start), end = minute(w.end);
      // The after-midnight portion belongs to the previous selected day.
      const day = start > end && now < end ? (date.getDay() + 6) % 7 : date.getDay();
      return feature.days.includes(day) && (start < end ? now >= start && now < end : now >= start || now < end);
    });
  }
  return { groups, features, assets, durations, defaults, validate, folderName, active, minute, clock, isTime, listFeatures, removeSchedule, resetGroup, conflict, suggestWindow, weekdays, dayLabel };
});
