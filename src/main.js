const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  screen,
  nativeImage,
  clipboard
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { PetNetworkManager } = require('./network-manager');

// Transparent, click-through canvases can disappear on some Windows GPU/driver
// combinations. Software compositing is a little less efficient but is much
// more reliable for a small desktop pet.
app.disableHardwareAcceleration();

let overlay;
let tray;
let scanner;
let networkPanel;
let networkManager;
const remoteDisplayAssignments = new Map();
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
  const primaryDisplay = screen.getPrimaryDisplay();
  const primary = primaryDisplay.bounds;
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
    },
    displays: displays.map((display, index) => ({
      id: display.id,
      index,
      role: display.id === primaryDisplay.id ? 'primary' : 'secondary',
      x: display.bounds.x - left,
      y: display.bounds.y - top,
      width: display.bounds.width,
      height: display.bounds.height,
      scaleFactor: display.scaleFactor,
      workArea: {
        x: display.workArea.x - left,
        y: display.workArea.y - top,
        width: display.workArea.width,
        height: display.workArea.height
      }
    }))
  };
}

function loadNetworkIdentity() {
  const identityPath = path.join(app.getPath('userData'), 'network-identity.json');
  try {
    const saved = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
    if (typeof saved.userId === 'string' && typeof saved.petId === 'string') return saved;
  } catch {
    // Create a stable local identity below.
  }
  const userId = crypto.randomUUID();
  const identity = {
    userId,
    petId: `pet-${userId}`,
    displayName: os.hostname().slice(0, 40)
  };
  fs.mkdirSync(path.dirname(identityPath), { recursive: true });
  fs.writeFileSync(identityPath, JSON.stringify(identity, null, 2), 'utf8');
  return identity;
}

function loadPetAsset() {
  const assetPath = path.join(__dirname, '..', 'assets', 'pet.png');
  const data = fs.readFileSync(assetPath);
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType: 'image/png',
    dataUrl: `data:image/png;base64,${data.toString('base64')}`
  };
}

function sendNetworkStatus(status = networkManager?.status()) {
  if (!status) return;
  if (networkPanel && !networkPanel.isDestroyed()) {
    networkPanel.webContents.send('network:status', status);
  }
}

function createNetworkManager() {
  networkManager = new PetNetworkManager({
    identity: loadNetworkIdentity(),
    asset: loadPetAsset()
  });
  networkManager.on('remote-pet-snapshot', (pet) => {
    const availableDisplays = screen.getAllDisplays();
    const assignedId = remoteDisplayAssignments.get(pet.petId);
    const assignedDisplay = availableDisplays.find((display) => display.id === assignedId) ||
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    remoteDisplayAssignments.set(pet.petId, assignedDisplay.id);
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('network:remote-pet', {
        ...pet,
        targetDisplayId: assignedDisplay.id
      });
    }
  });
  networkManager.on('remote-pet-removed', (petId) => {
    remoteDisplayAssignments.delete(petId);
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('network:remote-pet-removed', petId);
  });
  networkManager.on('pet-interaction', (event) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('network:pet-interaction', {
        ...event,
        targetLocal: event.targetPetId === networkManager.identity.petId
      });
    }
  });
  networkManager.on('status', sendNetworkStatus);
}

function createNetworkPanel() {
  if (networkPanel && !networkPanel.isDestroyed()) {
    networkPanel.show();
    networkPanel.focus();
    return;
  }
  networkPanel = new BrowserWindow({
    width: 620,
    height: 650,
    minWidth: 520,
    minHeight: 560,
    title: '桌宠网络',
    backgroundColor: '#17110c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'network-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  networkPanel.loadFile(path.join(__dirname, 'network-panel.html'));
  networkPanel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  networkPanel.webContents.on('will-navigate', (event) => event.preventDefault());
  networkPanel.webContents.on('did-finish-load', () => sendNetworkStatus());
  networkPanel.on('closed', () => { networkPanel = null; });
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
    { label: '桌宠网络…', click: createNetworkPanel },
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

ipcMain.on('show-remote-pet-menu', (_event, targetPetId) => {
  if (typeof targetPetId !== 'string' || targetPetId.length > 100) return;
  const interact = (action) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('remote-interaction-command', { targetPetId, action });
    }
  };
  Menu.buildFromTemplate([
    { label: '🔨 锤一下', click: () => interact('punch') },
    { label: '❤️ 送爱心', click: () => interact('heart') }
  ]).popup({ window: overlay });
});

ipcMain.on('network:pet-snapshot', (_event, snapshot) => {
  networkManager?.updateLocalPet(snapshot);
});

ipcMain.on('network:send-interaction', (_event, targetPetId, action) => {
  networkManager?.sendInteraction(targetPetId, action);
});

ipcMain.handle('network:get-status', () => networkManager?.status() || null);
ipcMain.handle('network:start-server', async (_event, port) => {
  try {
    await networkManager.startServer(Number(port));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('network:connect', (_event, url) => {
  try {
    return { ok: true, url: networkManager.connect(url) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('network:disconnect', (_event, url) => {
  try {
    networkManager.disconnect(url);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('network:copy', (_event, text) => {
  if (typeof text === 'string' && text.length < 1000) clipboard.writeText(text);
  return { ok: true };
});

app.whenReady().then(async () => {
  createNetworkManager();
  createOverlay();
  if (!smokeTest) createTray();
  startWindowScanner();
  if (!smokeTest) {
    try {
      await networkManager.startServer(17654);
    } catch (error) {
      console.error(`NETWORK_SERVER_FAILED ${error.message}`);
    }
  }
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
  networkManager?.shutdown().catch(() => {});
});

app.on('activate', () => {
  if (overlay) overlay.showInactive();
});
