const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, dialog, session, shell, systemPreferences } = require('electron');
const { startStaticServer } = require('./staticServer.cjs');

let mainWindow = null;
let embeddedServer = null;
let trustedOrigin = null;

function isTrustedUrl(rawUrl) {
  if (!trustedOrigin || !rawUrl) return false;
  try {
    return new URL(rawUrl).origin === trustedOrigin;
  } catch {
    return false;
  }
}

function configurePermissions(targetOrigin) {
  const defaultSession = session.defaultSession;
  const allowedMedia = new Set(['media', 'videoCapture', 'audioCapture', 'fullscreen']);

  defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (!allowedMedia.has(permission)) return false;
    try {
      return new URL(requestingOrigin).origin === targetOrigin;
    } catch {
      return requestingOrigin === '';
    }
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const pageUrl = webContents ? webContents.getURL() : '';
    const allowed = allowedMedia.has(permission) && isTrustedUrl(pageUrl);
    callback(allowed);
  });
}

async function requestMacCameraAccessIfNeeded() {
  if (process.platform !== 'darwin') return;
  if (typeof systemPreferences.askForMediaAccess !== 'function') return;
  try {
    const status = systemPreferences.getMediaAccessStatus('camera');
    if (status === 'not-determined') {
      await systemPreferences.askForMediaAccess('camera');
    }
  } catch {
    // Continue gracefully; renderer shows camera instructions if denied
  }
}

async function resolveStartUrl() {
  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    trustedOrigin = new URL(devUrl).origin;
    return devUrl;
  }

  const distDir = path.resolve(__dirname, '..', 'dist');
  const indexHtml = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error(
      'پوشه خروجی برنامه (dist) پیدا نشد. لطفاً ابتدا دستور npm run build را اجرا کنید.',
    );
  }

  embeddedServer = await startStaticServer(distDir);
  trustedOrigin = embeddedServer.origin;
  return embeddedServer.url;
}

async function createMainWindow() {
  await requestMacCameraAccessIfNeeded();
  const startUrl = await resolveStartUrl();
  configurePermissions(trustedOrigin);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 860,
    minHeight: 620,
    title: 'چهره‌نگار — تشخیص و شناسایی چهره',
    backgroundColor: '#F5F6F8',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Open external links in OS browser instead of spawning Electron popups
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  // Keep the app locked to its own origin
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedUrl(targetUrl)) {
      event.preventDefault();
      try {
        const parsed = new URL(targetUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void shell.openExternal(targetUrl);
        }
      } catch {
        // Ignore malformed URLs
      }
    }
  });

  await mainWindow.loadURL(startUrl);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      await createMainWindow();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطای ناشناخته در اجرای برنامه دسکتاپ.';
      dialog.showErrorBox('چهره‌نگار', message);
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (embeddedServer) {
      const serverToClose = embeddedServer;
      embeddedServer = null;
      void serverToClose.close();
    }
  });
}
