const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  screen,
  nativeImage,
  clipboard,
  dialog
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { PetNetworkManager } = require('./network-manager');
const { checkDesktopUpdate, downloadAndLaunchDesktopUpdate } = require('./desktop-update');

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';

// Transparent, click-through canvases can disappear on some Windows GPU/driver
// combinations. Software compositing is a little less efficient but is much
// more reliable for a small desktop pet.
if (isWindows) app.disableHardwareAcceleration();

// Keep the macOS app out of the Dock while it runs as a menu-bar desktop pet.
if (isMac) app.setActivationPolicy('accessory');

let overlay;
let tray;
let networkPanel;
let networkManager;
let petProfile;
let selectedDisplayId = null;
let connectionHistory = [];
const recordedOpenConnections = new Set();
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
  const selectedDisplay = displays.find((display) => String(display.id) === String(selectedDisplayId)) ||
    primaryDisplay;
  selectedDisplayId = selectedDisplay.id;
  const primary = primaryDisplay.bounds;
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    selectedDisplayId: selectedDisplay.id,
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

function displayPreferencePath() {
  return path.join(app.getPath('userData'), 'display-preference.json');
}

function loadDisplayPreference() {
  try {
    const saved = JSON.parse(fs.readFileSync(displayPreferencePath(), 'utf8'));
    if (saved?.displayId !== undefined && saved?.displayId !== null) {
      selectedDisplayId = saved.displayId;
    }
  } catch {
    // The primary display is selected when there is no valid saved preference.
  }
}

function saveDisplayPreference() {
  const preferencePath = displayPreferencePath();
  fs.mkdirSync(path.dirname(preferencePath), { recursive: true });
  fs.writeFileSync(preferencePath, JSON.stringify({ displayId: selectedDisplayId }, null, 2), 'utf8');
}

function connectionHistoryPath() {
  return path.join(app.getPath('userData'), 'connection-history.json');
}

function loadConnectionHistory() {
  try {
    const saved = JSON.parse(fs.readFileSync(connectionHistoryPath(), 'utf8'));
    if (!Array.isArray(saved)) return;
    connectionHistory = saved
      .filter((entry) => entry && typeof entry.url === 'string')
      .map((entry) => ({
        url: entry.url,
        lastConnectedAt: Number(entry.lastConnectedAt) || 0
      }))
      .slice(0, 20);
  } catch {
    connectionHistory = [];
  }
}

function saveConnectionHistory() {
  const historyPath = connectionHistoryPath();
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  fs.writeFileSync(historyPath, JSON.stringify(connectionHistory, null, 2), 'utf8');
}

function rememberOpenConnections(status) {
  const openUrls = new Set(
    status.outbound
      .filter((connection) => connection.state === 'OPEN')
      .map((connection) => connection.url)
  );
  for (const url of openUrls) {
    if (recordedOpenConnections.has(url)) continue;
    recordedOpenConnections.add(url);
    connectionHistory = [
      { url, lastConnectedAt: Date.now() },
      ...connectionHistory.filter((entry) => entry.url !== url)
    ].slice(0, 20);
    saveConnectionHistory();
  }
  for (const url of recordedOpenConnections) {
    if (!openUrls.has(url)) recordedOpenConnections.delete(url);
  }
}

function networkStatus(status = networkManager?.status()) {
  if (!status) return null;
  return {
    ...status,
    connectionHistory: connectionHistory.map((entry) => ({ ...entry }))
  };
}

function selectDisplay(displayId) {
  const display = screen.getAllDisplays().find((candidate) =>
    String(candidate.id) === String(displayId)
  );
  if (!display) return;
  selectedDisplayId = display.id;
  remoteDisplayAssignments.clear();
  saveDisplayPreference();
  sendDesktopBounds();
  refreshTrayMenu();
}

function displayMenuItems() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((display, index) => ({
    label: `显示器 ${index + 1}${display.id === primaryId ? '（主显示器）' : ''} · ` +
      `${display.bounds.width}×${display.bounds.height}`,
    type: 'radio',
    checked: String(display.id) === String(selectedDisplayId),
    click: () => selectDisplay(display.id)
  }));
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

function imageAsset(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
  };
  const mimeType = mimeTypes[extension];
  if (!mimeType) throw new Error('宠物素材仅支持 PNG、JPEG 或 WebP');
  const data = fs.readFileSync(filePath);
  if (data.length > 850000) throw new Error('单张宠物素材不能超过 850 KB');
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${data.toString('base64')}`
  };
}

function defaultPetProfile() {
  return {
    version: 1,
    name: '愤怒小橙鸟',
    pet: imageAsset(path.join(__dirname, '..', 'assets', 'pet.png'))
  };
}

function normalizePetProfile(manifest, manifestPath) {
  if (!manifest || typeof manifest !== 'object') throw new Error('宠物包格式无效');
  const baseDirectory = path.dirname(manifestPath);
  const petImage = String(manifest.pet?.image || manifest.image || '').trim();
  if (!petImage) throw new Error('宠物包缺少 pet.image');
  return {
    version: 1,
    name: String(manifest.name || path.basename(manifestPath, path.extname(manifestPath))).slice(0, 60),
    pet: imageAsset(path.resolve(baseDirectory, petImage))
  };
}

function petPreferencePath() {
  return path.join(app.getPath('userData'), 'pet-preference.json');
}

function loadPetProfile() {
  try {
    const saved = JSON.parse(fs.readFileSync(petPreferencePath(), 'utf8'));
    if (typeof saved.path === 'string') return loadPetProfileFromPath(saved.path);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`PET_PROFILE_FALLBACK ${error.message}`);
  }
  return defaultPetProfile();
}

function loadPetProfileFromPath(filePath) {
  if (path.extname(filePath).toLowerCase() === '.json') {
    const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return normalizePetProfile(manifest, filePath);
  }
  return {
    version: 1,
    name: path.basename(filePath, path.extname(filePath)).slice(0, 60),
    pet: imageAsset(filePath)
  };
}

function profileNetworkAsset(profile = petProfile) {
  return {
    ...profile.pet,
    profile: {
      version: profile.version,
      name: profile.name
    }
  };
}

function sendPetProfile() {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('pet-profile', petProfile);
}

async function choosePetProfile() {
  const result = await dialog.showOpenDialog({
    title: '选择宠物包或宠物图片',
    properties: ['openFile'],
    filters: [
      { name: '宠物包或图片', extensions: ['pet.json', 'json', 'png', 'jpg', 'jpeg', 'webp'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) return;
  try {
    petProfile = loadPetProfileFromPath(result.filePaths[0]);
    fs.mkdirSync(path.dirname(petPreferencePath()), { recursive: true });
    fs.writeFileSync(petPreferencePath(), JSON.stringify({ path: result.filePaths[0] }, null, 2));
    networkManager?.setAsset(profileNetworkAsset());
    sendPetProfile();
    refreshTrayMenu();
  } catch (error) {
    dialog.showErrorBox('无法加载宠物', error.message);
  }
}

function resetPetProfile() {
  petProfile = defaultPetProfile();
  try {
    fs.unlinkSync(petPreferencePath());
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  networkManager?.setAsset(profileNetworkAsset());
  sendPetProfile();
  refreshTrayMenu();
}

function sendNetworkStatus(status = networkManager?.status()) {
  const value = networkStatus(status);
  if (!value) return;
  if (networkPanel && !networkPanel.isDestroyed()) {
    networkPanel.webContents.send('network:status', value);
  }
}

function createNetworkManager() {
  networkManager = new PetNetworkManager({
    identity: loadNetworkIdentity(),
    asset: profileNetworkAsset()
  });
  networkManager.on('remote-pet-snapshot', (pet) => {
    const availableDisplays = screen.getAllDisplays();
    const assignedId = remoteDisplayAssignments.get(pet.petId);
    const selectedDisplay = availableDisplays.find((display) =>
      String(display.id) === String(selectedDisplayId)
    );
    const assignedDisplay = availableDisplays.find((display) => display.id === assignedId) ||
      selectedDisplay ||
      screen.getPrimaryDisplay();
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
  networkManager.on('status', (status) => {
    rememberOpenConnections(status);
    sendNetworkStatus(status);
  });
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
    title: '',
    icon: path.join(__dirname, '..', 'assets', 'pet.png'),
    backgroundColor: '#17110c',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#ffe2ba',
      height: 44
    },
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
    sendPetProfile();
    if (smokeTest) {
      setTimeout(async () => {
        try {
          const initialState = await overlay.webContents.executeJavaScript(`({
            state: window.__petDebug.state,
            launchObjectVisible: window.__petDebug.launchObjectVisible
          })`);
          overlay.webContents.send('pet-command', 'reset');
          const state = await overlay.webContents.executeJavaScript(`(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            const canvas = document.getElementById('world');
            const before = { ...window.__petDebug.pet };
            const launchVisibleBefore = window.__petDebug.launchObjectVisible;
            const moveX = before.x < window.innerWidth / 2 ? 120 : -120;
            const moveY = before.y > 180 ? -75 : 75;
            window.dispatchEvent(new MouseEvent('mousedown', {
              clientX: before.x,
              clientY: before.y,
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
            const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            let painted = false;
            for (let i = 3; i < data.length; i += 4) {
              if (data[i] > 0) { painted = true; break; }
            }
            return {
              canvas: Boolean(canvas),
              painted,
              initialState: ${JSON.stringify(initialState)},
              launchVisibleBefore,
              stateActionTriggered: window.__petDebug.state !== 'sling-ready',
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
              !state.debug.coordinateMappingSelfTestPassed ||
              state.debug.launchObjectVisible || !state.debug.stateActionLaunch ||
              !state.debug.petCollisionEngine ||
              !state.debug.collisionEngineSelfTestPassed ||
              state.initialState.state !== 'idle' ||
              state.initialState.launchObjectVisible ||
              !state.launchVisibleBefore ||
              !state.stateActionTriggered ||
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

function maybeOfferDesktopUpdate() {
  if (smokeTest || !app.isPackaged || process.mas) return;
  setTimeout(async () => {
    let update;
    try {
      update = await checkDesktopUpdate(app.getVersion());
    } catch (error) {
      console.error(`UPDATE_CHECK_FAILED ${error.message}`);
      return;
    }
    if (!update.ok || update.upToDate) return;

    const choice = await dialog.showMessageBox(overlay, {
      type: 'info',
      buttons: ['下载并安装', '稍后'],
      defaultId: 0,
      cancelId: 1,
      title: '发现桌宠更新',
      message: `发现 v${update.latestVersion}，当前版本为 v${update.currentVersion}。`,
      detail: '安装包会先下载并校验 SHA-256；校验成功后，应用将退出并完成更新。',
    });
    if (choice.response !== 0) return;

    try {
      await downloadAndLaunchDesktopUpdate(update.latestTag);
      isQuitting = true;
      app.quit();
    } catch (error) {
      console.error(`UPDATE_INSTALL_FAILED ${error.message}`);
      await dialog.showMessageBox(overlay, {
        type: 'error',
        title: '更新失败',
        message: '无法安全安装更新。',
        detail: error.message,
      });
    }
  }, 5_000);
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'pet.png')).resize({
    width: 20,
    height: 20,
    quality: 'best'
  });
  tray = new Tray(icon);
  tray.setToolTip('愤怒小橙鸟桌宠');
  refreshTrayMenu();
  tray.on('double-click', () => overlay.webContents.send('pet-command', 'reset'));
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '显示桌宠',
      click: () => {
        overlay.showInactive();
        sendDesktopBounds();
      }
    },
    { label: '让宠物进入弹射状态', click: () => overlay.webContents.send('pet-command', 'reset') },
    { label: `当前宠物：${petProfile?.name || '默认宠物'}`, enabled: false },
    { label: '选择宠物包或图片…', click: choosePetProfile },
    { label: '恢复默认宠物', click: resetPetProfile },
    { label: '切换显示器', submenu: displayMenuItems() },
    { label: '桌宠网络…', click: createNetworkPanel },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } }
  ]));
}

ipcMain.on('pointer-mode', (_event, interactive) => {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!Boolean(interactive), { forward: true });
});

ipcMain.on('show-pet-menu', () => {
  const menu = Menu.buildFromTemplate([
    { label: '进入弹射状态', click: () => overlay.webContents.send('pet-command', 'reset') },
    { label: '选择宠物包或图片…', click: choosePetProfile },
    { label: '切换显示器', submenu: displayMenuItems() },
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

ipcMain.handle('network:get-status', () => networkStatus());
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
ipcMain.handle('network:remove-history', (_event, url) => {
  if (typeof url !== 'string' || url.length > 2048) return { ok: false };
  connectionHistory = connectionHistory.filter((entry) => entry.url !== url);
  saveConnectionHistory();
  sendNetworkStatus();
  return { ok: true };
});
ipcMain.handle('network:copy', (_event, text) => {
  if (typeof text === 'string' && text.length < 1000) clipboard.writeText(text);
  return { ok: true };
});

app.whenReady().then(async () => {
  loadDisplayPreference();
  petProfile = loadPetProfile();
  loadConnectionHistory();
  createNetworkManager();
  createOverlay();
  if (!smokeTest) createTray();
  maybeOfferDesktopUpdate();
  if (!smokeTest) {
    try {
      await networkManager.startServer(17654);
    } catch (error) {
      console.error(`NETWORK_SERVER_FAILED ${error.message}`);
    }
  }
  const handleDisplayChange = () => {
    sendDesktopBounds();
    refreshTrayMenu();
  };
  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  screen.on('display-metrics-changed', handleDisplayChange);
});

app.on('window-all-closed', () => {
  // Tray application: remain alive until the explicit Quit action.
});

app.on('before-quit', () => {
  isQuitting = true;
  networkManager?.shutdown().catch(() => {});
});

app.on('activate', () => {
  if (overlay) overlay.showInactive();
});
