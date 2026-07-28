const { app, BrowserWindow, Menu, Tray, ipcMain, screen, nativeImage } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

// Transparent, click-through canvases can disappear on some Windows GPU/driver
// combinations. Software compositing is a little less efficient but is much
// more reliable for a small desktop pet.
app.disableHardwareAcceleration();

let overlay;
let tray;
let scanner;
let isQuitting = false;
const smokeTest = process.argv.includes('--smoke-test');
if (smokeTest) {
  app.setPath('userData', path.join(app.getPath('temp'), 'angry-owl-pet-smoke'));
}

function virtualDesktopBounds() {
  const displays = screen.getAllDisplays();
  const left = Math.min(...displays.map((d) => d.bounds.x));
  const top = Math.min(...displays.map((d) => d.bounds.y));
  const right = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width));
  const bottom = Math.max(...displays.map((d) => d.bounds.y + d.bounds.height));
  const primary = screen.getPrimaryDisplay().bounds;
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    primary: {
      x: primary.x - left,
      y: primary.y - top,
      width: primary.width,
      height: primary.height
    }
  };
}

function sendDesktopBounds() {
  if (!overlay || overlay.isDestroyed()) return;
  const bounds = virtualDesktopBounds();
  overlay.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  overlay.webContents.send('desktop-bounds', bounds);
}

function createOverlay() {
  const bounds = virtualDesktopBounds();
  overlay = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, 'index.html'));
  overlay.once('ready-to-show', () => {
    if (!overlay || overlay.isDestroyed()) return;
    overlay.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height
    });
    overlay.showInactive();
  });
  overlay.webContents.on('did-finish-load', () => {
    overlay.webContents.send('desktop-bounds', bounds);
    if (smokeTest) {
      setTimeout(async () => {
        try {
          const state = await overlay.webContents.executeJavaScript(`(async () => {
            const canvas = document.getElementById('world');
            const before = { ...window.__petDebug.sling };
            const moveX = before.x < window.innerWidth / 2 ? 120 : -120;
            const moveY = before.y > 180 ? -75 : 75;
            window.dispatchEvent(new MouseEvent('mousedown', {
              clientX: before.x,
              clientY: before.y + 5,
              button: 0,
              bubbles: true
            }));
            window.dispatchEvent(new MouseEvent('mousemove', {
              clientX: before.x + moveX,
              clientY: before.y + moveY,
              button: 0,
              bubbles: true
            }));
            window.dispatchEvent(new MouseEvent('mouseup', {
              clientX: before.x + moveX,
              clientY: before.y + moveY,
              button: 0,
              bubbles: true
            }));
            await new Promise((resolve) => setTimeout(resolve, 80));
            const after = { ...window.__petDebug.sling };
            const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            let painted = false;
            for (let i = 3; i < data.length; i += 4) {
              if (data[i] > 0) { painted = true; break; }
            }
            return {
              canvas: Boolean(canvas),
              painted,
              slingMoved: Math.hypot(after.x - before.x, after.y - before.y) > 50,
              skillPromptPresent: Boolean(document.getElementById('skill')) ||
                document.body.innerText.includes('本次技能'),
              debug: window.__petDebug || null,
              viewport: [window.innerWidth, window.innerHeight]
            };
          })()`);
          console.log(`SMOKE_OK ${JSON.stringify(state)}`);
          if (!state.canvas || !state.painted || !state.debug ||
              state.debug.frames < 1 || !state.debug.spriteLoaded ||
              !state.debug.stateMachine || !state.debug.state ||
              !state.debug.selfTestPassed || state.debug.stateCount < 19 ||
              !state.debug.slingMovable || !state.slingMoved ||
              state.skillPromptPresent) {
            throw new Error('Renderer did not initialize the desktop pet');
          }
          isQuitting = true;
          app.quit();
        } catch (error) {
          console.error(`SMOKE_FAILED ${error.message}`);
          app.exit(1);
        }
      }, 1800);
    }
  });
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', (event) => event.preventDefault());
  overlay.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      overlay.hide();
    }
  });
}

function scannerPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'runtime', 'window-scanner.ps1')
    : path.join(__dirname, '..', 'runtime', 'window-scanner.ps1');
}

function startWindowScanner() {
  stopWindowScanner();
  scanner = spawn('powershell.exe', [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scannerPath(),
    '-ExcludedProcessId',
    String(process.pid)
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });

  const lines = readline.createInterface({ input: scanner.stdout });
  lines.on('line', (line) => {
    if (!overlay || overlay.isDestroyed() || !line.trim()) return;
    try {
      const windows = JSON.parse(line);
      overlay.webContents.send('window-rects', Array.isArray(windows) ? windows : []);
    } catch {
      // Ignore a partial line; the next scan replaces it.
    }
  });
  scanner.once('exit', () => {
    scanner = null;
    if (!isQuitting) setTimeout(startWindowScanner, 1500);
  });
}

function stopWindowScanner() {
  if (scanner && !scanner.killed) scanner.kill();
  scanner = null;
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'pet.png')).resize({
    width: 20,
    height: 20,
    quality: 'best'
  });
  tray = new Tray(icon);
  tray.setToolTip('愤怒小橙鸟桌宠');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '显示桌宠',
      click: () => {
        overlay.showInactive();
        sendDesktopBounds();
      }
    },
    { label: '把小鸟送回弹弓', click: () => overlay.webContents.send('pet-command', 'reset') },
    { label: '随机发射一次', click: () => overlay.webContents.send('pet-command', 'launch') },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => overlay.webContents.send('pet-command', 'reset'));
}

ipcMain.on('pointer-mode', (_event, interactive) => {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!Boolean(interactive), { forward: true });
});

ipcMain.on('show-pet-menu', () => {
  const menu = Menu.buildFromTemplate([
    { label: '回到弹弓', click: () => overlay.webContents.send('pet-command', 'reset') },
    { label: '随机发射', click: () => overlay.webContents.send('pet-command', 'launch') },
    { type: 'separator' },
    { label: '退出桌宠', click: () => { isQuitting = true; app.quit(); } }
  ]);
  menu.popup({ window: overlay });
});

app.whenReady().then(() => {
  createOverlay();
  if (!smokeTest) createTray();
  startWindowScanner();
  screen.on('display-added', sendDesktopBounds);
  screen.on('display-removed', sendDesktopBounds);
  screen.on('display-metrics-changed', sendDesktopBounds);
});

app.on('window-all-closed', () => {
  // Tray application: remain alive until the explicit Quit action.
});

app.on('before-quit', () => {
  isQuitting = true;
  stopWindowScanner();
});

app.on('activate', () => {
  if (overlay) overlay.showInactive();
});
