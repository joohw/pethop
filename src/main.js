const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  screen,
  nativeImage,
  dialog
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { PetNetworkManager } = require('./network-manager');
const { checkDesktopUpdate, downloadAndLaunchDesktopUpdate } = require('./desktop-update');
const { gameLabel, isNetworkGame } = require('./game-catalog');
const { installPetArchive, installPetManifest } = require('./pet-package-archive');
const { loadInstalledPets, registerInstalledPet } = require('./pet-library');

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const BUILT_IN_PETS = Object.freeze([
  {
    id: 'orange-owl',
    name: '橙色猫头鹰',
    manifestPath: path.join(
      __dirname,
      '..',
      'assets',
      'pets',
      'default',
      'default.pet.json'
    )
  },
  {
    id: 'aurora-owl',
    name: '极光雪鸮',
    manifestPath: path.join(
      __dirname,
      '..',
      'assets',
      'pets',
      'aurora-owl',
      'aurora-owl.pet.json'
    )
  }
]);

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
let petProfileSelection = { kind: 'built-in', id: 'orange-owl' };
let selectedDisplayId = null;
const remoteDisplayAssignments = new Map();
let isQuitting = false;
let availableDesktopUpdate = null;
let desktopUpdateDialogOpen = false;
let desktopUpdateInstallInProgress = false;
const smokeTest = process.argv.includes('--smoke-test');
if (smokeTest) {
  app.setPath('userData', path.join(app.getPath('temp'), 'pethop-smoke'));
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

function networkStatus(status = networkManager?.status()) {
  return status || null;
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
  const identityPath = networkIdentityPath();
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
  saveNetworkIdentity(identity);
  return identity;
}

function networkIdentityPath() {
  return path.join(app.getPath('userData'), 'network-identity.json');
}

function saveNetworkIdentity(identity) {
  const identityPath = networkIdentityPath();
  fs.mkdirSync(path.dirname(identityPath), { recursive: true });
  fs.writeFileSync(identityPath, JSON.stringify(identity, null, 2), 'utf8');
}

function normalizeDisplayName(value) {
  if (typeof value !== 'string') throw new Error('显示名称必须是文本');
  const displayName = value.trim();
  if (!displayName) throw new Error('显示名称不能为空');
  if (displayName.length > 40) throw new Error('显示名称不能超过 40 个字符');
  return displayName;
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
  if (data.length > 900000) throw new Error('宠物 atlas 不能超过 900 KB');
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${data.toString('base64')}`
  };
}

function defaultPetProfile() {
  return builtInPetProfile('orange-owl');
}

function builtInPetProfile(id) {
  const definition = BUILT_IN_PETS.find((pet) => pet.id === id);
  if (!definition) throw new Error(`内置宠物不存在：${id}`);
  return normalizePetProfile(
    JSON.parse(fs.readFileSync(definition.manifestPath, 'utf8')),
    definition.manifestPath
  );
}

function normalizePetProfile(manifest, manifestPath) {
  if (!manifest || typeof manifest !== 'object') throw new Error('宠物包格式无效');
  if (Number(manifest.formatVersion) !== 3) {
    throw new Error('pethop 只支持 formatVersion 3 宠物包');
  }
  const baseDirectory = path.dirname(manifestPath);
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('宠物 ID 必须使用小写 kebab-case');
  const sprite = manifest.sprite;
  if (!sprite || Number(sprite.cellWidth) !== 192 ||
      Number(sprite.cellHeight) !== 208 || Number(sprite.columns) !== 8) {
    throw new Error('宠物精灵图必须使用 192×208 单格和 8 列布局');
  }
  const animations = normalizePetAnimations(manifest.animations);
  const image = String(sprite.image || '').trim();
  if (!image) throw new Error('宠物包缺少 sprite.image');
  const asset = imageAsset(path.resolve(baseDirectory, image));
  return {
    formatVersion: 3,
    id,
    name: String(manifest.name || path.basename(manifestPath, path.extname(manifestPath))).slice(0, 60),
    pet: {
      ...asset,
      sprite: {
        cellWidth: 192,
        cellHeight: 208,
        columns: 8,
        anchor: {
          x: Math.max(0, Math.min(1, Number(sprite.anchor?.x) || 0.5)),
          y: Math.max(0, Math.min(1, Number(sprite.anchor?.y) || 0.9))
        }
      },
      animations,
      defaultAnimation: 'idle'
    }
  };
}

function normalizePetAnimations(value) {
  const allowedRows = new Map([
    ['idle', 0],
    ['move-right', 1],
    ['move-left', 2],
    ['move-up', 3],
    ['move-down', 4],
    ['hit', 5],
    ['dizzy', 6],
    ['sleep', 7],
    ['interact', 8]
  ]);
  const animations = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('宠物包缺少 animations');
  }
  for (const [name, definition] of Object.entries(value)) {
    if (!allowedRows.has(name) || !definition || typeof definition !== 'object') {
      throw new Error(`无效一级动画：${name}`);
    }
    if (definition.source !== undefined) {
      const source = String(definition.source);
      if (!allowedRows.has(source)) throw new Error(`动画 ${name} 引用了无效来源`);
      animations[name] = { source, flipX: Boolean(definition.flipX) };
      continue;
    }
    const frames = definition.frames;
    if (Number(definition.row) !== allowedRows.get(name) ||
        !Array.isArray(frames) || frames.length < 1 || frames.length > 8 ||
        frames.some((frame) => !Number.isInteger(frame) || frame < 0 || frame > 7)) {
      throw new Error(`动画 ${name} 的行或帧定义无效`);
    }
    const fps = Number(definition.fps);
    if (!Number.isFinite(fps) || fps <= 0 || fps > 30) throw new Error(`动画 ${name} 的 fps 无效`);
    const playback = String(definition.playback);
    if (!['loop', 'once', 'once-hold'].includes(playback)) {
      throw new Error(`动画 ${name} 的 playback 无效`);
    }
    animations[name] = {
      row: allowedRows.get(name),
      frames: frames.slice(),
      fps,
      playback
    };
  }
  if (!animations.idle || !animations['move-right']) {
    throw new Error('宠物包必须提供 idle 和 move-right');
  }
  for (const [name, definition] of Object.entries(animations)) {
    if (definition.source && !animations[definition.source]) {
      throw new Error(`动画 ${name} 的来源不存在：${definition.source}`);
    }
  }
  return animations;
}

function petPreferencePath() {
  return path.join(app.getPath('userData'), 'pet-preference.json');
}

function installedPetDirectory() {
  return path.join(app.getPath('userData'), 'pets');
}

function petLibraryPath() {
  return path.join(app.getPath('userData'), 'pet-library.json');
}

function installedPetProfiles() {
  return loadInstalledPets(
    petLibraryPath(),
    installedPetDirectory(),
    loadPetProfileFromPath
  );
}

function loadPetProfile() {
  try {
    const saved = JSON.parse(fs.readFileSync(petPreferencePath(), 'utf8'));
    if (typeof saved.builtInId === 'string') {
      const profile = builtInPetProfile(saved.builtInId);
      petProfileSelection = { kind: 'built-in', id: saved.builtInId };
      return profile;
    }
    if (typeof saved.installedPetId === 'string') {
      const installed = installedPetProfiles().find((pet) => pet.id === saved.installedPetId);
      if (!installed) throw new Error(`已导入宠物不存在：${saved.installedPetId}`);
      petProfileSelection = {
        kind: 'installed',
        id: installed.id,
        path: installed.manifestPath
      };
      return installed.profile;
    }
    if (typeof saved.path === 'string') {
      const profile = loadPetProfileFromPath(saved.path);
      petProfileSelection = { kind: 'external', path: saved.path };
      return profile;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`PET_PROFILE_FALLBACK ${error.message}`);
  }
  petProfileSelection = { kind: 'built-in', id: 'orange-owl' };
  return defaultPetProfile();
}

function loadPetProfileFromPath(filePath) {
  if (path.extname(filePath).toLowerCase() !== '.json') {
    throw new Error('请选择 pethop formatVersion 3 的 .pet.json 文件');
  }
  const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return normalizePetProfile(manifest, filePath);
}

function importPetProfileFromPath(filePath) {
  const imported = path.extname(filePath).toLowerCase() === '.zip'
    ? installPetArchive(
      filePath,
      installedPetDirectory(),
      loadPetProfileFromPath
    )
    : installPetManifest(
      filePath,
      installedPetDirectory(),
      loadPetProfileFromPath
    );
  registerInstalledPet(
    petLibraryPath(),
    installedPetDirectory(),
    { id: imported.profile.id, manifestPath: imported.manifestPath }
  );
  return imported;
}

function profileNetworkAsset(profile = petProfile) {
  return {
    hash: profile.pet.hash,
    mimeType: profile.pet.mimeType,
    dataUrl: profile.pet.dataUrl,
    profile: {
      formatVersion: profile.formatVersion,
      id: profile.id,
      name: profile.name,
      sprite: profile.pet.sprite,
      animations: profile.pet.animations,
      defaultAnimation: profile.pet.defaultAnimation
    }
  };
}

function sendPetProfile() {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('pet-profile', petProfile);
}

function activatePetProfile(profile, preference, selection) {
  petProfile = profile;
  petProfileSelection = selection;
  fs.mkdirSync(path.dirname(petPreferencePath()), { recursive: true });
  fs.writeFileSync(petPreferencePath(), JSON.stringify(preference, null, 2), 'utf8');
  networkManager?.setAsset(profileNetworkAsset());
  sendPetProfile();
  refreshTrayMenu();
}

function switchBuiltInPet(id) {
  try {
    activatePetProfile(
      builtInPetProfile(id),
      { builtInId: id },
      { kind: 'built-in', id }
    );
  } catch (error) {
    dialog.showErrorBox('无法切换宠物', error.message);
  }
}

function switchInstalledPet(id) {
  try {
    const installed = installedPetProfiles().find((pet) => pet.id === id);
    if (!installed) throw new Error(`已导入宠物不存在：${id}`);
    activatePetProfile(
      installed.profile,
      { installedPetId: installed.id },
      { kind: 'installed', id: installed.id, path: installed.manifestPath }
    );
  } catch (error) {
    dialog.showErrorBox('无法切换宠物', error.message);
  }
}

async function importPetProfile() {
  const result = await dialog.showOpenDialog({
    title: '导入宠物包',
    properties: ['openFile'],
    filters: [
      { name: 'pethop 宠物包', extensions: ['zip', 'pet.json', 'json'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) return;
  try {
    const imported = importPetProfileFromPath(result.filePaths[0]);
    refreshTrayMenu();
    await dialog.showMessageBox({
      type: 'info',
      title: '宠物包已导入',
      message: `已导入“${imported.profile.name}”`,
      detail: '当前宠物保持不变。可从“切换宠物”菜单启用它。',
      buttons: ['知道了']
    });
  } catch (error) {
    dialog.showErrorBox('无法导入宠物', error.message);
  }
}

function petSwitchMenuItems() {
  const items = BUILT_IN_PETS.map((pet) => ({
    label: pet.name,
    type: 'radio',
    checked: petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id,
    click: () => switchBuiltInPet(pet.id)
  }));
  const installed = installedPetProfiles();
  if (installed.length > 0) {
    items.push(
      ...installed.map((pet) => ({
        label: `已导入 · ${pet.profile.name}`,
        type: 'radio',
        checked: petProfileSelection.kind === 'installed' &&
          petProfileSelection.id === pet.id,
        click: () => switchInstalledPet(pet.id)
      }))
    );
  }
  if (petProfileSelection.kind === 'external') {
    items.push(
      {
        label: `外部：${petProfile?.name || path.basename(petProfileSelection.path)}`,
        type: 'radio',
        checked: true,
        enabled: false
      }
    );
  }
  return items;
}

function petImportMenuItem() {
  return { label: '导入宠物包…', click: importPetProfile };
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
  networkManager.on('remote-pet-pose', (pose) => {
    const availableDisplays = screen.getAllDisplays();
    const assignedId = remoteDisplayAssignments.get(pose.petId);
    const selectedDisplay = availableDisplays.find((display) =>
      String(display.id) === String(selectedDisplayId)
    );
    const assignedDisplay = availableDisplays.find((display) => display.id === assignedId) ||
      selectedDisplay ||
      screen.getPrimaryDisplay();
    remoteDisplayAssignments.set(pose.petId, assignedDisplay.id);
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('network:remote-pet-pose', {
        ...pose,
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
  networkManager.on('game-event', (event) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('network:game-event', event);
    }
  });
  networkManager.on('status', (status) => {
    sendNetworkStatus(status);
  });
}

function createNetworkPanel(focusDisplayName = false) {
  if (networkPanel && !networkPanel.isDestroyed()) {
    networkPanel.show();
    networkPanel.focus();
    if (focusDisplayName) {
      networkPanel.webContents.send('network:focus-display-name');
    }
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
  networkPanel.webContents.on('did-finish-load', () => {
    sendNetworkStatus();
    if (focusDisplayName) {
      networkPanel.webContents.send('network:focus-display-name');
    }
  });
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
            sceneId: window.__petDebug.sceneId,
            launchObjectVisible: window.__petDebug.launchObjectVisible
          })`);
          overlay.webContents.send('pet-command', 'scene:slingshot:start');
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
          if (!state.canvas || !state.painted || !state.debug ||
              state.debug.frames < 1 || !state.debug.spriteLoaded ||
              !state.debug.stateMachine || !state.debug.state ||
              !state.debug.selfTestPassed || state.debug.stateCount < 19 ||
              !state.debug.coordinateMappingSelfTestPassed ||
              state.debug.launchObjectVisible || !state.debug.stateActionLaunch ||
              !state.debug.petCollisionEngine ||
              !state.debug.collisionEngineSelfTestPassed ||
              state.initialState.sceneId !== 'default' ||
              state.initialState.state === 'sling-ready' ||
              state.initialState.launchObjectVisible ||
              !state.launchVisibleBefore ||
              !state.stateActionTriggered ||
              state.skillPromptPresent) {
            throw new Error('Renderer did not initialize the desktop pet');
          }
          const petBeforeImport = petProfile.id;
          const importedAurora = importPetProfileFromPath(
            BUILT_IN_PETS.find((pet) => pet.id === 'aurora-owl').manifestPath
          );
          if (petProfile.id !== petBeforeImport || importedAurora.profile.id !== 'aurora-owl') {
            throw new Error('Importing a pet unexpectedly changed the active pet');
          }
          const installedAuroraItem = petSwitchMenuItems()
            .find((item) => item.label === '已导入 · 极光雪鸮');
          if (!installedAuroraItem || installedAuroraItem.type !== 'radio' ||
              typeof installedAuroraItem.click !== 'function') {
            throw new Error('Imported pet is missing from the switch menu');
          }
          const petRadioGroup = petSwitchMenuItems();
          const firstRadio = petRadioGroup.findIndex((item) => item.type === 'radio');
          const lastRadio = petRadioGroup.findLastIndex((item) => item.type === 'radio');
          if (petRadioGroup.slice(firstRadio, lastRadio + 1)
            .some((item) => item.type === 'separator')) {
            throw new Error('Tray pet radio group is split by a separator');
          }
          installedAuroraItem.click();
          const selectedInstalledAurora = petSwitchMenuItems()
            .find((item) => item.label === '已导入 · 极光雪鸮');
          if (petProfile.id !== 'aurora-owl' ||
              petProfileSelection.kind !== 'installed' ||
              !selectedInstalledAurora?.checked) {
            throw new Error('Tray pet switch did not activate the imported pet');
          }
          const auroraItem = petSwitchMenuItems().find((item) => item.label === '极光雪鸮');
          if (!auroraItem || auroraItem.type !== 'radio' || typeof auroraItem.click !== 'function') {
            throw new Error('Tray pet switch menu is missing Aurora Owl');
          }
          auroraItem.click();
          const selectedAurora = petSwitchMenuItems().find((item) => item.label === '极光雪鸮');
          if (petProfile.id !== 'aurora-owl' || !selectedAurora?.checked) {
            throw new Error('Tray pet switch did not activate Aurora Owl');
          }
          const orangeItem = petSwitchMenuItems().find((item) => item.label === '橙色猫头鹰');
          orangeItem?.click();
          const selectedOrange = petSwitchMenuItems().find((item) => item.label === '橙色猫头鹰');
          if (petProfile.id !== 'orange-owl' || !selectedOrange?.checked) {
            throw new Error('Tray pet switch did not restore the default pet');
          }
          if (petSwitchMenuItems().some((item) => item.label === '导入宠物包…')) {
            throw new Error('Tray pet import action is mixed into the switch submenu');
          }
          const importItem = petImportMenuItem();
          if (importItem.label !== '导入宠物包…' || importItem.click !== importPetProfile) {
            throw new Error('Tray pet import action is missing');
          }
          state.petSwitchPassed = true;
          state.petImportInstallOnly = true;
          state.petInstalledSwitchPassed = true;
          state.petImportSeparated = true;
          const hidePetItem = desktopPetVisibilityMenuItem();
          if (hidePetItem.label !== '隐藏桌宠' || typeof hidePetItem.click !== 'function') {
            throw new Error('Tray pet visibility action does not offer hiding');
          }
          hidePetItem.click();
          const showPetItem = desktopPetVisibilityMenuItem();
          if (overlay.isVisible() || showPetItem.label !== '显示桌宠') {
            throw new Error('Tray pet visibility action did not hide the pet');
          }
          showPetItem.click();
          if (!overlay.isVisible() || desktopPetVisibilityMenuItem().label !== '隐藏桌宠') {
            throw new Error('Tray pet visibility action did not restore the pet');
          }
          state.petVisibilityTogglePassed = true;
          if (desktopUpdateMenuItem() !== null) {
            throw new Error('Tray update action is visible without an available update');
          }
          availableDesktopUpdate = {
            latestTag: 'v9.9.9',
            latestVersion: '9.9.9',
            currentVersion: app.getVersion()
          };
          const updateItem = desktopUpdateMenuItem();
          if (updateItem?.label !== '更新到 v9.9.9…' || typeof updateItem.click !== 'function') {
            throw new Error('Tray update action is missing for an available update');
          }
          desktopUpdateInstallInProgress = true;
          const downloadingItem = desktopUpdateMenuItem();
          if (downloadingItem?.label !== '正在下载更新 v9.9.9…' || downloadingItem.enabled !== false) {
            throw new Error('Tray update action does not show download progress');
          }
          desktopUpdateInstallInProgress = false;
          availableDesktopUpdate = null;
          state.desktopUpdateTrayPassed = true;
          console.log(`SMOKE_OK ${JSON.stringify(state)}`);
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
  overlay.on('show', refreshTrayMenu);
  overlay.on('hide', refreshTrayMenu);
}

async function installAvailableDesktopUpdate() {
  const update = availableDesktopUpdate;
  if (!update || desktopUpdateDialogOpen || desktopUpdateInstallInProgress) return;
  desktopUpdateDialogOpen = true;
  try {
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

    desktopUpdateInstallInProgress = true;
    refreshTrayMenu();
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
    } finally {
      desktopUpdateInstallInProgress = false;
      refreshTrayMenu();
    }
  } finally {
    desktopUpdateDialogOpen = false;
  }
}

async function discoverDesktopUpdate({ offer = false } = {}) {
  let update;
  try {
    update = await checkDesktopUpdate(app.getVersion());
  } catch (error) {
    console.error(`UPDATE_CHECK_FAILED ${error.message}`);
    return;
  }
  availableDesktopUpdate = update.ok && !update.upToDate ? update : null;
  refreshTrayMenu();
  if (offer && availableDesktopUpdate) await installAvailableDesktopUpdate();
}

function maybeOfferDesktopUpdate() {
  if (smokeTest || !app.isPackaged || process.mas) return;
  setTimeout(() => {
    void discoverDesktopUpdate({ offer: true }).catch((error) => {
      console.error(`UPDATE_OFFER_FAILED ${error.message}`);
    });
  }, 5_000);
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'pet.png')).resize({
    width: 20,
    height: 20,
    quality: 'best'
  });
  tray = new Tray(icon);
  tray.setToolTip(`pethop v${app.getVersion()}`);
  refreshTrayMenu();
  tray.on('double-click', () =>
    overlay.webContents.send('pet-command', 'scene:slingshot:start')
  );
}

function desktopPetVisibilityMenuItem() {
  const isVisible = Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible());
  return {
    label: isVisible ? '隐藏桌宠' : '显示桌宠',
    click: () => {
      if (!overlay || overlay.isDestroyed()) return;
      if (overlay.isVisible()) {
        overlay.hide();
        return;
      }
      overlay.showInactive();
      sendDesktopBounds();
    }
  };
}

function desktopUpdateMenuItem() {
  if (!availableDesktopUpdate) return null;
  const version = availableDesktopUpdate.latestVersion;
  return {
    label: desktopUpdateInstallInProgress
      ? `正在下载更新 v${version}…`
      : `更新到 v${version}…`,
    enabled: !desktopUpdateInstallInProgress,
    click: () => {
      void installAvailableDesktopUpdate().catch((error) => {
        console.error(`UPDATE_OFFER_FAILED ${error.message}`);
      });
    }
  };
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const displays = screen.getAllDisplays();
  const template = [
    desktopPetVisibilityMenuItem(),
    {
      label: `切换宠物（当前：${petProfile?.name || '默认宠物'}）`,
      submenu: petSwitchMenuItems()
    },
    petImportMenuItem(),
    ...(displays.length > 1
      ? [{ label: '切换显示器', submenu: displayMenuItems() }]
      : []),
    {
      label: '小游戏',
      submenu: [
        {
          label: '开始弹弓',
          click: () => overlay.webContents.send('pet-command', 'scene:slingshot:start')
        },
        {
          label: '开始跳跃模式',
          click: () => overlay.webContents.send('pet-command', 'game:runner:start')
        },
        {
          label: '开始滑雪大冒险',
          click: () => overlay.webContents.send('pet-command', 'game:ski-adventure:start')
        }
      ]
    },
    { label: '桌宠网络…', click: () => createNetworkPanel() },
    { label: '修改显示名称…', click: () => createNetworkPanel(true) },
    { type: 'separator' },
    ...(availableDesktopUpdate ? [desktopUpdateMenuItem()] : []),
    { label: `版本 v${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

ipcMain.on('pointer-mode', (_event, interactive) => {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!Boolean(interactive), { forward: true });
});

ipcMain.on('show-pet-menu', () => {
  const menu = Menu.buildFromTemplate([
    {
      label: '小游戏',
      submenu: [
        {
          label: '开始弹弓',
          click: () => overlay.webContents.send('pet-command', 'scene:slingshot:start')
        },
        {
          label: '开始跳跃模式',
          click: () => overlay.webContents.send('pet-command', 'game:runner:start')
        },
        {
          label: '开始滑雪大冒险',
          click: () => overlay.webContents.send('pet-command', 'game:ski-adventure:start')
        }
      ]
    },
    {
      label: `切换宠物（当前：${petProfile?.name || '默认宠物'}）`,
      submenu: petSwitchMenuItems()
    },
    petImportMenuItem(),
    { type: 'separator' },
    { label: '宠联网', click: createNetworkPanel }
  ]);
  menu.popup({ window: overlay });
});

ipcMain.on('show-remote-pet-menu', (_event, target) => {
  if (!target || typeof target !== 'object') return;
  const { targetPetId, gameId, sessionId } = target;
  if (typeof targetPetId !== 'string' ||
      !targetPetId ||
      targetPetId.length > 100) return;
  const joinableGame = isNetworkGame(gameId) &&
    typeof sessionId === 'string' &&
    sessionId.length > 0 &&
    sessionId.length <= 100;
  const interact = (action) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('remote-interaction-command', { targetPetId, action });
    }
  };
  const template = [
    ...(joinableGame
      ? [
          {
            label: `正在玩：${gameLabel(gameId)}`,
            enabled: false
          },
          {
            label: `🎮 一起玩 ${gameLabel(gameId)}`,
            click: () => {
              if (overlay && !overlay.isDestroyed()) {
                overlay.webContents.send('remote-game-command', {
                  targetPetId,
                  gameId,
                  sessionId
                });
              }
            }
          },
          { type: 'separator' }
        ]
      : []),
    { label: '🔨 锤一下', click: () => interact('punch') },
    { label: '❤️ 送爱心', click: () => interact('heart') }
  ];
  Menu.buildFromTemplate(template).popup({ window: overlay });
});

ipcMain.on('network:pet-snapshot', (_event, snapshot) => {
  networkManager?.updateLocalPet(snapshot);
});

ipcMain.on('network:pet-pose', (_event, pose) => {
  networkManager?.updateLocalPose(pose);
});

ipcMain.on('network:send-interaction', (_event, targetPetId, action) => {
  networkManager?.sendInteraction(targetPetId, action);
});

ipcMain.on('network:send-game-event', (_event, gameEvent) => {
  networkManager?.sendGameEvent(gameEvent);
});

ipcMain.handle('network:get-status', () => networkStatus());
ipcMain.handle('network:set-display-name', (_event, value) => {
  try {
    if (!networkManager) throw new Error('网络服务尚未启动');
    const displayName = normalizeDisplayName(value);
    networkManager.setDisplayName(displayName);
    saveNetworkIdentity(networkManager.identity);
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('identity:display-name', displayName);
    }
    refreshTrayMenu();
    sendNetworkStatus();
    return { ok: true, displayName };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('identity:get-display-name', () =>
  networkManager?.identity?.displayName || ''
);
ipcMain.handle('network:connect-peer', (_event, userId) => {
  try {
    if (typeof userId !== 'string' || userId.length > 100) {
      throw new Error('设备标识无效');
    }
    return { ok: true, url: networkManager.connectDiscoveredPeer(userId) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('network:disconnect-peer', (_event, userId) => {
  try {
    if (typeof userId !== 'string' || userId.length > 100) {
      throw new Error('设备标识无效');
    }
    if (!networkManager.disconnectDiscoveredPeer(userId)) {
      throw new Error('该设备当前未连接');
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

app.whenReady().then(async () => {
  loadDisplayPreference();
  petProfile = loadPetProfile();
  createNetworkManager();
  createOverlay();
  if (!smokeTest) createTray();
  maybeOfferDesktopUpdate();
  if (!smokeTest) {
    try {
      await networkManager.startAutomaticNetworking();
    } catch (error) {
      console.error(`NETWORK_START_FAILED ${error.message}`);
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
