const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("linePuppyWindow", {
  getSettings() { return ipcRenderer.invoke("settings:get"); },
  onSettings(callback) {
    const listener = (_event, config) => callback(config);
    ipcRenderer.on("settings:changed", listener);
    return () => ipcRenderer.removeListener("settings:changed", listener);
  },
  openConsole() { return ipcRenderer.invoke("console:open"); },
  persistScale(scale) { return ipcRenderer.invoke("pet:scale", scale); },
  moveTo(point) {
    return ipcRenderer.invoke("pet-window:move-to", point);
  },
  startDrag() {
    return ipcRenderer.invoke("pet-window:start-drag");
  },
  endDrag() {
    return ipcRenderer.invoke("pet-window:end-drag");
  },
  setIgnoreMouseEvents(ignore) {
    ipcRenderer.send("pet-window:set-ignore-mouse-events", ignore);
  },
  resize(size) {
    return ipcRenderer.invoke("pet-window:resize", size);
  },
  close() {
    return ipcRenderer.invoke("pet-window:close");
  },
  onTaskComplete(callback) {
    if (typeof callback !== "function") return () => {};

    const listener = () => callback();
    ipcRenderer.on("pet:task-complete", listener);

    return () => {
      ipcRenderer.removeListener("pet:task-complete", listener);
    };
  },
  onScroll(callback) {
    if (typeof callback !== "function") return () => {};
    const listener = () => callback();
    ipcRenderer.on("pet:scroll", listener);
    return () => ipcRenderer.removeListener("pet:scroll", listener);
  },
  onMusicState(callback) {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("pet:music-state", listener);
    return () => ipcRenderer.removeListener("pet:music-state", listener);
  },
  setKeycapAnchor(anchor) {
    if (process.platform === "darwin" || process.platform === "win32") ipcRenderer.send("pet:keycap-anchor", anchor);
  },
  typingReady() { ipcRenderer.send("pet:typing-ready"); },
  onKeyboardEffect(callback) {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, action) => callback(action);
    ipcRenderer.on("pet:keyboard-effect", listener);
    return () => ipcRenderer.removeListener("pet:keyboard-effect", listener);
  },
});
