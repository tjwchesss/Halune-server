const { app, BrowserWindow, Menu, shell, ipcMain, dialog, Notification, nativeTheme, screen, session, desktopCapturer } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const LOCAL_PORT = Number(process.env.HALUNE_PORT) || 4780;
const LOCAL_URL = `http://127.0.0.1:${LOCAL_PORT}`;
// Public GitHub Releases feed: every install checks here by default, so all users get updates.
const GITHUB_UPDATE_URL = 'https://github.com/tjwchesss/halune-updates/releases/latest/download';
const windows = new Set();
let serverChild = null;
let accountWindowCounter = 0;
let launchUrl = LOCAL_URL;

// ---------- small helpers ----------
function log(message) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'main.log'), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // Logging must never crash the app.
  }
}

function configPath() {
  return path.join(app.getPath('userData'), 'halune-config.json');
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeConfig(config) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

/** Shared server used by the desktop app and the phone/web app by default. */
const DEFAULT_HOSTED_URL = 'https://halune-server.onrender.com';

/** Saved hosted server URL, or '' when Halune should use its built-in local server. */
function configuredUrl() {
  const envServer = process.env.HALUNE_SERVER_URL || process.env.ROVLO_SERVER_URL;
  if (envServer) return envServer.trim().replace(/\/+$/, '');
  const config = readConfig();
  if (typeof config.serverUrl === 'string' && config.serverUrl.trim()) return config.serverUrl.trim().replace(/\/+$/, '');
  if (config.useLocalServer || config.serverUrl === '') return '';
  return DEFAULT_HOSTED_URL;
}

function iconPath() {
  const file = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  if (app.isPackaged) return path.join(process.resourcesPath, 'build', file);
  return path.join(__dirname, '..', 'build', file);
}

function serverEntry() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'app.asar.unpacked', 'server', 'index.js');
  return path.join(app.getAppPath(), 'server', 'index.js');
}

async function isHaluneUp(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json();
    return !!(data && data.ok === true && (data.name === 'Halune' || data.name === 'Rovlo'));
  } catch {
    return false;
  }
}

async function waitForHalune(url, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isHaluneUp(url)) return true;
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return false;
}

/** Start the bundled local server, or attach to one that is already running on the default port. */
async function ensureLocalServer() {
  if (await isHaluneUp(LOCAL_URL)) {
    log(`Using the Halune server already running at ${LOCAL_URL}`);
    return true;
  }
  const dataDir = app.getPath('userData');
  const logsDir = path.join(dataDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const out = fs.openSync(path.join(logsDir, 'server.log'), 'a');
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    HALUNE_PORT: String(LOCAL_PORT),
    HALUNE_HOST: '127.0.0.1',
    HALUNE_DATA_DIR: dataDir,
    HALUNE_APP_VERSION: app.getVersion(),
  };
  delete env.HALUNE_SERVER_URL;
  log(`Starting local server: ${serverEntry()} on ${LOCAL_URL} (data: ${dataDir})`);
  const child = spawn(process.execPath, [serverEntry()], {
    env,
    cwd: dataDir,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  serverChild = child;
  child.on('error', (err) => log(`Local server spawn error: ${err.message}`));
  child.on('exit', (code, signal) => {
    log(`Local server exited (code=${code}, signal=${signal})`);
    if (serverChild === child) serverChild = null;
  });
  const ready = await waitForHalune(LOCAL_URL, 25000);
  if (!ready) {
    log('Local server did not answer /api/health in time.');
    return false;
  }
  return true;
}

function stopLocalServer() {
  const child = serverChild;
  serverChild = null;
  if (child) {
    try {
      child.kill();
    } catch {
      // Already gone.
    }
  }
}

// The chat app lives at /app. The root path (/) is the website download page.
function appPageUrl(base) {
  return `${String(base || '').replace(/\/+$/, '')}/app`;
}

async function resolveLaunchUrl() {
  if (process.env.HALUNE_DEV_URL) {
    launchUrl = process.env.HALUNE_DEV_URL;
    log(`Dev mode: loading ${launchUrl}`);
    return launchUrl;
  }
  const hosted = configuredUrl();
  if (hosted) {
    launchUrl = appPageUrl(hosted);
    log(`Using hosted server: ${launchUrl}`);
    return launchUrl;
  }
  const ok = await ensureLocalServer();
  if (!ok) {
    dialog.showErrorBox(
      'Halune could not start its local server',
      'The built-in server did not start in time. Halune will try to open anyway.\n\nDetails are in the logs folder inside the Halune app data folder.',
    );
  }
  launchUrl = appPageUrl(LOCAL_URL);
  return launchUrl;
}

// ---------- auto-update ----------
let updaterReady = false;
let manualUpdateCheck = false;
let updatePromptVersion = '';
let updateInstalling = false;
let splashWin = null;
let splashStatus = { text: 'Starting Halune...', percent: null };
let startupUpdateActive = false;
let startupUpdateFinish = null;
let startupUpdateTimer = null;

// ---------- startup loading screen ----------
function splashLogoDataUrl() {
  try {
    return `data:image/png;base64,${fs.readFileSync(iconPath()).toString('base64')}`;
  } catch {
    return '';
  }
}

function splashHtml() {
  const logo = splashLogoDataUrl();
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0b090c;color:#fff;font-family:"Segoe UI",system-ui,sans-serif;overflow:hidden}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;-webkit-app-region:drag;user-select:none}
img{width:76px;height:76px;border-radius:50%;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 10px 30px rgba(0,0,0,.55)}
h1{margin:0;font-size:24px;font-weight:800;letter-spacing:-.03em}
h1 span{color:#ef4a4f}
#bar{width:220px;height:6px;border-radius:99px;background:rgba(255,255,255,.1);overflow:hidden;display:none}
#fill{height:100%;width:0;background:linear-gradient(90deg,#f2555a,#d93f44);border-radius:99px;transition:width .2s}
#status{font-size:13px;color:#9aa0aa;text-align:center;max-width:320px;line-height:1.45}
.spin{width:18px;height:18px;border-radius:50%;border:2px solid rgba(255,255,255,.15);border-top-color:#ef4a4f;animation:sp .8s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}
</style></head><body>
${logo ? `<img src="${logo}" alt="" />` : ''}
<h1>Hal<span>une</span></h1>
<div class="spin" id="spin"></div>
<div id="bar"><div id="fill"></div></div>
<div id="status">Starting Halune...</div>
<script>
window.setSplash = function(text, percent) {
  document.getElementById('status').textContent = text;
  var bar = document.getElementById('bar');
  var spin = document.getElementById('spin');
  if (typeof percent === 'number') { bar.style.display = 'block'; spin.style.display = 'none'; document.getElementById('fill').style.width = Math.max(0, Math.min(100, percent)) + '%'; }
  else { bar.style.display = 'none'; spin.style.display = 'block'; }
};
</script></body></html>`;
}

function showSplash() {
  if (splashWin && !splashWin.isDestroyed()) return;
  try {
    splashWin = new BrowserWindow({
      width: 400,
      height: 270,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      center: true,
      alwaysOnTop: true,
      backgroundColor: '#0b090c',
      title: 'Halune',
      icon: iconPath(),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    splashWin.setMenuBarVisibility(false);
    splashWin.once('ready-to-show', () => {
      if (splashWin && !splashWin.isDestroyed()) splashWin.show();
    });
    splashWin.webContents.on('did-finish-load', () => setSplash(splashStatus.text, splashStatus.percent));
    splashWin.on('closed', () => {
      splashWin = null;
    });
    splashWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml())}`).catch((err) => log(`Splash load failed: ${err.message}`));
  } catch (err) {
    log(`Splash failed: ${err && err.message ? err.message : err}`);
    splashWin = null;
  }
}

function setSplash(text, percent = splashStatus.percent) {
  splashStatus = { text, percent };
  if (!splashWin || splashWin.isDestroyed()) return;
  const js = `window.setSplash && window.setSplash(${JSON.stringify(text)}, ${typeof percent === 'number' ? Math.round(percent) : 'null'})`;
  splashWin.webContents.executeJavaScript(js).catch(() => {});
}

function closeSplash() {
  const win = splashWin;
  splashWin = null;
  if (win && !win.isDestroyed()) win.close();
}

// Startup update check: when an update is found, it downloads and installs before Halune opens.
function finishStartupUpdate() {
  if (!startupUpdateActive) return;
  startupUpdateActive = false;
  if (startupUpdateTimer) {
    clearTimeout(startupUpdateTimer);
    startupUpdateTimer = null;
  }
  const done = startupUpdateFinish;
  startupUpdateFinish = null;
  if (done) done();
}

function runStartupUpdate() {
  return new Promise((resolve) => {
    if (!updaterReady) {
      resolve();
      return;
    }
    let settled = false;
    startupUpdateActive = true;
    startupUpdateFinish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    startupUpdateTimer = setTimeout(() => {
      if (!startupUpdateActive) return;
      log('Startup update check timed out. Opening Halune anyway.');
      finishStartupUpdate();
    }, 12000);
    setSplash('Checking for updates...', null);
    autoUpdater.checkForUpdates().catch((err) => {
      log(`Startup update check failed: ${err && err.message ? err.message : err}`);
      finishStartupUpdate();
    });
  });
}

/** Folder with latest.yml and the installers. Default: the public GitHub Releases feed. */
function updateFeedUrl() {
  const envUrl = (process.env.HALUNE_UPDATE_URL || process.env.ROVLO_UPDATE_URL || '').trim();
  const config = readConfig();
  const configUrl = typeof config.updateUrl === 'string' ? config.updateUrl.trim() : '';
  const explicit = envUrl || configUrl;
  if (explicit) return explicit.replace(/\/+$/, '');
  return GITHUB_UPDATE_URL;
}

function showUpdaterMessage(options) {
  const win = BrowserWindow.getFocusedWindow() || [...windows][0];
  if (win) return dialog.showMessageBox(win, options);
  return dialog.showMessageBox(options);
}

function setupUpdater() {
  if (process.platform !== 'win32' || !app.isPackaged || process.env.HALUNE_DEV_URL) {
    log('Auto-update is off: this is not the installed Windows app.');
    return;
  }
  const feed = updateFeedUrl();
  const write = (message) => log(`[updater] ${typeof message === 'string' ? message : JSON.stringify(message)}`);
  log(`Auto-update feed: ${feed}`);
  autoUpdater.logger = { info: write, warn: write, error: write, debug: write };
  // Never download or install without the user's OK: this prevents surprise restarts.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableWebInstaller = true;
  // Keep the folder the user picked when the installer runs silently.
  try {
    autoUpdater.installDirectory = path.dirname(app.getPath('exe'));
  } catch {
    // Use the installer default.
  }
  autoUpdater.setFeedURL({ provider: 'generic', url: feed, channel: 'latest' });
  updaterReady = true;

  autoUpdater.on('checking-for-update', () => log('Checking for updates...'));

  autoUpdater.on('update-not-available', (info) => {
    log(`Halune ${app.getVersion()} is up to date (feed version: ${info && info.version}).`);
    if (startupUpdateActive) finishStartupUpdate();
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      showUpdaterMessage({
        type: 'info',
        title: 'Halune updates',
        message: 'Halune is up to date',
        detail: `You are using version ${app.getVersion()}.`,
      });
    }
  });

  autoUpdater.on('update-available', async (info) => {
    const version = info && info.version;
    log(`Update ${version} is available.`);
    manualUpdateCheck = false;
    if (!version || updateInstalling || updatePromptVersion === version) return;
    updatePromptVersion = version;
    if (startupUpdateActive) {
      // Required update before Halune opens: download and install without a prompt.
      if (startupUpdateTimer) {
        clearTimeout(startupUpdateTimer);
        startupUpdateTimer = null;
      }
      updateInstalling = true;
      setSplash(`Update ${version} found. Downloading the update...`, 0);
      log(`Startup: downloading update ${version}...`);
      autoUpdater.downloadUpdate().catch((err) => {
        updateInstalling = false;
        log(`Startup update download failed: ${err && err.message ? err.message : err}`);
        finishStartupUpdate();
      });
      return;
    }
    let choice = 1;
    try {
      const answer = await showUpdaterMessage({
        type: 'info',
        title: 'Halune update',
        message: `Halune ${version} is ready to install`,
        detail: 'Install now? Halune will close, install the update and open again. Choose Later to keep using the current version.',
        buttons: ['Install now', 'Later'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      choice = answer.response;
    } catch {
      choice = 1;
    }
    if (choice !== 0) {
      log('Update postponed by the user.');
      return;
    }
    if (updateInstalling) return;
    updateInstalling = true;
    log(`User chose to install ${version}. Downloading the update...`);
    autoUpdater.downloadUpdate().catch((err) => {
      updateInstalling = false;
      log(`Update download failed: ${err && err.message ? err.message : err}`);
      showUpdaterMessage({
        type: 'warning',
        title: 'Halune updates',
        message: 'Could not download the update',
        detail: `${err && err.message ? err.message : err}\n\nHalune will keep working on the current version.`,
      }).catch(() => {});
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    log(`Update download: ${Math.round(progress.percent)}%`);
    if (startupUpdateActive) setSplash('Downloading the update...', progress.percent);
  });

  autoUpdater.on('update-downloaded', (info) => {
    log(`Update ${info && info.version} downloaded.`);
    manualUpdateCheck = false;
    if (startupUpdateActive) {
      setSplash('Installing the update. Halune will open again...', 100);
      log('Startup: restarting to install the required update.');
      setTimeout(() => {
        try {
          stopLocalServer();
        } catch {
          // Ignore cleanup errors.
        }
        autoUpdater.quitAndInstall(true, true);
      }, 800);
      return;
    }
    if (!updateInstalling) {
      log('Update downloaded but not confirmed by the user. Waiting for the next launch.');
      return;
    }
    updateInstalling = false;
    // Stop the local server first, then let the installer close and reopen the app.
    log('Restarting to install the update.');
    setImmediate(() => {
      try {
        stopLocalServer();
      } catch {
        // Ignore cleanup errors.
      }
      updatePromptVersion = '';
      autoUpdater.quitAndInstall(true, true);
    });
  });

  autoUpdater.on('error', (err) => {
    log(`Update error: ${err && err.stack ? err.stack : err}`);
    if (startupUpdateActive) {
      updateInstalling = false;
      finishStartupUpdate();
    }
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      showUpdaterMessage({
        type: 'warning',
        title: 'Halune updates',
        message: 'Could not check for updates',
        detail: `Make sure the update folder is reachable at ${feed}.\n\n${err && err.message ? err.message : err}`,
      });
    }
  });
}

function checkForUpdates({ manual = false } = {}) {
  if (!updaterReady) {
    if (manual) {
      showUpdaterMessage({
        type: 'info',
        title: 'Halune updates',
        message: 'Updates are not available in this copy of Halune',
        detail: 'Auto-update works in the installed Windows app. This copy runs from source code.',
      });
    }
    return;
  }
  manualUpdateCheck = manual;
  autoUpdater.checkForUpdates().catch((err) => {
    log(`checkForUpdates failed: ${err && err.message ? err.message : err}`);
  });
}

// ---------- screen sharing (Discord style picker) ----------
const displaySessions = new WeakSet();
let chosenDisplaySourceId = null;

function setupDisplayMedia(ses) {
  if (!ses || displaySessions.has(ses)) return;
  displaySessions.add(ses);
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      let source = sources.find((s) => s.id === chosenDisplaySourceId);
      chosenDisplaySourceId = null;
      if (!source) source = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
      if (source) {
        // Whole-screen shares also send the PC sound (Windows loopback), like Discord.
        const wantsAudio = !_request || _request.audioRequested !== false;
        if (wantsAudio && source.id.startsWith('screen:')) callback({ video: source, audio: 'loopback' });
        else callback({ video: source });
      } else callback({});
    } catch (err) {
      log(`Display media failed: ${err && err.message ? err.message : err}`);
      callback({});
    }
  });
}

function pickerHtml(items) {
  const esc = escapeHtml;
  const cards = items
    .map(
      (item) => `<button class="item" type="button" data-id="${esc(item.id)}">
        <img src="${item.thumb}" alt="">
        <span>${esc(item.name)}</span>
        ${item.tag ? `<em class="tag">${esc(item.tag)}</em>` : ''}
      </button>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#141014;color:#f4f1f2;font-family:"Segoe UI",system-ui,sans-serif}
body{display:flex;flex-direction:column;height:100vh}
header{padding:14px 18px 10px;font-size:16px;font-weight:800}
.sub{padding:0 18px 12px;font-size:12.5px;color:#a79ea3}
.grid{flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;padding:0 18px 16px}
.item{display:flex;flex-direction:column;gap:8px;background:#1c161a;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:8px;color:#f4f1f2;cursor:pointer;text-align:left;font:inherit;font-size:12.5px}
.item:hover{border-color:#ef4a4f;background:#241b20}
.item img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:8px;background:#000}
.item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item .tag{font-style:normal;font-size:11px;color:#3ecf8e}
footer{padding:10px 18px 14px;display:flex;justify-content:flex-end;border-top:1px solid rgba(255,255,255,.08)}
.cancel{background:#2a2126;border:1px solid rgba(255,255,255,.14);color:#f4f1f2;border-radius:9px;padding:8px 14px;font:inherit;font-size:13px;cursor:pointer}
.cancel:hover{border-color:#ef4a4f}
</style></head><body>
<header>Share your screen</header>
<div class="sub">Pick your whole screen to share it with sound, or pick one window.</div>
<div class="grid">${cards}</div>
<footer><button class="cancel" id="cancel" type="button">Cancel</button></footer>
<script>
for (const el of document.querySelectorAll('.item')) el.addEventListener('click', function () { window.halunePicker && window.halunePicker.choose(el.getAttribute('data-id')); });
document.getElementById('cancel').addEventListener('click', function () { window.halunePicker && window.halunePicker.cancel(); });
</script></body></html>`;
}

async function pickScreenSource(sender) {
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    if (!sources.length) return null;
    // Put the whole screen first, like Discord's "Entire screen" option.
    const primaryScreen = sources.find((s) => s.id.startsWith('screen:'));
    const items = [];
    if (primaryScreen) {
      items.push({ id: primaryScreen.id, name: 'Entire screen', tag: 'Whole screen + PC sound', thumb: primaryScreen.thumbnail.toDataURL() });
    }
    for (const s of sources) {
      if (primaryScreen && s.id === primaryScreen.id) continue;
      items.push({ id: s.id, name: s.name || s.id, thumb: s.thumbnail.toDataURL() });
    }
    const parent = BrowserWindow.fromWebContents(sender);
    const chosen = await new Promise((resolve) => {
      const picker = new BrowserWindow({
        width: 680,
        height: 540,
        parent: parent || undefined,
        modal: !!parent,
        show: false,
        title: 'Share your screen',
        backgroundColor: '#141014',
        icon: iconPath(),
        webPreferences: {
          preload: path.join(__dirname, 'screen-picker-preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      picker.setMenuBarVisibility(false);
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        ipcMain.removeListener('halune-pick:choose', onChoose);
        ipcMain.removeListener('halune-pick:cancel', onCancel);
        if (!picker.isDestroyed()) picker.close();
        resolve(value);
      };
      const onChoose = (event, id) => {
        if (event.sender === picker.webContents) finish(typeof id === 'string' ? id : null);
      };
      const onCancel = (event) => {
        if (event.sender === picker.webContents) finish(null);
      };
      ipcMain.on('halune-pick:choose', onChoose);
      ipcMain.on('halune-pick:cancel', onCancel);
      picker.on('closed', () => finish(null));
      picker.once('ready-to-show', () => {
        if (!picker.isDestroyed()) picker.show();
      });
      picker.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pickerHtml(items))}`).catch(() => finish(null));
    });
    chosenDisplaySourceId = chosen || null;
    return chosen;
  } catch (err) {
    log(`Screen picker failed: ${err && err.message ? err.message : err}`);
    return null;
  }
}

// ---------- windows ----------
function attachNavigationRules(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const current = new URL(win.webContents.getURL());
      const next = new URL(url);
      if (next.origin !== current.origin) {
        event.preventDefault();
        shell.openExternal(url);
      }
    } catch {
      event.preventDefault();
    }
  });
}

/**
 * accountWindow=true opens a fresh, non-persistent session so a second account
 * can be logged in next to the main window. Both windows share the same server.
 */
function createWindow({ accountWindow = false } = {}) {
  const options = {
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: 'Halune',
    backgroundColor: '#0b090c',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      // Keep the live connection running when the window is minimised, so notifications still arrive.
      backgroundThrottling: false,
    },
  };
  if (accountWindow) {
    accountWindowCounter += 1;
    options.webPreferences.partition = `rovlo-account-${Date.now()}-${accountWindowCounter}`;
  }
  const win = new BrowserWindow(options);
  windows.add(win);
  attachNavigationRules(win);
  setupDisplayMedia(win.webContents.session);
  // The menu bar is hidden by default. The renderer shows it only when the app owner is signed in.
  win.setAutoHideMenuBar(false);
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => {
    closeSplash();
    win.show();
  });
  win.on('closed', () => {
    windows.delete(win);
  });
  win.loadURL(launchUrl).catch((err) => log(`loadURL failed: ${err.message}`));
  return win;
}

function openWindowWithFreshSession() {
  createWindow({ accountWindow: true });
}

function buildMenu() {
  const template = [
    {
      label: 'Halune',
      submenu: [
        {
          label: 'New Window for Another Account',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => openWindowWithFreshSession(),
        },
        {
          label: 'New Window (Same Account)',
          accelerator: 'CmdOrCtrl+N',
          click: () => createWindow({ accountWindow: false }),
        },
        { type: 'separator' },
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            const win = BrowserWindow.getFocusedWindow() || [...windows][0];
            if (win) win.webContents.send('rovlo:open-settings');
          },
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        {
          label: 'Check for Updates…',
          click: () => checkForUpdates({ manual: true }),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open Halune in Browser',
          click: () => shell.openExternal(appPageUrl(configuredUrl() || LOCAL_URL)),
        },
        {
          label: 'Open Logs Folder',
          click: () => shell.openPath(path.join(app.getPath('userData'), 'logs')),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- app lifecycle ----------
app.setAppUserModelId('com.halune.app');

ipcMain.on('rovlo:set-owner-menu', (event, isOwner) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.setMenuBarVisibility(!!isOwner);
});

ipcMain.handle('rovlo:get-server-url', () => configuredUrl() || LOCAL_URL);
ipcMain.handle('rovlo:get-app-info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  isPackaged: app.isPackaged,
  localUrl: LOCAL_URL,
  serverUrl: configuredUrl() || LOCAL_URL,
}));
// ---------- corner toast notifications (bottom-right of the screen, above the taskbar) ----------
// Halune draws its own small notification window here. It always shows, even when the main
// window is minimised or another app is in front. It does not depend on Windows notification settings.
const toastWindows = [];
const TOAST_W = 360;
const TOAST_H = 96;
const TOAST_GAP = 8;
const TOAST_MARGIN = 12;
const TOAST_MAX = 4;
const TOAST_MS = 7000;

function toastLogoDataUrl() {
  for (const name of ['icon.png', 'icon.ico']) {
    try {
      const file = app.isPackaged ? path.join(process.resourcesPath, 'build', name) : path.join(__dirname, '..', 'build', name);
      return `data:image/${name.endsWith('.png') ? 'png' : 'x-icon'};base64,${fs.readFileSync(file).toString('base64')}`;
    } catch {
      // Try the next icon file.
    }
  }
  return '';
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function toastHtml({ title, body }) {
  const logo = toastLogoDataUrl();
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;-webkit-user-select:none;user-select:none}
.card{position:absolute;inset:6px;display:flex;align-items:center;gap:11px;padding:0 40px 0 13px;background:#1c161a;border:1px solid rgba(255,255,255,.13);border-radius:13px;box-shadow:0 12px 32px rgba(0,0,0,.5);cursor:pointer;color:#fff;box-sizing:border-box}
.card:hover{border-color:#ef4a4f}
.logo{width:38px;height:38px;border-radius:50%;flex:none;object-fit:cover;background:#2a1d22}
.text{min-width:0;flex:1}
.title{font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f4f1f2}
.body{margin-top:3px;font-size:12.5px;color:#b9b2b6;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.x{position:absolute;top:8px;right:8px;width:24px;height:24px;border:0;border-radius:7px;background:transparent;color:#9a9398;font-size:15px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}
.x:hover{background:rgba(255,255,255,.1);color:#fff}
</style></head><body>
<div class="card" id="card" role="button" tabindex="0">
${logo ? `<img class="logo" src="${logo}" alt="">` : ''}
<div class="text"><div class="title">${escapeHtml(title) || 'Halune'}</div><div class="body">${escapeHtml(body)}</div></div>
<button class="x" id="x" aria-label="Close notification">&#10005;</button>
</div>
<script>
var card=document.getElementById('card');
card.addEventListener('click',function(e){if(e.target&&e.target.id==='x'){e.stopPropagation();if(window.haluneToast)window.haluneToast.close();return;}if(window.haluneToast)window.haluneToast.open();});
card.addEventListener('keydown',function(e){if((e.key==='Enter'||e.key===' ')&&window.haluneToast)window.haluneToast.open();if(e.key==='Escape'&&window.haluneToast)window.haluneToast.close();});
</script></body></html>`;
}

function layoutToasts() {
  if (!toastWindows.length) return;
  let display;
  try {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  } catch {
    display = screen.getPrimaryDisplay();
  }
  const area = display.workArea;
  const x = Math.round(area.x + area.width - TOAST_W - TOAST_MARGIN);
  let bottom = area.y + area.height - TOAST_MARGIN;
  for (const entry of toastWindows) {
    if (!entry.win || entry.win.isDestroyed()) continue;
    const y = Math.max(area.y, bottom - TOAST_H);
    entry.win.setBounds({ x, y, width: TOAST_W, height: TOAST_H });
    bottom = y - TOAST_GAP;
  }
}

function discardToast(entry) {
  if (!entry) return;
  const i = toastWindows.indexOf(entry);
  if (i >= 0) toastWindows.splice(i, 1);
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.win && !entry.win.isDestroyed()) entry.win.close();
  layoutToasts();
}

function showToast({ title, body, payload }) {
  while (toastWindows.length >= TOAST_MAX) discardToast(toastWindows[toastWindows.length - 1]);
  const win = new BrowserWindow({
    width: TOAST_W,
    height: TOAST_H,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: 'Halune notification',
    webPreferences: {
      preload: path.join(__dirname, 'toast-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  try {
    win.setAlwaysOnTop(true);
    win.setMenuBarVisibility(false);
    win.setSkipTaskbar(true);
  } catch {
    // Ignore window option errors on other systems.
  }
  const entry = { win, payload: payload || {}, timer: null };
  toastWindows.unshift(entry);
  entry.timer = setTimeout(() => discardToast(entry), TOAST_MS);
  win.on('closed', () => {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const i = toastWindows.indexOf(entry);
    if (i >= 0) toastWindows.splice(i, 1);
    layoutToasts();
  });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    layoutToasts();
    win.showInactive();
  });
  layoutToasts();
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(toastHtml({ title, body }))}`).catch((err) => {
    log(`Toast load failed: ${err.message}`);
    discardToast(entry);
  });
  return win;
}

function toastEntryFor(sender) {
  return toastWindows.find((t) => t.win && !t.win.isDestroyed() && t.win.webContents.id === sender.id) || null;
}

ipcMain.on('halune-toast:open', (event) => {
  const entry = toastEntryFor(event.sender);
  if (!entry) return;
  const target = entry.payload || {};
  discardToast(entry);
  const win = [...windows].find((w) => !w.isDestroyed() && w.isFocused()) || [...windows].find((w) => !w.isDestroyed());
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (target.channelId || target.dmId) {
    win.webContents.send('rovlo:open-channel', { channelId: target.channelId || null, serverId: target.serverId || null, dmId: target.dmId || null });
  }
});

ipcMain.on('halune-toast:close', (event) => {
  const entry = toastEntryFor(event.sender);
  if (entry) discardToast(entry);
});

// Desktop notification for new messages. Halune shows its own toast at the bottom-right of the
// screen (above the taskbar), even when Halune is minimised. The Windows notification is a backup.
ipcMain.handle('rovlo:notify', (_event, payload) => {
  try {
    const title = typeof payload?.title === 'string' ? payload.title.slice(0, 120) : 'Halune';
    const body = typeof payload?.body === 'string' ? payload.body.slice(0, 240) : '';
    try {
      showToast({ title, body, payload: payload || {} });
      return true;
    } catch (err) {
      log(`Corner toast failed, trying the Windows notification: ${err && err.message ? err.message : err}`);
    }
    if (!Notification.isSupported()) return false;
    const n = new Notification({ title, body, icon: iconPath(), silent: true, timeoutType: 'default', urgency: 'normal' });
    n.on('click', () => {
      const win = BrowserWindow.getFocusedWindow() || [...windows][0];
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (payload?.channelId || payload?.dmId) {
        win.webContents.send('rovlo:open-channel', { channelId: payload.channelId, serverId: payload.serverId, dmId: payload.dmId });
      }
    });
    n.on('failed', (_event, error) => log(`Notification not shown: ${error}`));
    n.show();
    return true;
  } catch (err) {
    log(`Notification failed: ${err && err.message ? err.message : err}`);
    return false;
  }
});

ipcMain.handle('rovlo:pick-screen', (event) => pickScreenSource(event.sender));
ipcMain.handle('rovlo:open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
});
ipcMain.handle('rovlo:set-server-url', (_event, url) => {
  const raw = typeof url === 'string' ? url.trim() : '';
  const useLocal = raw === 'local';
  const clean = useLocal ? '' : raw.replace(/\/+$/, '');
  if (clean && !/^https?:\/\//i.test(clean)) {
    return { ok: false, error: 'The server URL must start with http:// or https://' };
  }
  const config = readConfig();
  config.serverUrl = clean;
  config.useLocalServer = useLocal;
  writeConfig(config);
  log(`Server URL set to: ${clean || (useLocal ? '(built-in local server)' : DEFAULT_HOSTED_URL)}. Restarting Halune.`);
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 300);
  return { ok: true };
});

// Only one copy of Halune may run, so two copies never fight over the local server or installer.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = [...windows][0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(async () => {
    // Keep the Windows title bar and menu bar dark, not white.
    nativeTheme.themeSource = 'dark';
    buildMenu();
    setupUpdater();
    // Loading screen: check for updates first, install a found update, then open Halune.
    showSplash();
    await runStartupUpdate();
    setSplash('Starting Halune...', null);
    await resolveLaunchUrl();
    createWindow({ accountWindow: false });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow({ accountWindow: false });
    });
  });
}

app.on('before-quit', () => {
  stopLocalServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (err) => log(`Uncaught exception: ${err && err.stack ? err.stack : err}`));
process.on('unhandledRejection', (err) => log(`Unhandled rejection: ${err && err.stack ? err.stack : err}`));
