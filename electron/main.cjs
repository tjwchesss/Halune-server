const { app, BrowserWindow, Menu, shell, ipcMain, dialog, Notification, nativeTheme } = require('electron');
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

/** Saved hosted server URL, or '' when Halune should use its built-in local server. */
function configuredUrl() {
  const envServer = process.env.HALUNE_SERVER_URL || process.env.ROVLO_SERVER_URL;
  if (envServer) return envServer.trim().replace(/\/+$/, '');
  const config = readConfig();
  return typeof config.serverUrl === 'string' ? config.serverUrl.trim().replace(/\/+$/, '') : '';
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
  });

  autoUpdater.on('update-downloaded', (info) => {
    log(`Update ${info && info.version} downloaded.`);
    manualUpdateCheck = false;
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
    },
  };
  if (accountWindow) {
    accountWindowCounter += 1;
    options.webPreferences.partition = `rovlo-account-${Date.now()}-${accountWindowCounter}`;
  }
  const win = new BrowserWindow(options);
  windows.add(win);
  attachNavigationRules(win);
  // The menu bar is hidden by default. The renderer shows it only when the app owner is signed in.
  win.setAutoHideMenuBar(false);
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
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
// Desktop notification for new messages. Windows shows it at the bottom of the screen, even when Halune is minimised.
ipcMain.handle('rovlo:notify', (_event, payload) => {
  try {
    if (!Notification.isSupported()) return false;
    const title = typeof payload?.title === 'string' ? payload.title.slice(0, 120) : 'Halune';
    const body = typeof payload?.body === 'string' ? payload.body.slice(0, 240) : '';
    const n = new Notification({ title, body, icon: iconPath(), silent: true });
    n.on('click', () => {
      const win = BrowserWindow.getFocusedWindow() || [...windows][0];
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (payload?.channelId) win.webContents.send('rovlo:open-channel', { channelId: payload.channelId, serverId: payload.serverId, dmId: payload.dmId });
    });
    n.show();
    return true;
  } catch (err) {
    log(`Notification failed: ${err && err.message ? err.message : err}`);
    return false;
  }
});

ipcMain.handle('rovlo:open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
});
ipcMain.handle('rovlo:set-server-url', (_event, url) => {
  const clean = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';
  if (clean && !/^https?:\/\//i.test(clean)) {
    return { ok: false, error: 'The server URL must start with http:// or https://' };
  }
  const config = readConfig();
  config.serverUrl = clean;
  writeConfig(config);
  log(`Server URL set to: ${clean || '(built-in local server)'}. Restarting Halune.`);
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
    await resolveLaunchUrl();
    createWindow({ accountWindow: false });
    setupUpdater();
    // Check once after start and only ask the user; nothing installs on its own.
    setTimeout(() => checkForUpdates({ manual: false }), 15000);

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
