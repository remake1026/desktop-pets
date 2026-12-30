const { contextBridge, ipcRenderer } = require('electron');
function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
contextBridge.exposeInMainWorld('petConsole', {
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  dismissUpdate: name => ipcRenderer.send('updates:dismiss', name),
  downloadUpdate: name => ipcRenderer.invoke('updates:download', name),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateInstalled: callback => subscribe('updates:installed', callback),
  onUpdate: callback => subscribe('updates:available', callback),
  onNotice: callback => subscribe('notices:changed', callback),
  dismissNotice: revision => ipcRenderer.send('notices:dismiss', revision),
  onDownloadProgress: callback => subscribe('updates:progress', callback),
  onDownloadFinished: callback => subscribe('updates:finished', callback),
  async importGif(remaining, folder) {
    try { return await ipcRenderer.invoke('gif:import', remaining, folder); }
    catch (error) { throw new Error(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')); }
  },
  load: () => ipcRenderer.invoke('settings:get'),
  save: value => ipcRenderer.invoke('settings:save', value),
  reset: () => ipcRenderer.invoke('settings:reset'),
  startup: value => ipcRenderer.invoke('console:startup', value),
  togglePet: () => ipcRenderer.invoke('console:toggle-pet'),
  revealSettings: () => ipcRenderer.invoke('console:reveal-settings'),
  onMusicAvailable: callback => subscribe('music:available', callback),
  onSettings: callback => subscribe('settings:changed', callback),
});

// Update just the stylesheet. Keep open dialogs, focus, drafts and event handlers intact.
ipcRenderer.on('ui:style', (_event, css) => {
  const style = document.getElementById('published-ui');
  if (style && typeof css === 'string' && style.textContent !== css) style.textContent = css;
});
