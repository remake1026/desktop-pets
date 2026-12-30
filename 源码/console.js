const $ = selector => document.querySelector(selector);
// Keep the brand aligned with the toolbar when a published theme changes its height.
const toolbar = $('.toolbar');
if (toolbar) {
  const alignBrand = () => document.documentElement.style.setProperty('--console-header-height', `${toolbar.getBoundingClientRect().height}px`);
  new ResizeObserver(alignBrand).observe(toolbar);
  alignBrand();
}
const { groups, features, defaults, validate } = PetSettings;
let draft = defaults(), baseline = JSON.stringify(draft), runtime = {}, currentGroup = 'mouse', saving = false, toastTimer;
const iconPaths = {
  mouse: '<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 3v6M6 10h12"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M7 16h10"/>',
  schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  software: '<rect x="2" y="3" width="20" height="15" rx="2"/><path d="M8 22h8M12 18v4M2 7h20"/>',
  general: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="3" fill="currentColor" stroke="none"/>',
};
let customAssetBaseUrl = '';
let importingGif = false;
const availableAssets = () => Object.keys(editing?.assets || draft.customAssets);
const assetMetadata = asset => (editing?.assets || draft.customAssets)[asset];
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const assetSrc = asset => assetMetadata(asset) ? customAssetBaseUrl + encodeURIComponent(asset) : `assets/${encodeURIComponent(asset)}`;
// A canvas retains the first frame without leaving animated GIFs in the grid.
// Hover playback is independent from the idle companion and editor preview.
let playing = null;
function stopPreview() {
  if (!playing) return;
  clearTimeout(playing.timer);
  playing.live.remove();
  playing.canvas.hidden = false;
  playing = null;
}
// Built-in GIFs loop natively. Restart imported GIFs too, even if authored to play once.
function loopGif(image, asset, restart = false) {
  const url = assetSrc(asset);
  const meta = assetMetadata(asset);
  if (meta) {
    let cycle = 0;
    image.onload = () => {
      if (!image.isConnected) return;
      setTimeout(() => {
        if (image.isConnected) image.src = url + '?loop=' + (++cycle % 2);
      }, Math.max(100, meta.durationMs));
    };
  }
  image.src = restart ? url + '?preview=' + performance.now() : url;
}
function playPreview(canvas) {
  stopPreview();
  const live = new Image();
  live.alt = '';
  const session = playing = { canvas, live };
  const music = canvas.closest('[data-feature="music"]') && draft.features.music;
  const sequence = music ? [music.asset, music.secondAsset] : [canvas.dataset.gif];
  let index = 0;
  live.onload = () => {
    if (playing !== session || !canvas.isConnected) return;
    canvas.hidden = true;
    if (!live.isConnected) canvas.after(live);
    if (sequence.length === 1) return;
    const asset = sequence[index];
    const duration = PetSettings.durations[asset] || assetMetadata(asset)?.durationMs;
    session.timer = setTimeout(() => {
      if (playing !== session || !canvas.isConnected) return;
      index = (index + 1) % sequence.length;
      live.src = assetSrc(sequence[index]) + '?hover=' + index;
    }, Math.max(100, duration));
  };
  live.src = assetSrc(sequence[0]);
}
function drawPoster(canvas) {
  const image = new Image();
  image.onload = () => {
    if (!canvas.isConnected) return;
    const scale = Math.min(1, 440 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (canvas.dataset.gif === 'pause.gif') ctx.clearRect(0, 0, canvas.width, 68);
    canvas.dataset.ready = 'true';
  };
  image.src = assetSrc(canvas.dataset.gif);
}
function hoverPreview(target, canvas) {
  target.onpointerenter = target.onpointermove = () => {
    if (playing?.canvas !== canvas) playPreview(canvas);
  };
  target.onpointerleave = () => { if (playing?.canvas === canvas) stopPreview(); };
}
// Preview the keycap effect with sample letters only. Stagger the flights
// across the full cycle so even a short hover shows the spread.
function addTypingPreview(stage, asset) {
  if (!['darwin', 'win32'].includes(runtime.platform)) return;
  const layer = document.createElement('span');
  layer.className = 'typing-keys';
  layer.setAttribute('aria-hidden', 'true');
  if (asset === 'pause.gif') layer.classList.add('with-pause');
  const flights = [
    ['H', -8, -17, 2.15], ['E', 0, -2, 1.61], ['L', 16, 32, 1.12],
    ['L', 8, 17, .52], ['O', -16, -32, 0],
  ];
  for (const [letter, start, end, age] of flights) {
    const key = document.createElement('span');
    key.textContent = letter;
    key.style.setProperty('--start', start + 'cqw');
    key.style.setProperty('--end', end + 'cqw');
    key.style.animationDelay = -age + 's';
    layer.append(key);
  }
  stage.append(layer);
}
function previewGrid(grid, selector) {
  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      drawPoster(target);
    }
  }, {rootMargin: '120px'});
  return () => {
    observer.disconnect();
    for (const item of grid.querySelectorAll(selector)) {
      const canvas = item.querySelector('canvas');
      if (item.dataset.feature === 'typing') addTypingPreview(canvas.parentElement, canvas.dataset.gif);
      if (item.dataset.feature === 'default') {
        const image = new Image();
        image.alt = '';
        canvas.replaceWith(image);
        loopGif(image, canvas.dataset.gif);
        continue;
      }
      hoverPreview(item, canvas);
      observer.observe(canvas);
    }
  };
}
const prepareCards = previewGrid($('#feature-grid'), '.feature-card');
const prepareLibrary = previewGrid($('#gif-library'), '.gif-option');
window.addEventListener('blur', stopPreview);
document.addEventListener('visibilitychange', stopPreview);

const isDirty = () => JSON.stringify(draft) !== baseline;
function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').hidden = false; toastTimer = setTimeout(() => $('#toast').hidden = true, 4500); }
function refreshState() { $('#save-state').textContent = saving ? '正在保存…' : isDirty() ? '有未保存的修改' : '已保存到本机'; $('#save').disabled = saving || !isDirty(); $('#restore').disabled = saving; }
function change(mutator) { mutator(); refreshState(); }
function switchMarkup(id, checked, label) { return `<label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} aria-label="${label}"><span></span></label>`; }
function renderNavigation() {
  $('#navigation').innerHTML = groups.map(g => `<button class="nav-button" data-group="${g.id}" ${g.id === currentGroup ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${iconPaths[g.id]}</svg>${g.name}</button>`).join('');
  $('#navigation').querySelectorAll('button').forEach(button => button.addEventListener('click', () => { currentGroup = button.dataset.group; render(); $('.catalog').scrollTop = 0; }));
}
function rememberFocus() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.dataset.group) return `[data-group="${el.dataset.group}"]`;
  if (el.dataset.edit) return `[data-edit="${el.dataset.edit}"]`;
  if (el.dataset.select) return `.${el.classList.contains('card-preview') ? 'card-preview' : 'text-button'}[data-select="${el.dataset.select}"]`;
  if (el.dataset.part) return `[data-index="${el.dataset.index}"][data-part="${el.dataset.part}"]`;
  if (el.dataset.day !== undefined) return `[data-day="${el.dataset.day}"]`;
  if (el.dataset.remove !== undefined) return `[data-remove="${el.dataset.remove}"]`;
  return null;
}
function restoreFocus(selector) { if (selector) document.querySelector(selector)?.focus({ preventScroll: true }); }
const { weekdays, dayLabel } = PetSettings;
const windowLabel = w => `${w.start}–${w.end < w.start ? '次日 ' : ''}${w.end}`;
const orderedWindows = rule => [...rule.windows].sort((a,b) => a.start.localeCompare(b.start));
function editButton(id, name) {
  return `<button class="icon-button edit-card" data-edit="${id}" title="编辑设置" aria-label="编辑${name}">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
      <path d="M10.3 2h3.4l.6 2.3 1.6.7 2.1-1.2 2.2 2.2L19 8.1l.7 1.6 2.3.6v3.4l-2.3.6-.7 1.6 1.2 2.1-2.2 2.2-2.1-1.2-1.6.7-.6 2.3h-3.4l-.6-2.3-1.6-.7L6 20.2 3.8 18 5 15.9l-.7-1.6-2.3-.6v-3.4l2.3-.6.7-1.6L3.8 6 6 3.8 8.1 5l1.6-.7z"/>
      <circle cx="12" cy="12" r="3.3"/>
    </svg></button>`;
}
function deleteButton(id, name) {
  return `<button class="icon-button delete-card" data-delete="${id}" title="删除定时" aria-label="删除定时：${name}">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 6h18M9 6V2.5h6V6M5 6l1 14a1.6 1.6 0 0 0 1.6 1.5h8.8A1.6 1.6 0 0 0 18 20l1-14M10 10v7M14 10v7"/>
    </svg></button>`;
}
function renderNotices() {
  const notices = [];
  if (runtime.settingsError) notices.push(runtime.settingsError);
  if (currentGroup === 'keyboard' && runtime.platform === 'darwin') notices.push('全局键盘互动需要在系统设置中允许“辅助功能”和“输入监控”。修改后可重启客户端检查。');
  if (currentGroup === 'software' && !runtime.musicAvailable) notices.push('音乐监听尚未连接，可尝试重启客户端。');
  const conflict = PetSettings.conflict(draft);
  if (conflict) notices.push(conflict.message + '请在定时互动中调整时段或关闭其中一项。');
  $('#notice').textContent = notices.join(' ');
  $('#notice').hidden = !notices.length;
}
function render() {
  stopPreview();
  const focused = rememberFocus();
  renderNavigation();
  const group = groups.find(g => g.id === currentGroup);
  const timed = currentGroup === 'schedule';
  $('#page-title').textContent = group.name;
  $('#page-description').textContent = group.description;
  $('#feature-grid').hidden = currentGroup === 'general';
  $('#general-settings').hidden = currentGroup !== 'general';
  $('#add-schedule').hidden = !timed;
  const list = PetSettings.listFeatures(draft).filter(f => f.group === currentGroup);
  $('#empty-schedule').hidden = !timed || list.length > 0;
  $('#group-count').textContent = list.length ? `${list.filter(f => draft.features[f.id].enabled).length} / ${list.length} 已开启` : '';
  renderNotices();
  $('#feature-grid').innerHTML = list.map(f => {
    const value = draft.features[f.id], name = escapeHtml(f.name);
    const times = timed ? orderedWindows(value).map(windowLabel) : [];
    const description = timed ? times.join(' · ') : f.description;
    const desc = times.length > 2 || (times.length > 1 && description.includes('次日'))
      ? `${times[0]} · 共 ${times.length} 段` : description;
    const status = value.enabled ? (timed ? dayLabel(value.days) : '已开启') : '已关闭';
    return `<article class="feature-card" data-feature="${f.id}">
      <button class="card-preview" data-select="${f.id}" aria-label="预览并编辑${name}"><canvas data-gif="${value.asset}" aria-hidden="true"></canvas></button>
      <div class="card-content">
        <div class="card-title-row"><h3 title="${name}">${name}</h3>${f.id === 'default' ? '<span class="always-enabled">始终开启</span>' : switchMarkup('enable-' + f.id, value.enabled, '启用' + name)}</div>
        <p class="card-description" title="${escapeHtml(description)}">${escapeHtml(desc)}</p>
        <div class="card-bottom"><span class="card-status" title="${status}">${status}</span>${editButton(f.id, name)}${timed ? deleteButton(f.id, name) : ''}</div>
      </div></article>`;
  }).join('');
  prepareCards();
  if (currentGroup === 'general') renderGeneral();
  refreshState(); restoreFocus(focused);
}
$('#feature-grid').addEventListener('click', event => {
  const remove = event.target.closest('[data-delete]');
  if (remove) return askDelete(remove.dataset.delete);
  const button = event.target.closest('[data-edit], [data-select]');
  if (button) openEditor(button.dataset.edit || button.dataset.select, button);
});
$('#feature-grid').addEventListener('change', event => {
  const id = event.target.closest('article').dataset.feature;
  const value = draft.features[id];
  value.enabled = event.target.checked;
  if (value.enabled && value.windows) {
    const clash = PetSettings.conflict(draft, id);
    if (clash) {
      value.enabled = event.target.checked = false;
      openEditor(id, event.target, true);
      return;
    }
  }
  render();
});
$('#add-schedule').addEventListener('click', event => openEditor(null, event.currentTarget));

function updateGeneralPreview() {
  const image = $('#preview-image');
  image.style.opacity = draft.general.opacity;
  image.style.transform = `scale(${draft.general.scale * .7})`;
}
function renderGeneral() {
  const g = draft.general;
  $('#general-settings').innerHTML = `<section class="settings-section"><h2>桌面上的小狗</h2><div class="general-layout"><div class="preview-stage"><img id="preview-image" src="${assetSrc(draft.features.default.asset)}" alt="桌面小狗大小和透明度预览"></div><div><div class="setting-row"><div><h3>小狗大小</h3><p>找到适合桌面的陪伴比例</p></div><label class="range-control"><output id="scale-value">${Math.round(g.scale * 100)}%</output><input id="scale" type="range" min="60" max="200" value="${Math.round(g.scale * 100)}" aria-label="小狗大小"></label></div><div class="setting-row"><div><h3>透明度</h3><p>调淡一点，也能安静陪伴</p></div><label class="range-control"><output id="opacity-value">${Math.round(g.opacity * 100)}%</output><input id="opacity" type="range" min="30" max="100" value="${Math.round(g.opacity * 100)}" aria-label="小狗透明度"></label></div><div class="setting-row"><div><h3>始终置顶</h3><p>让小狗显示在其他窗口上方</p></div>${switchMarkup('always-on-top', g.alwaysOnTop, '始终置顶')}</div></div></div></section><section class="settings-section"><h2>客户端</h2><div class="setting-row"><div><h3>${runtime.platform === 'darwin' ? '登录时启动' : '开机启动'}</h3><p>${runtime.packaged ? '此项修改后立即由系统保存' : '安装客户端后可用'}</p></div>${switchMarkup('startup-toggle', runtime.startup, '登录时启动')}</div><div class="setting-row"><div><h3>本地设置</h3><p>查看配置文件，备份你的自定义设置</p></div><button id="reveal-settings" class="text-button">打开目录</button></div></section>`;
  updateGeneralPreview();
  for (const key of ['scale', 'opacity']) $(`#${key}`).addEventListener('input', event => { change(() => g[key] = Number(event.target.value) / 100); $(`#${key}-value`).textContent = `${event.target.value}%`; updateGeneralPreview(); });
  $('#always-on-top').addEventListener('change', event => change(() => g.alwaysOnTop = event.target.checked));
  $('#startup-toggle').disabled = !runtime.packaged;
  $('#startup-toggle').addEventListener('change', async event => {
    const input = event.target; input.disabled = true;
    try { runtime.startup = await petConsole.startup(input.checked); toast('启动设置已保存'); }
    catch (error) { input.checked = runtime.startup; toast(error.message); }
    finally { input.disabled = false; }
  });
  $('#reveal-settings').addEventListener('click', async () => { try { const error = await petConsole.revealSettings(); if (error) toast(error); } catch (error) { toast(error.message); } });
}
let editing = null, pickerAsset = '', pickerReturnFocus = null;
function openEditor(id, trigger, enable = false) {
  stopPreview();
  $('#toast').hidden = true;
  const adding = !id;
  const f = adding ? { id: 'timer-' + crypto.randomUUID(), group: 'schedule', custom: true, name: '' }
    : PetSettings.listFeatures(draft).find(item => item.id === id);
  const value = adding ? { enabled: true, name: '', asset: '', days: [...weekdays].sort(),
    windows: [PetSettings.suggestWindow(draft, weekdays)] } : structuredClone(draft.features[id]);
  if (enable) value.enabled = true;
  value.name = f.name;
  editing = { f, adding, value, original: JSON.stringify(value), enable, slot: 'asset', folders: [...draft.gifFolders], assets: structuredClone(draft.customAssets) };
  // Only a newly suggested end follows the start, until the user sets it explicitly.
  editing.autoEnd = new Set(adding ? value.windows : []);
  pickerReturnFocus = trigger;
  pickerAsset = value.asset;
  editing.folder = assetMetadata(pickerAsset)?.folder;
  const timed = f.group === 'schedule';
  showCardName();
  $('#gif-picker-help').textContent = timed
    ? (enable ? '解决冲突后，将同时开启这条定时。' : value.enabled ? '选择播放时段、重复日期和小狗的动画。' : '这条定时已关闭，开启后才会播放。')
    : f.description + (id === 'drag' ? '。关闭动画后仍可拖动。' : id === 'startup' ? '。播放期间不会被打断。' : '');
  $('#gif-import-error').hidden = true;
  $('#editor-tabs').hidden = !timed;
  $('#delete-timer').hidden = adding || !timed;
  $('#use-gif').textContent = adding ? '添加定时' : enable ? '完成并开启' : '完成编辑';
  $('#gif-search').value = '';
  $('#editor-error').hidden = true;
  if (timed) { renderTimes(); renderDays(); }
  showPanel(timed);
  updatePickerPreview();
  checkEditor();
  $('#gif-picker').showModal();
  $('#schedule-editor').scrollTop = 0;
  if (adding) startRename();
  else if (!timed) $('#import-gif').focus();
  else $('#show-schedule').focus({preventScroll:true});
}
function showPanel(schedule) {
  closeTimeMenu();
  stopPreview();
  $('#schedule-editor').hidden = !schedule;
  $('#library-panel').hidden = schedule;
  $('#show-schedule').setAttribute('aria-pressed', String(schedule));
  $('#show-library').setAttribute('aria-pressed', String(!schedule));
  $('#change-gif').hidden = !schedule;
  if (!schedule) {
    renderGifLibrary();
    $('#gif-library').scrollTop = 0;
    $('#gif-library [aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
}
$('#show-schedule').onclick = () => showPanel(true);
$('#show-library').onclick = $('#change-gif').onclick = () => { showPanel(false); $('#import-gif').focus(); };

const timeMenu = $('#time-menu');
let activeTime = null;
function timeField(w, i, part) {
  const label = `时段${i+1}${part === 'start' ? '开始' : '结束'}时间`;
  return `<div class="time-field">
    <input type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="--:--" value="${escapeHtml(w[part])}" data-index="${i}" data-part="${part}" aria-label="${label}" aria-describedby="time-help">
    <button aria-label="选择${label}" aria-expanded="false" popovertarget="time-menu">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
    </button></div>`;
}
function renderTimes() {
  closeTimeMenu();
  const {windows} = editing.value;
  $('#time-list').innerHTML = windows.map((w, i) => `<div class="time-row">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">${iconPaths.schedule}</svg>
    ${timeField(w,i,'start')}
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-label="至"><path d="M2 8h14m-5-5 5 5-5 5"/></svg>
    ${timeField(w,i,'end')}
    <span class="overnight"></span><span class="duration"></span>
    <button class="remove-time icon-button" data-remove="${i}" aria-label="删除时段${i+1}" ${windows.length === 1 ? 'hidden' : ''}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
    </button>
  </div>`).join('');
  $('#add-time').disabled = windows.length >= 6;
  $('#add-time').textContent = windows.length >= 6 ? '最多 6 段' : '添加时段';
}
function durationLabel({start,end}) {
  if (!PetSettings.isTime(start) || !PetSettings.isTime(end) || start === end) return '';
  const delta = (PetSettings.minute(end) - PetSettings.minute(start) + 1440) % 1440;
  const hours = Math.floor(delta / 60), minutes = delta % 60;
  return [hours && hours + ' 小时', minutes && minutes + ' 分钟'].filter(Boolean).join(' ');
}
function setTime(input, time) {
  const {index, part} = input.dataset;
  const w = editing.value.windows[index];
  w[part] = time;
  if (part === 'end') editing.autoEnd.delete(w);
  if (part === 'start' && editing.autoEnd.has(w) && PetSettings.isTime(time)) {
    w.end = PetSettings.clock((PetSettings.minute(time) + 30) % 1440);
    input.closest('.time-row').querySelector('[data-part=end]').value = w.end;
  }
  checkEditor();
  if (activeTime === input) highlightTime();
}
function closeTimeMenu() {
  if (timeMenu.matches(':popover-open')) timeMenu.hidePopover();
}
timeMenu.onbeforetoggle = event => {
  if (event.newState === 'closed' && activeTime) {
    activeTime.parentElement.classList.remove('active');
    activeTime.nextElementSibling.setAttribute('aria-expanded','false');
    activeTime = null;
  }
};
function showAllMinutes(expanded) {
  $('#hours').parentElement.hidden = $('#minutes').parentElement.hidden = expanded;
  $('#all-minutes').parentElement.hidden = !expanded;
  $('#more-minutes').textContent = expanded ? '返回时分选择' : '全部分钟';
  $('#more-minutes').setAttribute('aria-expanded',String(expanded));
}
$('#more-minutes').onclick = () => showAllMinutes($('#all-minutes').parentElement.hidden);
function highlightTime() {
  const [hour, minute] = activeTime.value.split(':');
  for (const button of timeMenu.querySelectorAll('[data-unit]')) {
    const current = button.dataset.unit === 'hour' ? hour : minute;
    button.setAttribute('aria-pressed',String(button.value === current));
  }
}
function openTimeMenu(input) {
  if (input === activeTime) return;
  closeTimeMenu();
  activeTime = input;
  input.parentElement.classList.add('active');
  input.nextElementSibling.setAttribute('aria-expanded','true');
  showAllMinutes(false);
  highlightTime();
  timeMenu.classList.remove('above');
  timeMenu.showPopover({source:input.nextElementSibling});
  const menu = timeMenu.getBoundingClientRect();
  if (menu.bottom > $('.picker-footer').getBoundingClientRect().top && input.getBoundingClientRect().top > menu.height + 12) {
    timeMenu.classList.add('above');
  }
}
for (const [selector,unit,count,step] of [['#hours','hour',24,1],['#minutes','minute',12,5],['#all-minutes','minute',60,1]]) {
  $(selector).innerHTML = Array.from({length:count}, (_,i) => {
    const n = String(i * step).padStart(2,'0');
    return `<button data-unit="${unit}" value="${n}" aria-label="${n}${unit === 'hour' ? '时' : '分'}">${n}</button>`;
  }).join('');
}
timeMenu.onclick = e => {
  const button = e.target.closest('[data-unit]');
  if (!button || !activeTime) return;
  const input = activeTime;
  const [h,m] = PetSettings.isTime(input.value) ? input.value.split(':') : ['00','00'];
  const hour = button.dataset.unit === 'hour';
  input.value = hour ? button.value + ':' + m : h + ':' + button.value;
  setTime(input,input.value);
  if (!hour) { closeTimeMenu(); input.focus({preventScroll:true}); input.select(); }
};
$('#schedule-editor').addEventListener('scroll',closeTimeMenu);
$('#time-list').addEventListener('focusin', e => {
  if (e.target.matches('input')) e.target.select();
});
$('#time-list').onkeydown = e => {
  const input = e.target;
  if (!input.matches('input')) return;
  if (e.key === 'Tab' || e.key === 'Enter') {
    closeTimeMenu();
    if (e.key === 'Enter') input.blur();
    return;
  }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  const minutes = PetSettings.isTime(input.value) ? PetSettings.minute(input.value) : 0;
  const delta = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 5 : 1);
  input.value = PetSettings.clock((minutes + delta + 1440) % 1440);
  input.select();
  setTime(input,input.value);
};
function renderDays() {
  $('#day-picker').innerHTML = weekdays.map((d,i) => `<label><input type="checkbox" data-day="${d}" ${editing.value.days.includes(d) ? 'checked' : ''} aria-label="星期${'一二三四五六日'[i]}"><span>${'一二三四五六日'[i]}</span></label>`).join('');
}
function candidate() {
  const { f, value } = editing;
  return { ...draft, features: { ...draft.features, [f.id]: { ...value, name: value.name?.trim() || '新定时' } } };
}
function checkEditor(submit = false) {
  const { f, value } = editing;
  let message = '', invalid = [];
  if (value.windows) {
    const {days, windows} = value;
    const index = windows.findIndex(w => !PetSettings.isTime(w.start) || !PetSettings.isTime(w.end) || w.start === w.end);
    if (index >= 0) {
      invalid = [index];
      const {start,end} = windows[index];
      message = PetSettings.isTime(start) && start === end
        ? `时段 ${index+1} 的开始和结束时间不能相同。`
        : `请用 24 小时制补全时段 ${index+1}，例如 09:30。`;
    } else if (!days.length) message = '请至少选择一个重复日期。';
    else if (value.enabled) {
      const clash = PetSettings.conflict(candidate(), f.id);
      if (clash) {
        message = clash.message;
        invalid = [clash.a.index];
        if (clash.b.id === f.id) invalid.push(clash.b.index);
      }
    }
    $('#time-list').querySelectorAll('.time-row').forEach((row,i) => {
      row.classList.toggle('invalid', invalid.includes(i));
      const duration = durationLabel(windows[i]);
      row.querySelector('.duration').textContent = duration;
      row.querySelector('.overnight').textContent = duration && windows[i].end < windows[i].start ? '次日' : '';
      for (const input of row.querySelectorAll('input')) input.setAttribute('aria-invalid', String(invalid.includes(i)));
    });
    for (const b of $('#presets').children) b.setAttribute('aria-pressed', String([...b.dataset.days].sort().join('') === days.join('')));
  }
  if (!message && submit && !value.asset) {
    message = '请先选择或从电脑导入 GIF。';
    showPanel(false);
    $('#import-gif').focus();
  }
  if (!message && submit && !value.name.trim()) {
    message = '请填写卡片名称。';
    startRename();
  }
  $('#editor-error').hidden = !message;
  $('#editor-error').textContent = message;
  $('#use-gif').disabled = importingGif || Boolean(message);
  return !message;
}
const cardName = $('#card-name');
const renameCard = $('#rename-card');
function showCardName() {
  const {value, adding} = editing;
  const name = value.name.trim();
  $('#gif-picker-title').textContent = adding ? '添加定时' : '编辑 · ' + (name || editing.f.name);
  $('#picker-preview-name').textContent = name || '输入卡片名称';
  renameCard.setAttribute('aria-label', name ? '修改卡片名称：' + name : '输入卡片名称');
  cardName.value = name;
  cardName.hidden = true;
  renameCard.hidden = false;
}
function startRename() {
  if (cardName.hidden) cardName.defaultValue = cardName.value;
  renameCard.hidden = true;
  cardName.hidden = false;
  cardName.focus();
  cardName.select();
}
renameCard.onclick = startRename;
cardName.oninput = () => { editing.value.name = cardName.value; checkEditor(); };
cardName.onblur = () => {
  if (!editing) return;
  editing.value.name = cardName.value.trim();
  showCardName();
};
cardName.onkeydown = event => {
  if (event.isComposing || !['Enter','Escape'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Escape') {
    cardName.value = cardName.defaultValue;
    editing.value.name = cardName.value;
    checkEditor();
  }
  cardName.blur();
  renameCard.focus({preventScroll:true});
};
$('#time-list').oninput = $('#time-list').onchange = e => {
  const input = e.target;
  if (!input.matches('input')) return;
  if (e.type === 'input') closeTimeMenu();
  let time = input.value.replace('：',':');
  if (/^\d{4}$/.test(time)) time = time.slice(0,2) + ':' + time.slice(2);
  if (e.type === 'change') time = time.replace(/^(\d):?(\d{2})$/, '0$1:$2');
  if (input.value !== time) input.value = time;
  setTime(input,time);
};
$('#time-list').onclick = e => {
  const field = e.target.closest('.time-field');
  if (field) {
    e.preventDefault();
    const input = field.querySelector('input');
    if (e.target.closest('button') && activeTime === input) return closeTimeMenu();
    if (input !== activeTime) input.select();
    openTimeMenu(input);
    return;
  }
  const remove = e.target.closest('[data-remove]');
  if (!remove) return;
  const index = Number(remove.dataset.remove);
  const [removed] = editing.value.windows.splice(index,1);
  editing.autoEnd.delete(removed);
  renderTimes(); checkEditor();
  $('#time-list input').focus();
};
$('#add-time').onclick = () => {
  const {windows, days} = editing.value;
  const next = PetSettings.suggestWindow(candidate(), days);
  windows.push(next);
  editing.autoEnd.add(next);
  renderTimes(); checkEditor();
  $('.time-row:last-child input').select();
};
$('#day-picker').onchange = () => {
  editing.value.days = [...document.querySelectorAll('[data-day]:checked')].map(el => +el.dataset.day).sort();
  checkEditor();
};
$('#presets').onclick = e => {
  if (!e.target.dataset.days) return;
  editing.value.days = [...e.target.dataset.days].map(Number).sort();
  renderDays(); checkEditor();
};
function askDelete(id) {
  stopPreview();
  const timer = PetSettings.listFeatures(draft).find(f => f.id === id && f.group === 'schedule');
  if (!timer) return;
  const rule = draft.features[id];
  $('#toast').hidden = true;
  $('#delete-title').textContent = `删除「${timer.name}」？`;
  $('#delete-description').textContent = dayLabel(rule.days) + ' · ' + orderedWindows(rule).map(windowLabel).join('、');
  $('#delete-dialog').dataset.timer = id;
  $('#delete-dialog').showModal();
}
$('#delete-timer').onclick = () => askDelete(editing.f.id);
$('#keep-timer').onclick = () => $('#delete-dialog').close();
$('#confirm-delete').onclick = () => {
  const id = $('#delete-dialog').dataset.timer;
  const card = $(`[data-feature="${id}"]`);
  const neighbor = card.nextElementSibling || card.previousElementSibling;
  $('#delete-dialog').close();
  if (editing) closeGifPicker();
  PetSettings.removeSchedule(draft, id);
  render();
  const next = neighbor ? $(`[data-edit="${neighbor.dataset.feature}"]`) : $('#add-schedule');
  next.focus({preventScroll:true});
  toast(isDirty() ? '已移除定时，点击「保存修改」同步到桌面。' : '已移除定时。');
};
const library = $('#gif-library');
const folderMenu = $('#folder-menu');
const renameDialog = $('#rename-item-dialog');
const nameInput = $('#item-name');
let menuTile;
let dragAssets = [];
const selectedAssets = new Set();
let selectionAnchor;
const folderTile = name => [...library.querySelectorAll('[data-folder]')].find(tile => tile.dataset.folder === name);

function openFolder(folder) {
  if (importingGif) return;
  editing.folder = folder;
  $('#gif-search').value = '';
  renderGifLibrary();
  library.scrollTop = 0;
  (folder ? $('#back-folder') : $('#new-folder')).focus({preventScroll:true});
}
$('#back-folder').onclick = () => openFolder(undefined);

$('#new-folder').onclick = () => {
  if (!editing || editing.folder || importingGif) return;
  let name = '新建文件夹';
  for (let n = 2; editing.folders.includes(name); n++) name = '新建文件夹 ' + n;
  editing.folders.push(name);
  $('#gif-search').value = '';
  renderGifLibrary();
  folderTile(name).focus();
};

function renderGifLibrary() {
  stopPreview();
  folderMenu.hidePopover();
  selectedAssets.clear();
  selectionAnchor = undefined;
  const folder = editing.folder;
  const query = $('#gif-search').value.trim().toLowerCase();
  if (!folder && assetMetadata(pickerAsset) && !assetMetadata(pickerAsset).folder) {
    selectedAssets.add(pickerAsset);
    selectionAnchor = pickerAsset;
  }
  $('#back-folder').hidden = $('#folder-title').hidden = !folder;
  $('#folder-title').textContent = $('#folder-title').title = folder || '';
  $('#new-folder').hidden = Boolean(folder);
  $('#gif-search').placeholder = folder ? '搜索 GIF' : '搜索 GIF 或文件夹';
  library.replaceChildren();
  if (!folder) {
    for (const name of editing.folders) {
      if (query && !name.toLowerCase().includes(query) && !availableAssets().some(id => {
        const item = assetMetadata(id);
        return item.folder === name && item.name.toLowerCase().includes(query);
      })) continue;
      const tile = document.createElement('button');
      tile.className = 'folder-tile';
      tile.dataset.folder = name;
      tile.title = name;
      tile.setAttribute('aria-label', '打开文件夹 ' + name);
      tile.innerHTML = '<span class="folder-shape" aria-hidden="true"></span><strong></strong>';
      tile.querySelector('strong').textContent = name;
      tile.onclick = () => openFolder(name);
      library.append(tile);
    }
  }
  for (const asset of availableAssets()) {
    const item = assetMetadata(asset);
    if (item.folder !== folder || !item.name.toLowerCase().includes(query)) continue;
    const name = escapeHtml(item.name);
    const tile = document.createElement('button');
    tile.className = 'gif-option';
    tile.draggable = !folder;
    tile.dataset.asset = asset;
    tile.setAttribute('aria-pressed', String(asset === pickerAsset));
    tile.setAttribute('aria-label', '选择' + item.name);
    tile.innerHTML = `<span class="gif-option-image"><canvas data-gif="${asset}" aria-hidden="true"></canvas></span><strong title="${name}">${name}</strong><span class="gif-selected-label">已选</span>`;
    library.append(tile);
  }
  const empty = $('#gif-empty');
  empty.hidden = Boolean(library.querySelector('button[data-folder], button[data-asset]'));
  empty.textContent = query ? '没有找到匹配的素材' : '从电脑导入 GIF 后，就可以在这里选择。';
  prepareLibrary();
}
$('#gif-library').onclick = event => {
  const button = event.target.closest('button[data-asset]');
  if (!button || importingGif) return;
  const id = button.dataset.asset;
  if (!editing.folder && (event.metaKey || event.ctrlKey || event.shiftKey)) {
    const visible = [...library.querySelectorAll('[data-asset]')].map(item => item.dataset.asset);
    if (event.shiftKey && visible.includes(selectionAnchor)) {
      const start = visible.indexOf(selectionAnchor), end = visible.indexOf(id);
      for (const key of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) selectedAssets.add(key);
    } else {
      if (selectedAssets.has(id)) selectedAssets.delete(id);
      else selectedAssets.add(id);
      selectionAnchor = id;
    }
    for (const item of library.querySelectorAll('[data-asset]')) {
      item.toggleAttribute('data-selected', selectedAssets.has(item.dataset.asset));
    }
    return;
  }
  selectedAssets.clear();
  selectedAssets.add(id);
  selectionAnchor = id;
  for (const item of library.querySelectorAll('[data-selected]')) item.removeAttribute('data-selected');
  pickerAsset = editing.value[editing.slot] = id;
  library.querySelectorAll('[aria-pressed]').forEach(option =>
    option.setAttribute('aria-pressed', String(option === button)));
  updatePickerPreview();
  checkEditor();
};
library.oncontextmenu = event => {
  const tile = event.target.closest('button[data-asset], button[data-folder]');
  if (tile) showFolderMenu(event, tile);
};
library.onkeydown = event => {
  const tile = event.target.closest('button[data-asset], button[data-folder]');
  if (!tile || importingGif) return;
  if (event.key === 'F2') {
    event.preventDefault();
    editItemName(tile);
  } else if (['Delete', 'Backspace'].includes(event.key)) {
    event.preventDefault();
    askRemoveItem(tile);
  }
};

function showFolderMenu(event, tile) {
  event.preventDefault();
  if (importingGif) return;
  menuTile = tile;
  folderMenu.setAttribute('aria-label', tile.dataset.asset ? 'GIF 操作' : '文件夹操作');
  folderMenu.showPopover();
  const box = tile.getBoundingClientRect();
  const x = event.clientX || box.left;
  const y = event.clientY || box.bottom;
  folderMenu.style.left = Math.max(8, Math.min(x, innerWidth - folderMenu.offsetWidth - 8)) + 'px';
  folderMenu.style.top = Math.max(8, Math.min(y, innerHeight - folderMenu.offsetHeight - 8)) + 'px';
  $('#rename-folder').focus({preventScroll:true});
}
// On macOS the context menu opens on mouse-down. Dismiss on the next press
// so releasing the right mouse button leaves the menu available.
function dismissItemMenu(event) {
  if (folderMenu.matches(':popover-open') && !folderMenu.contains(event.target)) folderMenu.hidePopover();
}
document.addEventListener('pointerdown', dismissItemMenu, true);
document.addEventListener('focusin', dismissItemMenu);
folderMenu.onkeydown = event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    folderMenu.hidePopover();
    menuTile.focus({preventScroll:true});
    return;
  }
  if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  (document.activeElement === $('#rename-folder') ? $('#delete-folder') : $('#rename-folder')).focus();
};
$('#rename-folder').onclick = () => editItemName(menuTile);
function editItemName(tile) {
  menuTile = tile;
  folderMenu.hidePopover();
  const {asset, folder} = tile.dataset;
  $('#rename-item-title').textContent = asset ? '重命名 GIF' : '重命名文件夹';
  nameInput.value = asset ? editing.assets[asset].name : folder;
  nameInput.maxLength = asset ? 160 : 32;
  nameInput.setCustomValidity('');
  renameDialog.showModal();
  nameInput.focus();
  nameInput.select();
}
$('#cancel-item-name').onclick = () => renameDialog.close();
nameInput.oninput = () => nameInput.setCustomValidity('');
$('#rename-item-form').onsubmit = event => {
  event.preventDefault();
  const {asset, folder} = menuTile.dataset;
  let name = nameInput.value.trim();
  try {
    if (asset) {
      if (!name) throw new Error('请输入 GIF 名称。');
      editing.assets[asset].name = name;
    } else {
      name = PetSettings.folderName(name, editing.folders.filter(item => item !== folder));
      editing.folders[editing.folders.indexOf(folder)] = name;
      for (const item of Object.values(editing.assets)) {
        if (item.folder === folder) item.folder = name;
      }
    }
  } catch (error) {
    nameInput.setCustomValidity(error.message);
    nameInput.reportValidity();
    return;
  }
  renameDialog.close();
  renderGifLibrary();
  updatePickerPreview();
  const tile = asset ? library.querySelector('[data-asset="' + asset + '"]') : folderTile(name);
  (tile || $('#gif-search')).focus({preventScroll:true});
};

function askRemoveItem(tile) {
  menuTile = tile;
  folderMenu.hidePopover();
  const {asset, folder} = tile.dataset;
  const action = asset ? '删除 GIF' : '删除文件夹';
  $('#confirm-folder-delete').textContent = action;
  $('#delete-folder-title').textContent = action + '「' + (asset ? editing.assets[asset].name : folder) + '」？';
  if (asset) {
    $('#delete-folder-note').textContent = '从素材库移除这张 GIF。已使用它的卡片会恢复默认动画，电脑上的原文件会保留。';
  } else {
    const count = Object.values(editing.assets).filter(item => item.folder === folder).length;
    $('#delete-folder-note').textContent = count ? '里面的 ' + count + ' 个 GIF 会移回顶层，已选动画会保留。' : '此文件夹为空。';
  }
  $('#delete-folder-dialog').showModal();
}
$('#delete-folder').onclick = () => askRemoveItem(menuTile);
$('#keep-folder').onclick = () => $('#delete-folder-dialog').close();

const defaultAnimations = defaults().features;
// Custom timers have no catalog animation of their own.
function replaceRemovedGif(value, id, removedAsset, previous) {
  for (const slot of ['asset', 'secondAsset']) {
    if (value[slot] !== removedAsset) continue;
    const prior = previous?.[slot];
    const canRestore = prior && prior !== removedAsset && (PetSettings.assets.includes(prior) || editing.assets[prior]);
    value[slot] = canRestore ? prior : defaultAnimations[id]?.[slot] ?? (editing.adding && id === editing.f.id ? '' : defaultAnimations.default.asset);
  }
}
$('#confirm-folder-delete').onclick = () => {
  const {asset, folder} = menuTile.dataset;
  if (asset) {
    delete editing.assets[asset];
    replaceRemovedGif(editing.value, editing.f.id, asset, draft.features[editing.f.id]);
    pickerAsset = editing.value[editing.slot];
  } else {
    editing.folders = editing.folders.filter(name => name !== folder);
    for (const item of Object.values(editing.assets)) {
      if (item.folder === folder) delete item.folder;
    }
  }
  $('#delete-folder-dialog').close();
  renderGifLibrary();
  updatePickerPreview();
  checkEditor();
  $('#gif-search').focus({preventScroll:true});
};

function endGifDrag() {
  dragAssets = [];
  for (const item of library.querySelectorAll('[data-drop],[data-dragging]')) {
    item.removeAttribute('data-drop');
    item.removeAttribute('data-dragging');
  }
}
library.ondragstart = event => {
  const tile = event.target.closest('[data-asset]');
  if (!tile || editing.folder || importingGif) {
    event.preventDefault();
    return;
  }
  const id = tile.dataset.asset;
  dragAssets = selectedAssets.has(id) ? [...selectedAssets] : [id];
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('application/x-line-puppy-gif', 'move');
  for (const item of library.querySelectorAll('[data-asset]')) {
    item.toggleAttribute('data-dragging', dragAssets.includes(item.dataset.asset));
  }
};
library.ondragover = event => {
  const target = event.target.closest('button[data-folder]');
  if (!target || !dragAssets.length) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  for (const item of library.querySelectorAll('[data-folder]')) item.toggleAttribute('data-drop', item === target);
};
library.ondragleave = event => {
  const target = event.target.closest('button[data-folder]');
  if (target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) target.removeAttribute('data-drop');
};
library.ondrop = event => {
  const target = event.target.closest('button[data-folder]');
  if (!target || !dragAssets.length) return;
  event.preventDefault();
  const name = target.dataset.folder;
  for (const id of dragAssets) editing.assets[id].folder = name;
  endGifDrag();
  renderGifLibrary();
  folderTile(name)?.focus({preventScroll:true});
};
library.ondragend = endGifDrag;
function updatePickerPreview() {
  const pair = $('#music-previews');
  const music = editing.f.id === 'music';
  pair.hidden = !music;
  $('.picker-preview-stage').hidden = music;
  $('#picker-preview-file').hidden = music;
  if (music) {
    for (const button of pair.children) {
      const slot = button.dataset.slot;
      const asset = editing.value[slot];
      const active = editing.slot === slot;
      button.setAttribute('aria-pressed', String(active));
      if (button.dataset.gif === asset) {
        const label = button.querySelector('span');
        if (assetMetadata(asset)) label.textContent = label.title = assetMetadata(asset).name;
        continue;
      }
      button.dataset.gif = asset;
      const image = new Image();
      image.alt = '';
      const label = document.createElement('span');
      label.textContent = assetMetadata(asset)?.name || (slot === 'asset' ? '第一张动画' : '第二张动画');
      label.title = label.textContent;
      button.replaceChildren(image, label);
      loopGif(image, asset, true);
    }
    return;
  }
  if (!pickerAsset) {
    $('.picker-preview-stage').textContent = '请选择 GIF';
    $('#picker-preview-file').textContent = '';
    return;
  }
  const image = new Image();
  image.id = 'picker-preview-image';
  image.alt = '';
  $('.picker-preview-stage').replaceChildren(image);
  if (editing.f.id === 'typing') addTypingPreview(image.parentElement, pickerAsset);
  loopGif(image, pickerAsset, true);
  $('.picker-preview').scrollTop = 0;
  const imported = assetMetadata(pickerAsset);
  $('#picker-preview-file').textContent = imported ? imported.name : '';
}

$('#music-previews').onclick = event => {
  const button = event.target.closest('[data-slot]');
  if (!button || importingGif) return;
  editing.slot = button.dataset.slot;
  pickerAsset = editing.value[editing.slot];
  $('#gif-search').value = '';
  editing.folder = assetMetadata(pickerAsset)?.folder;
  renderGifLibrary();
  updatePickerPreview();
  $('#gif-library [aria-pressed=true]')?.scrollIntoView({block:'nearest'});
};
$('#gif-search').addEventListener('input', renderGifLibrary);
$('#close-gif-picker').addEventListener('click', closeGifPicker);
$('#cancel-gif-picker').addEventListener('click', closeGifPicker);
function closeGifPicker() {
  closeTimeMenu();
  stopPreview();
  folderMenu.hidePopover();
  endGifDrag();
  $('#gif-picker').close();
  $('.picker-preview-stage').replaceChildren();
  for (const button of $('#music-previews').children) {
    button.replaceChildren();
    delete button.dataset.gif;
  }
  editing = null; library.replaceChildren(); menuTile = null; prepareLibrary();
  if (pickerReturnFocus?.isConnected) pickerReturnFocus.focus({preventScroll:true});
}
$('#gif-picker').addEventListener('cancel', event => {
  event.preventDefault();
  if (!importingGif) closeGifPicker();
});
$('#import-gif').onclick = () => importGif(editing.folder);
async function importGif(folder) {
  if (importingGif) return;
  if (availableAssets().length >= 100) { $('#gif-import-error').textContent = '本地 GIF 最多保留 100 个。'; $('#gif-import-error').hidden = false; return; }
  importingGif = true;
  $('#new-folder').disabled = true;
  for (const selector of ['#import-gif', '#close-gif-picker', '#cancel-gif-picker', '#use-gif']) $(selector).disabled = true;
  $('#import-gif').textContent = '正在选择…'; $('#gif-import-error').hidden = true;
  try {
    const imported = await petConsole.importGif(100 - availableAssets().length, folder);
    if (imported) {
      customAssetBaseUrl = imported.assetBaseUrl;
      // Merge only the new files into the saved state. Other edits remain pending.
      const saved = JSON.parse(baseline);
      for (const {asset, metadata} of imported.files) {
        saved.customAssets[asset] = metadata;
        draft.customAssets[asset] = { ...metadata };
        if (!draft.gifFolders.includes(metadata.folder)) delete draft.customAssets[asset].folder;
        editing.assets[asset] = folder ? { ...metadata, folder } : { ...metadata };
      }
      baseline = JSON.stringify(saved);
      refreshState();
      pickerAsset = editing.value[editing.slot] = imported.files[0].asset;
      $('#gif-search').value = '';
      renderGifLibrary(); updatePickerPreview();
      $('#gif-library [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    }
  } catch (error) { $('#gif-import-error').textContent = error.message; $('#gif-import-error').hidden = false; }
  finally {
    importingGif = false;
    $('#new-folder').disabled = false;
    for (const selector of ['#import-gif', '#close-gif-picker', '#cancel-gif-picker', '#use-gif']) $(selector).disabled = false;
    checkEditor();
    $('#import-gif').textContent = '从电脑导入 GIF';
    $('#import-gif').focus({preventScroll:true});
  }
}
$('#use-gif').addEventListener('click', () => {
  if (!editing || importingGif || !checkEditor(true)) return;
  const { f, value, adding } = editing;
  draft.gifFolders = editing.folders;
  const removedAssets = Object.keys(draft.customAssets).filter(id => !editing.assets[id]);
  for (const removed of removedAssets) {
    for (const [id, feature] of Object.entries(draft.features)) {
      if (id !== f.id) replaceRemovedGif(feature, id, removed);
    }
  }
  draft.customAssets = editing.assets;
  value.name = value.name.trim();
  if (!f.custom && value.name === features.find(item => item.id === f.id).name) delete value.name;
  draft.features[f.id] = value;
  closeGifPicker(); render();
  const button = $(`[data-edit="${f.id}"]`);
  if (adding || value.windows) button.closest('article').scrollIntoView({block:'nearest'});
  button.focus({preventScroll:true});
});

$('#save').addEventListener('click', async () => {
  try {
    const next = validate(draft);
    const clash = PetSettings.conflict(next);
    if (clash) {
      currentGroup = 'schedule'; render(); $('.catalog').scrollTop = 0;
      toast(clash.message); return;
    }
    const snapshot = JSON.stringify(draft);
    saving = true; refreshState();
    const saved = await petConsole.save(next);
    if (JSON.stringify(draft) === snapshot) draft = saved;
    baseline = JSON.stringify(saved);
    render(); toast('已保存，小狗的设置已更新');
  } catch (error) { toast(error.message); }
  finally { saving = false; refreshState(); }
});
$('#restore').addEventListener('click', () => {
  const name = groups.find(group => group.id === currentGroup).name;
  $('#reset-title').textContent = `恢复${name}默认设置？`;
  $('#reset-description').textContent = currentGroup === 'schedule'
    ? '定时互动将恢复默认，新增的定时会被移除。其他栏目的设置不受影响。恢复后会立即保存。'
    : `${name}将恢复默认，其他栏目的设置不受影响。恢复后会立即保存。`;
  $('#reset-dialog').showModal();
});
$('#cancel-reset').addEventListener('click', () => $('#reset-dialog').close());
$('#confirm-reset').addEventListener('click', async () => {
  if (saving) return;
  const group = currentGroup;
  try {
    saving = true; $('#confirm-reset').disabled = true; refreshState();
    const next = PetSettings.resetGroup(JSON.parse(baseline), group);
    const saved = await petConsole.save(next);
    PetSettings.resetGroup(draft, group);
    draft = validate(draft);
    baseline = JSON.stringify(saved);
    render(); $('#reset-dialog').close();
    toast(`已恢复${groups.find(item => item.id === group).name}默认设置`);
  } catch (error) { toast(error.message); }
  finally { saving = false; $('#confirm-reset').disabled = false; refreshState(); }
});
$('#toggle-pet').addEventListener('click', async () => { try { runtime.petVisible = await petConsole.togglePet(); renderPetVisibility(); } catch (error) { toast(error.message); } });
function renderPetVisibility() { $('#toggle-pet').textContent = runtime.petVisible ? '暂时隐藏小狗' : '显示桌面小狗'; $('.presence').innerHTML = `<i></i> ${runtime.petVisible ? '桌面陪伴中' : '小狗暂时隐藏'}`; $('.presence').classList.toggle('paused', !runtime.petVisible); }

const checkButton = $('#check-update'), updateDialog = createUpdateDialog();
function updateButton(label = '检查更新', busy = false) {
  checkButton.disabled = busy;
  checkButton.textContent = label;
}
function presentUpdate(update) {
  if (update.ready || update.progress !== null) {
    showInstallProgress(updateDialog, update.progress ?? 95);
    if (update.ready) installReadyUpdate();
    return;
  }
  // Keep the user's current edit open and wait until the modal is closed.
  const open = $('dialog[open]');
  if (open && (open !== updateDialog || open.classList.contains('greeting'))) {
    open.addEventListener('close', () => presentUpdate(update), { once: true });
    return;
  }
  renderUpdateDialog(updateDialog, update, runtime.version);
  updateDialog.onclose = () => {
    petConsole.dismissUpdate(update.name);
  };
  $('#download-update').onclick = async () => {
    if (isDirty() || saving) {
      updateDialog.close();
      toast('请先保存修改，再更新。');
      return;
    }
    showInstallProgress(updateDialog, 0);
    updateButton('正在安装…', true);
    try {
      const result = await petConsole.downloadUpdate(update.name);
      if (result.error) { updateDialog.close(); updateButton(); toast(result.error); }
    } catch {
      updateDialog.close();
      updateButton();
      toast('下载失败，请稍后重试。');
    }
  };
  if (!updateDialog.open) updateDialog.showModal();
}
let pendingNotice;
function presentNotice(notice) {
  pendingNotice = notice;
  if (!notice) {
    if (updateDialog.classList.contains('greeting')) updateDialog.close();
    return;
  }
  const open = $('dialog[open]');
  if (open) {
    if (open === updateDialog && open.classList.contains('greeting')) return;
    open.addEventListener('close', () => {
      if (pendingNotice === notice) presentNotice(notice);
    }, { once: true });
    return;
  }
  renderGreeting(updateDialog, notice);
  updateDialog.onclose = null;
  updateDialog.oncancel = event => event.preventDefault();
  $('#download-update').onclick = () => {
    petConsole.dismissNotice(notice.revision);
    updateDialog.close();
  };
  updateDialog.showModal();
}
checkButton.onclick = async () => {
  updateButton('检查中…', true);
  try {
    const result = await petConsole.checkUpdates();
    updateButton();
    if (result.error) toast(result.error);
    else if (result.update) presentUpdate(result.update);
    else toast(`原作者仓库暂无适用于本机且高于 v${runtime.version} 的安装包。`);
  } catch {
    updateButton();
    toast('暂时无法检查更新，请稍后重试。');
  }
};
function installReadyUpdate() {
  petConsole.installUpdate().catch(() => {
    updateDialog.close();
    updateButton();
    toast('安装未启动，请稍后重试。');
  });
}
function setupUpdates() {
  updateButton();
  petConsole.onUpdate(presentUpdate);
  petConsole.onNotice(presentNotice);
  petConsole.onUpdateInstalled(version => {
    renderUpdateDialog(updateDialog, { version }, runtime.version);
    showInstallProgress(updateDialog, 100);
    setTimeout(() => updateDialog.close(), 600);
  });
  petConsole.onDownloadProgress(percent => showInstallProgress(updateDialog, percent));
  petConsole.onDownloadFinished(ok => {
    if (ok === 'ready') return installReadyUpdate();
    updateDialog.close();
    updateButton();
    if (!ok) toast('更新失败，请稍后重试。');
  });
  if (runtime.update) presentUpdate(runtime.update);
  if (runtime.notice) presentNotice(runtime.notice);
}
window.addEventListener('beforeunload', event => { if (isDirty() || (editing && ($('#rename-item-dialog').open || editing.original !== JSON.stringify(editing.value) || JSON.stringify(editing.folders) !== JSON.stringify(draft.gifFolders) || JSON.stringify(editing.assets) !== JSON.stringify(draft.customAssets)))) { event.preventDefault(); event.returnValue = ''; } });
(async () => {
  try {
    if (!window.petConsole) throw new Error('请从桌面客户端打开控制台。');
    const data = await petConsole.load(); draft = validate(data.settings); runtime = data.runtime; customAssetBaseUrl = data.assetBaseUrl || ""; baseline = JSON.stringify(draft);
    $('.app-shell').dataset.platform = runtime.platform;
    $('#version').textContent = `${runtime.platform === 'darwin' ? 'macOS' : runtime.platform === 'win32' ? 'Windows' : '桌面'} · v${runtime.version}`;
    render(); renderPetVisibility();
    setupUpdates();
    petConsole.onMusicAvailable(available => {
      runtime.musicAvailable = available;
      if (currentGroup === 'software') renderNotices();
    });
    petConsole.onSettings(value => { if (!isDirty() && !saving) { draft = value; baseline = JSON.stringify(draft); render(); } });
  } catch (error) { $('#save-state').textContent = '连接失败'; $('#notice').textContent = `${error.message} 请关闭窗口后重新打开。`; $('#notice').hidden = false; }
})();
