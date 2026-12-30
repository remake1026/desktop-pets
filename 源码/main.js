const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, dialog, globalShortcut, net, session, shell, Notification } = require("electron");
const fs = require("fs");
const path = require("path");
const Settings = require("./settings");
const Updates = require("./updates");
const { createChannel } = require("./ui-channel");
let uiChannel;
let notices;
const appVersion = require("./package.json").version;
const { readGifDuration } = require("./gif");
const { randomUUID } = require("crypto");
const { pathToFileURL } = require("url");
function customGifDirectory() { return path.join(app.getPath("userData"), "gifs"); }
function customGifBaseUrl() { return pathToFileURL(customGifDirectory() + path.sep).href; }
const { spawn } = require("child_process");
const { createInterface } = require("readline");

const isDemo = !app.isPackaged && process.argv.includes("--demo");
if (isDemo) {
  app.setName("线条小狗 Demo");
  const demoData = path.join(__dirname, "..", ".demo-data");
  fs.mkdirSync(demoData, { recursive: true });
  app.setPath("userData", demoData);
}

const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
const startupEntryName = "Line Puppy Studio";
const windowsAppId = app.isPackaged ? "local.line-puppy.studio" : "local.line-puppy.studio.source";
const windowsIcon = path.join(__dirname, "assets", "tray-icon.ico");

if (isWindows) {
  app.setAppUserModelId(windowsAppId);
}

let petWindow = null;
let consoleWindow = null;
let settings = Settings.defaults();
let settingsLoadError = "";
let quitting = false;
if (process.env.LINE_PUPPY_USER_DATA) app.setPath("userData", process.env.LINE_PUPPY_USER_DATA);

function readSettings() {
  const file = path.join(app.getPath("userData"), "settings.json");
  try { settings = Settings.validate(JSON.parse(fs.readFileSync(file, "utf8"))); }
  catch (error) {
    if (error.code !== "ENOENT") settingsLoadError = "本地设置无法读取，暂时使用默认设置。原文件已保留；保存前可在设置目录中备份。";
  }
}
function persistSettings(next, { libraryOnly = false } = {}) {
  const validated = Settings.validate(next);
  for (const id of Object.keys(validated.customAssets)) {
    if (!fs.existsSync(path.join(customGifDirectory(), id))) throw new Error('自定义 GIF 文件找不到了，请重新选择后再保存。');
  }
  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  if (settingsLoadError && fs.existsSync(file)) fs.copyFileSync(file, `${file}.backup-${Date.now()}`);
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(validated, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, file);
  // Only remove managed copies once the new settings have been committed.
  for (const id of Object.keys(settings.customAssets)) {
    if (!validated.customAssets[id]) {
      fs.rm(path.join(customGifDirectory(), id), { force: true }, error => {
        if (error) console.error("清理已删除的 GIF 副本失败", error);
      });
    }
  }
  settings = validated;
  settingsLoadError = "";
  // Importing a library item must not overwrite a draft or restart desktop animations.
  if (libraryOnly) return settings;
  applyWindowSettings();
  for (const win of [petWindow, consoleWindow]) if (win && !win.isDestroyed()) win.webContents.send("settings:changed", settings);
  if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send("pet:music-state", musicState);
  return settings;
}
function applyWindowSettings() {
  if (!petWindow || petWindow.isDestroyed()) return;
  petWindow.setAlwaysOnTop(settings.general.alwaysOnTop, "screen-saver");
  petWindow.setOpacity(settings.general.opacity);
  syncKeycapPanel();
}
function createConsoleWindow() {
  if (consoleWindow && !consoleWindow.isDestroyed()) {
    if (consoleWindow.isMinimized()) consoleWindow.restore();
    consoleWindow.show(); consoleWindow.focus();
    if (isMac) app.focus({ steal: true });
    return;
  }
  consoleWindow = new BrowserWindow({
    width: 1200, height: 820, minWidth: 940, minHeight: 640, title: isDemo ? "小狗控制台 · Demo" : "小狗控制台",
    backgroundColor: "#f8f7f3", show: false, autoHideMenuBar: true,
    ...(isWindows ? { icon: windowsIcon, titleBarStyle: "hidden", titleBarOverlay: { color: "#ffffff", symbolColor: "#565656", height: 30 } } : {}),
    ...(isMac ? { titleBarStyle: "hiddenInset" } : {}),
    webPreferences: { preload: path.join(__dirname, "console-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Set the Windows taskbar button identity and icon explicitly.
  if (isWindows) consoleWindow.setAppDetails({ appId: windowsAppId, appIconPath: app.isPackaged ? process.execPath : windowsIcon });
  if (isWindows) {
    consoleWindow.on("page-title-updated", event => event.preventDefault());
    consoleWindow.setThumbnailToolTip("小狗控制台");
  }
  consoleWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  consoleWindow.webContents.on("will-navigate", e => e.preventDefault());
  consoleWindow.webContents.on("will-prevent-unload", event => {
    const choice = dialog.showMessageBoxSync(consoleWindow, { type: "question", buttons: ["继续编辑", "放弃修改并关闭"], defaultId: 0, cancelId: 0, message: "还有未保存的修改", detail: "关闭后，未保存的设置会丢失。" });
    if (choice === 1) event.preventDefault();
    else {
      quitting = false;
      installRequested = false;
    }
  });
  consoleWindow.once("ready-to-show", () => { if (!consoleWindow?.isDestroyed()) consoleWindow.show(); });
  consoleWindow.on("closed", () => { consoleWindow = null; });
  consoleWindow.webContents.on("did-finish-load", () => {
    deliverUI(uiChannel.render());
  });
  consoleWindow.loadFile(path.join(__dirname, "console.html"));
}
function deliverUI(css) {
  if (consoleWindow && !consoleWindow.isDestroyed()) consoleWindow.webContents.send("ui:style", css);
}
function requireConsole(event) {
  if (!consoleWindow || event.sender !== consoleWindow.webContents) throw new Error("此操作只能从控制台发起。");
}

let availableUpdate = null, checking = null, downloading = false, lastNotice = null;
let downloadPercent = 0, noticePending = false;
let updateStage = null;
let installRequested = false;
function activeNotice() {
  const item = notices?.active();
  return item?.type === 'greeting' ? item : null;
}
function deliverNotice(item) {
  sendUpdate('notices:changed', activeNotice());
  if (item?.type === 'update') {
    if (Updates.compare(item.version, appVersion) > 0 && availableUpdate?.version !== item.version)
      void checkUpdates(true);
    return;
  }
  if (item?.type === 'greeting' && !consoleWindow?.isVisible() && Notification.isSupported()) {
    const notification = new Notification({ title: item.title, body: item.text.slice(0, 120) });
    notification.on('click', () => {
      if (activeNotice()?.revision === item.revision) createConsoleWindow();
    });
    notification.show();
  }
}
ipcMain.on('notices:dismiss', (event, revision) => {
  if (event.sender === consoleWindow?.webContents) notices?.dismiss(revision);
});
function canInstallDelta() {
  return app.isPackaged && !isDemo && Boolean(availableUpdate?.delta);
}
function updateInfo() {
  if (!availableUpdate) return null;
  const { version, notes, kind, name } = availableUpdate;
  const notice = notices?.active();
  const customNotes = kind === 'studio' && notice?.type === 'update' && notice.version === version && notice.text;
  return { version, notes: customNotes || notes, kind, name,
    ready: Boolean(updateStage?.executable), progress: downloading ? downloadPercent : null };
}
function sendUpdate(channel, data) {
  if (consoleWindow && !consoleWindow.isDestroyed()) consoleWindow.webContents.send(channel, data);
}
async function checkUpdates(automatic) {
  if (downloading || updateStage) return { update: updateInfo() };
  if (checking) {
    if (!automatic) checking.manual = true;
    return checking.promise;
  }
  const request = checking = { manual: !automatic };
  request.promise = (async () => {
    try {
      const arch = isMac && app.runningUnderARM64Translation ? "arm64" : process.arch;
      availableUpdate = await Updates.checkRelease((url, init) => net.fetch(url, init), appVersion, process.platform, arch);
      const update = updateInfo();
      if (!update) noticePending = false;
      if (update && update.name !== lastNotice) {
        lastNotice = update.name;
        noticePending = !request.manual;
        if (noticePending) {
          sendUpdate("updates:available", update);
          if (!process.env.LINE_PUPPY_TEST && !consoleWindow?.isFocused() && Notification.isSupported()) {
            const notice = new Notification({
              title: update.kind === "original" ? "原版线条小狗有新版本" : "线条小狗有新版本",
              body: `v${update.version} 已发布，点击查看更新。`
            });
            notice.on("click", () => {
              if (!noticePending || availableUpdate?.name !== update.name) return;
              createConsoleWindow();
            });
            notice.show();
          }
        }
      }
      return { update };
    } catch {
      return { error: "暂时无法检查更新，请检查网络或稍后重试。" };
    } finally {
      checking = null;
    }
  })();
  return request.promise;
}
ipcMain.handle("updates:check", event => {
  requireConsole(event);
  return checkUpdates(false);
});
ipcMain.on("updates:dismiss", (event, name) => {
  if (event.sender === consoleWindow?.webContents && name === availableUpdate?.name) noticePending = false;
});
function progress(percent) {
  if (percent <= downloadPercent) return;
  downloadPercent = percent;
  sendUpdate("updates:progress", percent);
}
function clearStage() {
  if (updateStage) {
    try { fs.rmSync(updateStage.directory, { recursive: true, force: true }); }
    catch (error) { console.warn("清理更新暂存目录失败", error.message); }
  }
  updateStage = null;
}
async function stageDelta(downloads) {
  const root = path.dirname(isMac ? path.dirname(process.resourcesPath) : process.resourcesPath);
  const directory = fs.mkdtempSync(path.join(app.getPath("userData"), "puppy-update-"));
  updateStage = { directory, root, version: availableUpdate.version };
  await Updates.prepareDelta(downloads, availableUpdate, root, directory, appVersion, percent => progress(Math.floor(percent * .85)));
  let executable = process.execPath;
  if (isWindows) {
    // Windows keeps a running executable locked, including its embedded archive checksum.
    executable = path.join(directory, "installer.exe");
    fs.copyFileSync(process.execPath, executable);
  }
  updateStage.executable = executable;
  progress(95);
}
function restartForUpdate() {
  const { directory, root, version, executable } = updateStage;
  const child = spawn(executable, [path.join(directory, "delta.js"), String(process.pid), root, appVersion, version], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, cwd: directory, stdio: "ignore",
    detached: true, windowsHide: true
  });
  child.on("error", error => console.error("无法启动增量安装程序", error));
  child.unref();
}
async function downloadUpdate(name, fullOnly = false) {
  if (checking) await checking.promise;
  if (downloading || !availableUpdate || name !== availableUpdate.name) {
    return { error: "版本信息已变化，请重新检查更新。" };
  }
  noticePending = false;
  downloading = true;
  downloadPercent = 0;
  try {
    const downloads = session.fromPartition("puppy-updates");
    if (!fullOnly && canInstallDelta()) {
      try {
        await stageDelta(downloads);
        sendUpdate("updates:finished", "ready");
        return { ready: true };
      } catch (error) {
        console.warn("增量更新不可用", error.message);
        clearStage();
      }
    }
    const file = await Updates.downloadInstaller(downloads, availableUpdate, app.getPath("downloads"),
      percent => progress(Math.floor(percent * .95)));
    if (app.isPackaged && availableUpdate.kind === "studio") {
      const error = await shell.openPath(file);
      if (error) throw Error(error);
    } else shell.showItemInFolder(file);
    progress(100);
    sendUpdate("updates:finished", true);
    return { ok: true };
  } catch {
    sendUpdate("updates:finished", false);
    return { ok: false };
  } finally {
    downloading = false;
  }
}
ipcMain.handle("updates:download", (event, name) => {
  requireConsole(event);
  if (updateStage) return { error: "已有更新等待安装。" };
  return downloadUpdate(name);
});
ipcMain.handle("updates:install", event => {
  requireConsole(event);
  if (!updateStage || downloading) return false;
  installRequested = true;
  app.quit();
  return true;
});
async function startupUpdate() {
  const fallback = process.argv.find(arg => arg.startsWith("--puppy-full-update="));
  if (process.argv.includes("--puppy-updated")) sendUpdate("updates:installed", appVersion);
  const { update } = await checkUpdates(!fallback);
  if (fallback && update?.kind === "studio" && fallback === "--puppy-full-update=" + update.version) {
    await downloadUpdate(update.name, true);
  }
}
function runtimeInfo() {
  return { platform: process.platform, version: appVersion, packaged: app.isPackaged, update: noticePending || downloading || updateStage ? updateInfo() : null,
    notice: activeNotice(),
    startup: isStartupEnabled(), settingsError: settingsLoadError,
    inputAvailable: isWindows ? Boolean(scrollListener) : Boolean(macInputListener),
    musicAvailable: Boolean(musicListener) && musicState !== "unknown",
    petVisible: Boolean(petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) };
}
ipcMain.handle("settings:get", () => ({ settings, runtime: runtimeInfo(), assetBaseUrl: customGifBaseUrl() }));
async function copyGif(chosen) {
  const stat = await fs.promises.stat(chosen);
  if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("请选择 20 MB 以内的 GIF 文件。");
  const data = await fs.promises.readFile(chosen);
  if (data.length > 20 * 1024 * 1024) throw new Error("请选择 20 MB 以内的 GIF 文件。");
  const durationMs = readGifDuration(data);
  const asset = `custom-${randomUUID()}.gif`;
  const destination = path.join(customGifDirectory(), asset);
  const handle = await fs.promises.open(destination, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.promises.rm(destination, { force: true });
    throw error;
  }
  return { asset, metadata: { name: path.basename(chosen).slice(0, 160), durationMs } };
}

ipcMain.handle("gif:import", async (event, remaining, folder) => {
  requireConsole(event);
  const result = await dialog.showOpenDialog(consoleWindow, {
    title: "选择 GIF 动画", buttonLabel: "导入 GIF", properties: ["openFile", "multiSelections"],
    filters: [{ name: "GIF 动画", extensions: ["gif"] }]
  });
  if (result.canceled || !result.filePaths.length) return null;
  const limit = Math.min(remaining, 100 - Object.keys(settings.customAssets).length);
  if (!Number.isInteger(limit) || result.filePaths.length > limit)
    throw new Error(`本地素材最多保留 100 个 GIF，本次最多可导入 ${Math.max(0, limit)} 个。`);
  const files = [];
  try {
    fs.mkdirSync(customGifDirectory(), { recursive: true });
    for (const chosen of result.filePaths) files.push(await copyGif(chosen));
    const customAssets = { ...settings.customAssets };
    for (const { asset, metadata } of files) {
      if (settings.gifFolders.includes(folder)) metadata.folder = folder;
      customAssets[asset] = metadata;
    }
    persistSettings({ ...settings, customAssets }, { libraryOnly: true });
    return { files, assetBaseUrl: customGifBaseUrl() };
  } catch (error) {
    // Only roll back copies from a failed batch, never a successful import.
    for (const { asset } of files) {
      try { fs.rmSync(path.join(customGifDirectory(), asset), { force: true }); }
      catch (cleanupError) { console.error("清理未完成的导入失败", cleanupError); }
    }
    if (error.code) throw new Error("无法读取或保存 GIF，请检查文件和存储空间后重试。");
    throw new Error("导入失败。请检查 GIF 格式、尺寸和素材数量。");
  }
});
ipcMain.handle("settings:save", (event, next) => {
  requireConsole(event);
  // Existing overlapping schedules should still load so they can be corrected.
  const conflict = Settings.conflict(Settings.validate(next));
  if (conflict) throw new Error(conflict.message);
  return persistSettings(next);
});
ipcMain.handle("settings:reset", event => {
  requireConsole(event);
  // Reset interactions while preserving the user's imported files and folders.
  return persistSettings({ ...Settings.defaults(), customAssets: settings.customAssets, gifFolders: settings.gifFolders });
});
ipcMain.handle("console:open", () => createConsoleWindow());
ipcMain.handle("console:reveal-settings", event => { requireConsole(event); return require("electron").shell.openPath(app.getPath("userData")); });
ipcMain.handle("console:startup", (event, enabled) => {
  requireConsole(event);
  if (!app.isPackaged) throw new Error("请安装打包后的客户端，再设置登录时启动。");
  app.setLoginItemSettings(isWindows ? { ...getWindowsLoginOptions(), name: startupEntryName, openAtLogin: Boolean(enabled), enabled: Boolean(enabled) } : { openAtLogin: Boolean(enabled) });
  rebuildTrayMenu();
  if (isMac) createMacMenu();
  if (isStartupEnabled() !== Boolean(enabled)) throw new Error("系统未能保存自启动设置，请在系统登录项中检查。");
  return isStartupEnabled();
});
ipcMain.handle("console:toggle-pet", event => {
  requireConsole(event);
  if (!petWindow || petWindow.isDestroyed()) createPetWindow();
  else if (petWindow.isVisible()) petWindow.hide();
  else petWindow.showInactive();
  return runtimeInfo().petVisible;
});
ipcMain.handle("pet:scale", (event, scale) => {
  if (event.sender !== petWindow?.webContents || !Number.isFinite(scale)) return;
  persistSettings({ ...settings, general: { ...settings.general, scale: Math.min(2, Math.max(.6, scale)) } });
});
let tray = null;
let pendingTaskComplete = false;
let typingReady = false;
let pendingTyping = null;
let nativeDragOffset = null;
let ignoringMouseEvents = null;
let scrollListener = null;
let macInputListener = null;
let musicListener = null;
let musicState = "unknown";

const hasTaskCompleteFlag = process.argv.includes("--task-complete");
const lock = app.requestSingleInstanceLock();

if (!lock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--task-complete")) {
      sendTaskComplete();
    }

    if (!argv.includes("--task-complete")) {
      ensureMacTray();
      createConsoleWindow();
    }
    if (petWindow) {
      if (isMac) {
        petWindow.showInactive();
      } else {
        petWindow.show();
        petWindow.focus();
      }
    }
  });

  app.on("activate", () => {
    if (app.isReady()) {
      ensureMacTray();
      createConsoleWindow();
    }
  });

  app.whenReady().then(() => {
    readSettings();
    uiChannel = createChannel({
      directory: app.getPath("userData"), notify: deliverUI,
      demo: isDemo,
      fetch: (url, options) => net.fetch(url, options),
    });
    if (!process.env.LINE_PUPPY_TEST) {
      uiChannel.start();
      require("electron").powerMonitor.on("resume", uiChannel.refresh);
      notices = require('./notices').createNotices({
        directory: app.getPath('userData'), fetch: (url, options) => net.fetch(url, options), notify: deliverNotice
      });
      notices.start();
      require("electron").powerMonitor.on("resume", notices.refresh);
    }
    if (isWindows) repairWindowsLoginItem();

    if (isMac) {
      // Expose the control panel's focused field role to the native keycap helper.
      app.setAccessibilitySupportEnabled(true);
      if (typeof app.setActivationPolicy === "function") {
        app.setActivationPolicy("accessory");
      } else {
        app.dock?.hide();
      }

      app.setAboutPanelOptions({
        applicationName: "line puppy",
        applicationVersion: require("./package.json").version,
        copyright: "remake1026",
      });

      createMacMenu();
    }

    if (isMac || isWindows) {
      createTray();
    }

    createPetWindow();
    if (!hasTaskCompleteFlag && !process.argv.includes("--background")) createConsoleWindow();
    if (!process.env.LINE_PUPPY_TEST && isMac && !startMacInputListener()) registerMacSaveShortcut();
    if (!process.env.LINE_PUPPY_TEST && isWindows) startGlobalScrollListener();
    if (!process.env.LINE_PUPPY_TEST && (isMac || isWindows)) startMusicListener();
    if (!process.env.LINE_PUPPY_TEST && !hasTaskCompleteFlag) void startupUpdate();

    if (hasTaskCompleteFlag) {
      pendingTaskComplete = true;
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
  });

  // Keep the tray and input listeners if the user cancels the unsaved-edits prompt.
  app.on("will-quit", () => {
    if (installRequested && updateStage?.executable) restartForUpdate();
    else clearStage();
    uiChannel?.stop();
    notices?.stop();
    if (isMac) globalShortcut.unregister("Command+S");
    if (musicListener) {
      musicListener.kill();
      musicListener = null;
    }
    if (scrollListener) {
      scrollListener.kill();
      scrollListener = null;
    }
    if (macInputListener) {
      macInputListener.kill();
      macInputListener = null;
    }
    if (tray) {
      tray.destroy();
      tray = null;
    }
  });
}

function registerMacSaveShortcut() {
  globalShortcut.register("Command+S", () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    petWindow.webContents.send("pet:keyboard-effect", { effect: "good", pressed: true });
    petWindow.webContents.send("pet:keyboard-effect", { effect: "good", pressed: false });
  });
}

function startNativeListener(helperPath, label, onLine, onExit, onError, onStart) {
  const child = spawn(helperPath, [String(process.pid)], {
    windowsHide: true,
    stdio: [onLine === handleInputAction ? "pipe" : "ignore", "pipe", "pipe"],
  });
  onStart?.(child);
  const lines = createInterface({ input: child.stdout });
  lines.on("line", onLine);
  child.stderr.on("data", (data) => console.error(`${label}:`, data.toString()));
  child.on("error", (error) => {
    console.error(`Unable to start ${label.toLowerCase()}:`, error);
    onError?.(error);
  });
  child.on("exit", () => {
    lines.close();
    onExit(child);
  });
  return child;
}

// The helper can start before the renderer subscribes or loads its settings.
// Collapse early repeats into a single tap or hold, without buffering key data.
ipcMain.on("pet:typing-ready", event => {
  if (event.sender !== petWindow?.webContents || typingReady) return;
  typingReady = true;
  const pressed = pendingTyping;
  pendingTyping = null;
  if (pressed === null || pendingTaskComplete) return;
  handleInputAction("typing-down");
  if (!pressed) handleInputAction("typing-up");
});

function handleInputAction(line) {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (line === "wheel") return petWindow.webContents.send("pet:scroll");
  const match = /^(send|good|delete|undo|typing)-(down|up)$/.exec(line);
  if (!match || !settings.features[match[1]].enabled) return;
  if (match[1] === "typing" && !typingReady) {
    if (match[2] === "down" || pendingTyping !== null) pendingTyping = match[2] === "down";
    return;
  }
  petWindow.webContents.send("pet:keyboard-effect", { effect: match[1], pressed: match[2] === "down" });
}

function startGlobalScrollListener() {
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, "native", "ScrollListener.exe")
    : path.join(__dirname, "native", "ScrollListener.exe");
  let child;
  child = startNativeListener(helperPath, "Scroll listener", handleInputAction, () => {
    if (scrollListener === child) scrollListener = null;
  }, undefined, (listener) => {
    child = listener;
    scrollListener = listener;
    connectKeycapPanel(listener);
  });
}

// One-way layout updates for the native keycap panel. Keystroke labels never cross IPC.
let keycapAnchor = null;
function connectKeycapPanel(listener) {
  listener.stdin.on("error", error => {
    if (error.code !== "EPIPE") console.error("Unable to update keycap position:", error.message);
  });
  syncKeycapPanel();
}
function syncKeycapPanel() {
  const input = (isWindows ? scrollListener : macInputListener)?.stdin;
  if (!input?.writable || !petWindow || petWindow.isDestroyed()) return;
  if (!keycapAnchor || !petWindow.isVisible() || !settings.features.typing.enabled) {
    input.write("hide\n");
    return;
  }
  const { x, y } = petWindow.getContentBounds();
  const { opacity, alwaysOnTop } = settings.general;
  const point = { x: x + keycapAnchor.x, y: y + keycapAnchor.y };
  let scale = keycapAnchor.scale;
  if (isWindows) {
    // The native overlay uses physical pixels, including on mixed-DPI desktops.
    point.x = Math.round(point.x);
    point.y = Math.round(point.y);
    scale *= screen.getDisplayNearestPoint(point).scaleFactor;
    Object.assign(point, screen.dipToScreenPoint(point));
  }
  input.write([point.x, point.y, scale, opacity, Number(alwaysOnTop)].join(" ") + "\n");
}
ipcMain.on("pet:keycap-anchor", (event, anchor) => {
  if ((!isMac && !isWindows) || event.sender !== petWindow?.webContents) return;
  if (anchor && ![anchor.x, anchor.y, anchor.scale].every(Number.isFinite)) return;
  keycapAnchor = anchor;
  syncKeycapPanel();
});

function startMacInputListener() {
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, "native", "MacInputListener")
    : path.join(__dirname, "native", "MacInputListener");

  if (!fs.existsSync(helperPath)) {
    console.warn("Mac input listener is not built; using the Command+S fallback.");
    return false;
  }

  let child;
  child = startNativeListener(helperPath, "Mac input listener", handleInputAction, () => {
    if (macInputListener === child) macInputListener = null;
  }, undefined, (listener) => {
    child = listener;
    macInputListener = listener;
    connectKeycapPanel(listener);
  });
  return true;
}

function createPetWindow() {
  const windowOptions = {
    width: 230,
    height: 240,
    x: getInitialX(),
    y: getInitialY(),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  };

  if (isMac) {
    windowOptions.type = "panel";
    windowOptions.roundedCorners = false;
    windowOptions.acceptFirstMouse = true;
    windowOptions.fullscreenable = false;
    windowOptions.minimizable = false;
    windowOptions.maximizable = false;
    windowOptions.hiddenInMissionControl = true;
    windowOptions.enableLargerThanScreen = true;
  }

  typingReady = false;
  pendingTyping = null;
  // Give the native helper a provisional position before the first layout IPC.
  // The renderer replaces it with the measured position, or null to hide.
  keycapAnchor = (isMac || isWindows) && !hasTaskCompleteFlag && settings.features.typing.enabled
    ? { x: windowOptions.width / 2, y: windowOptions.height / 3, scale: settings.general.scale }
    : null;
  petWindow = new BrowserWindow(windowOptions);

  petWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  petWindow.webContents.on("will-navigate", e => e.preventDefault());
  petWindow.setBackgroundColor("#00000000");
  applyWindowSettings();

  if (isMac || isWindows) {
    for (const event of ["show", "hide", "move", "resize"]) petWindow.on(event, syncKeycapPanel);
  }
  if (isMac) {
    petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    petWindow.setWindowButtonVisibility(false);
    petWindow.setIgnoreMouseEvents(true, { forward: true });
    ignoringMouseEvents = true;
  }

  petWindow.on("close", event => {
    if (!quitting) { event.preventDefault(); petWindow.hide(); }
  });
  petWindow.loadFile(path.join(__dirname, "index.html"));

  petWindow.webContents.once("did-finish-load", () => {
    petWindow.webContents.send("pet:music-state", musicState);
    if (pendingTaskComplete) {
      pendingTaskComplete = false;
      sendTaskComplete();
    }
  });
}

function getInitialX() {
  const { workArea } = screen.getPrimaryDisplay();
  return workArea.x + workArea.width - 260;
}

function getInitialY() {
  const { workArea } = screen.getPrimaryDisplay();
  return workArea.y + workArea.height - 300;
}

function sendTaskComplete() {
  if (!petWindow || petWindow.isDestroyed()) {
    pendingTaskComplete = true;
    return;
  }

  petWindow.webContents.send("pet:task-complete");
}

function loadNativeImage(filePath) {
  try {
    return nativeImage.createFromBuffer(fs.readFileSync(filePath));
  } catch (_error) {
    return nativeImage.createFromPath(filePath);
  }
}

function ensureMacTray() {
  if (!isMac || quitting) return;
  if (tray && !tray.isDestroyed()) {
    // A detached macOS status item can still exist near the bottom of the screen.
    const { x, y, width, height } = tray.getBounds();
    const cx = x + width / 2, cy = y + height / 2;
    if (width > 0 && height > 0 && screen.getAllDisplays().some(({ bounds }) =>
      cx >= bounds.x && cx < bounds.x + bounds.width &&
      cy >= bounds.y && cy < bounds.y + 48)) return;
    tray.destroy();
  }
  createTray();
}

function createTray() {
  if (isWindows) {
    tray = new Tray(path.join(__dirname, "assets", "tray-icon.ico"));
    tray.setToolTip("line puppy");
    const showMenu = () => {
      // Read the current state each time, including changes made in Task Manager.
      tray.popUpContextMenu(Menu.buildFromTemplate(buildUtilityMenu(true)));
    };
    tray.on("click", createConsoleWindow);
    tray.on("right-click", showMenu);
    return;
  }

  const iconPath = path.join(__dirname, "assets", "tray-icon.png");
  const image = loadNativeImage(iconPath);

  if (image.isEmpty()) {
    return;
  }

  const trayIcon = image.resize({ width: 18, height: 18 });
  trayIcon.setTemplateImage(false);
  tray = new Tray(trayIcon);
  tray.setToolTip(isDemo ? "线条小狗 Demo" : "线条小狗");
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray || isWindows) {
    return;
  }

  tray.setContextMenu(Menu.buildFromTemplate(buildUtilityMenu(true)));
}

function createMacMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about", label: "关于line puppy" },
          { type: "separator" },
          ...buildUtilityMenu(false),
          { type: "separator" },
          { role: "quit", label: "退出line puppy" },
        ],
      },
      {
        label: "编辑",
        submenu: [
          { role: "copy", label: "拷贝" },
          { role: "selectAll", label: "全选" },
        ],
      },
    ]),
  );
}

function getWindowsLoginOptions() {
  return {
    // Electron 42 quotes each component while writing the Windows Run command.
    // Supplying already-quoted strings escapes those quotes into the argument.
    path: process.execPath,
    args: app.isPackaged ? ["--background"] : [app.getAppPath()],
  };
}

// getLoginItemSettings re-parses `path` as a command line instead of treating
// it as a plain program path. When the install directory contains spaces
// (e.g. "D:\apps\line puppy"), an unquoted path is truncated at the first
// space and never matches the registry entry, so launchItems comes back
// empty. Quote the program path for read calls only; write calls must stay
// unquoted because FormatCommandLineString adds the quotes itself.
function getWindowsLoginQueryOptions() {
  const options = getWindowsLoginOptions();
  return { ...options, path: `"${options.path}"` };
}

function repairWindowsLoginItem() {
  const options = getWindowsLoginOptions();
  const items = app.getLoginItemSettings(getWindowsLoginQueryOptions()).launchItems;
  // Historical registry identifier only; never used for new entries or UI.
  const legacyName = String.fromCodePoint(0x7ebf, 0x6761, 0x5c0f, 0x72d7);
  const legacyItem = items.find(item => item.name === legacyName && item.scope === "user");
  const item = items.find(item => item.name === startupEntryName && item.scope === "user") || legacyItem;

  if (!item) return;
  if (item.name === startupEntryName && !legacyItem && (
    item.args.length === options.args.length &&
    item.args.every((arg, index) => arg === options.args[index])
  )) {
    return;
  }

  // Preserve the user's enabled/disabled choice while replacing the malformed
  // command written by earlier source builds.
  app.setLoginItemSettings({
    ...options,
    name: startupEntryName,
    openAtLogin: true,
    enabled: item.enabled,
  });
  if (legacyItem) {
    app.setLoginItemSettings({ ...options, name: legacyName, openAtLogin: false, enabled: false });
  }
}

function startMusicListener() {
  const helper = path.join(app.isPackaged ? process.resourcesPath : __dirname, "native",
    isMac ? "MacMusicListener" : "MusicListener.exe");
  const publish = (state) => {
    const availabilityChanged = (musicState === "unknown") !== (state === "unknown");
    musicState = state;
    if (availabilityChanged && consoleWindow && !consoleWindow.isDestroyed()) {
      consoleWindow.webContents.send("music:available", state !== "unknown");
    }
    if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send("pet:music-state", state);
  };
  let child;
  child = startNativeListener(helper, "Music listener", (line) => {
    if (["playing", "paused", "idle", "blocked", "unknown"].includes(line)) publish(line);
  }, () => {
    if (musicListener === child) { musicListener = null; publish("unknown"); }
  }, () => publish("unknown"), (listener) => {
    child = listener;
    musicListener = listener;
  });
  return child;
}

function isStartupEnabled() {
  if (isWindows) {
    const settings = app.getLoginItemSettings(getWindowsLoginQueryOptions());
    return settings.launchItems.some((item) => item.name === startupEntryName && item.enabled);
  }
  return Boolean(app.getLoginItemSettings().openAtLogin);
}

async function clearAppCache() {
  try {
    await petWindow?.webContents.session.clearCache();
    await dialog.showMessageBox({
      type: "info",
      title: "清除缓存",
      message: "桌宠缓存已清除。",
    });
  } catch (error) {
    dialog.showErrorBox("清除缓存失败", error.message);
  }
}

function buildUtilityMenu(includeQuit) {
  const items = [
    { label: "打开小狗控制台", click: createConsoleWindow },
    { label: "显示桌面小狗", click: () => { if (!petWindow || petWindow.isDestroyed()) createPetWindow(); else petWindow.showInactive(); } },
    { type: "separator" },
    {
      label: isWindows ? "开机自启动" : "登录时启动",
      type: "checkbox",
      checked: isStartupEnabled(),
      click: (item) => {
        try {
          app.setLoginItemSettings(isWindows ? {
            ...getWindowsLoginOptions(),
            name: startupEntryName,
            openAtLogin: item.checked,
            enabled: item.checked,
          } : { openAtLogin: item.checked });
          if (isStartupEnabled() !== item.checked) {
            throw new Error("系统未能保存自启动设置。请重新运行新版安装包后再试。");
          }
        } catch (error) {
          dialog.showErrorBox("自启动设置未保存", error.message);
        }
        rebuildTrayMenu();
        if (isMac) createMacMenu();
      },
    },
    { type: "separator" },
    {
      label: "清除缓存",
      click: clearAppCache,
    },
  ];

  if (includeQuit) {
    items.push({ type: "separator" }, { label: "退出", click: () => app.quit() });
  }

  return items;
}

ipcMain.handle("pet-window:start-drag", () => {
  if (!petWindow || petWindow.isDestroyed()) return;

  const cursor = screen.getCursorScreenPoint();
  const [x, y] = petWindow.getPosition();
  nativeDragOffset = { x: cursor.x - x, y: cursor.y - y };
});

ipcMain.handle("pet-window:end-drag", () => {
  nativeDragOffset = null;
});

ipcMain.on("pet-window:set-ignore-mouse-events", (_event, ignore) => {
  if (!isMac || !petWindow || petWindow.isDestroyed()) return;

  const shouldIgnore = Boolean(ignore);

  if (ignoringMouseEvents === shouldIgnore) return;

  ignoringMouseEvents = shouldIgnore;
  petWindow.setIgnoreMouseEvents(shouldIgnore, { forward: true });
});

ipcMain.handle("pet-window:move-to", (_event, point) => {
  if (!petWindow || petWindow.isDestroyed()) return;

  const [width, height] = petWindow.getContentSize();
  let nextX;
  let nextY;

  if (isMac && nativeDragOffset) {
    const cursor = screen.getCursorScreenPoint();
    nextX = Math.round(cursor.x - nativeDragOffset.x);
    nextY = Math.round(cursor.y - nativeDragOffset.y);
  } else {
    nextX = Number.isFinite(point?.x) ? Math.round(point.x) : 0;
    nextY = Number.isFinite(point?.y) ? Math.round(point.y) : 0;
  }

  const petBounds = getPetBoundsInWindow(point?.petBounds, width, height);
  const display = screen.getDisplayNearestPoint({
    x: Math.round(nextX + petBounds.left + petBounds.width / 2),
    y: Math.round(nextY + petBounds.top + petBounds.height / 2),
  });
  const { bounds } = display;

  const x = clampToRange(nextX, bounds.x - petBounds.left, bounds.x + bounds.width - petBounds.right);
  const y = clampToRange(nextY, bounds.y - petBounds.top, bounds.y + bounds.height - petBounds.bottom);

  petWindow.setPosition(x, y, false);
});

ipcMain.handle("pet-window:resize", (_event, size) => {
  if (!petWindow || petWindow.isDestroyed()) return;

  const width = clamp(Math.round(size?.width ?? 230), 120, 520);
  const height = clamp(Math.round(size?.height ?? 240), 120, 560);

  petWindow.setContentSize(width, height, false);
});

ipcMain.handle("pet-window:close", () => {
  if (!petWindow || petWindow.isDestroyed()) return;

  petWindow.close();
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function clampToRange(value, min, max) {
  if (min > max) {
    return Math.round((min + max) / 2);
  }

  return clamp(value, min, max);
}

function getPetBoundsInWindow(bounds, windowWidth, windowHeight) {
  const left = Number.isFinite(bounds?.left) ? Math.round(bounds.left) : 0;
  const top = Number.isFinite(bounds?.top) ? Math.round(bounds.top) : 0;
  const width = Number.isFinite(bounds?.width) ? Math.round(bounds.width) : windowWidth;
  const height = Number.isFinite(bounds?.height) ? Math.round(bounds.height) : windowHeight;
  const normalizedWidth = clamp(width, 1, windowWidth);
  const normalizedHeight = clamp(height, 1, windowHeight);
  const normalizedLeft = clamp(left, 0, windowWidth - normalizedWidth);
  const normalizedTop = clamp(top, 0, windowHeight - normalizedHeight);

  return {
    left: normalizedLeft,
    top: normalizedTop,
    right: normalizedLeft + normalizedWidth,
    bottom: normalizedTop + normalizedHeight,
    width: normalizedWidth,
    height: normalizedHeight,
  };
}

if (process.env.LINE_PUPPY_TEST) module.exports = { deliverUI, checkUpdates, getKeycapAnchor: () => keycapAnchor, handleInputAction, startMusicListener, getPet: () => petWindow, getConsole: () => consoleWindow, getTray: () => tray, readSettings, getSettings: () => settings };
