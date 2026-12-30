// The client and the developer preview share the same dialog and release-note formatting.
const updateLogo = new URL('assets/brand-puppies.png', document.currentScript.src).href;
function createUpdateDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'update-dialog';
  dialog.setAttribute('aria-labelledby', 'update-title');
  dialog.setAttribute('aria-describedby', 'update-info');
  dialog.innerHTML = `
    <div class="update-heading">
      <img alt="">
      <div><h2 id="update-title"></h2><span id="update-current"></span></div>
    </div>
    <div id="update-info" hidden>
      <div class="update-progress-label"><span>正在安装</span><output id="update-percent"></output></div>
      <progress id="update-progress" max="100" value="0" aria-label="安装进度"></progress>
    </div>
    <ul id="update-notes" hidden></ul>
    <div class="dialog-actions">
      <button id="update-later" class="secondary" autofocus>稍后再说</button>
      <button id="download-update" class="primary">立即更新</button>
    </div>`;
  dialog.querySelector('img').src = updateLogo;
  document.body.append(dialog);
  dialog.querySelector('#update-later').onclick = () => dialog.close();
  return dialog;
}

function renderUpdateDialog(dialog, update, currentVersion) {
  dialog.classList.remove('greeting');
  dialog.querySelector('#update-later').hidden = false;
  const field = id => dialog.querySelector('#' + id);
  const original = update.kind === 'original';
  field('update-title').textContent = (original ? '原版线条小狗' : '发现新版本') + ' v' + update.version;
  field('update-current').textContent = '当前版本 v' + currentVersion;
  field('update-info').hidden = true;
  dialog.querySelector('.update-heading').hidden = false;
  dialog.querySelector('.dialog-actions').hidden = false;
  dialog.oncancel = null;
  const notes = field('update-notes');
  notes.replaceChildren();
  for (const line of (update.notes || '').split(/\r?\n/)) {
    const text = line.trim().replace(/^(?:[-*+]\s+|[•·●]\s*|\d+[、.)]\s+)/, '').trim();
    if (!text) continue;
    const item = document.createElement('li');
    item.textContent = text;
    notes.append(item);
  }
  notes.hidden = !notes.childElementCount;
  notes.scrollTop = 0;
  field('download-update').textContent = original ? '下载原版' : '立即更新';
}

function renderGreeting(dialog, notice) {
  dialog.classList.add('greeting');
  dialog.querySelector('#update-info').hidden = true;
  dialog.querySelector('.update-heading').hidden = false;
  dialog.querySelector('.dialog-actions').hidden = false;
  dialog.querySelector('#update-title').textContent = notice.title;
  dialog.querySelector('#update-notes').textContent = notice.text;
  dialog.querySelector('#update-notes').hidden = false;
  dialog.querySelector('#update-later').hidden = true;
  const button = dialog.querySelector('#download-update');
  button.textContent = '知道了';
  button.onclick = () => dialog.close();
}

function showInstallProgress(dialog, percent) {
  dialog.querySelector('.update-heading').hidden = true;
  dialog.querySelector('#update-info').hidden = false;
  dialog.querySelector('#update-notes').hidden = true;
  dialog.querySelector('.dialog-actions').hidden = true;
  dialog.querySelector('#update-progress').value = percent;
  dialog.querySelector('#update-percent').textContent = percent + '%';
  dialog.oncancel = event => event.preventDefault();
  if (!dialog.open) dialog.showModal();
}
