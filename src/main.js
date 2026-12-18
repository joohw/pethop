const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  screen,
  dialog,
  clipboard
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const {
  alignDesktopBoundsToViewport,
  systemBarMovementBounds
} = require('./screen-space');
const { PetNetworkManager } = require('./network-manager');
const {
  createPetnetRoom,
  getPetnetRoom,
  issuePetnetRoomTicket,
  joinPetnetRoom,
  loginPetnet,
  lookupPetnetAsset,
  normalizePetnetServerUrl,
  removePetnetRoomPassword,
  roomConnectionFromWebSocketUrl,
  uploadPetnetAsset
} = require('./petnet-client');
const { RemoteAssetCache } = require('./remote-asset-cache');
const { contentAddressedAsset, validCdnAsset } = require('./pet-asset-reference');
const {
  LEGACY_PET_PACKAGE_FORMAT_VERSION,
  PET_PACKAGE_FORMAT_VERSION,
  PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
  directionalActionAnimationName,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest,
  normalizePetStates
} = require('./pet-state-profile');
const { checkDesktopUpdate, downloadAndLaunchDesktopUpdate } = require('./desktop-update');
const {
  ROOM_DEEP_LINK_SCHEME,
  findRoomDeepLink,
  parseRoomDeepLink,
  roomInviteUrl
} = require('./deep-link');
const {
  MAX_ATLAS_BYTES,
  bundlePetPackage,
  installPetArchive,
  readPetManifest
} = require('./pet-package-archive');
const {
  loadInstalledPets,
  registerInstalledPet,
  removeInstalledPet
} = require('./pet-library');
const { discoverBuiltInPets } = require('./built-in-pets');
const {
  loadRecentPetnetRoom,
  recentPetnetRoomSummary,
  saveRecentPetnetRoom
} = require('./recent-petnet-room');
const { ClientControlCenter } = require('./client-control');
const clientTools = require('./client-tools');

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const PRODUCTION_PETNET_CONTROL_SERVER_URL = 'https://api.pet-hop.online';
const DESKTOP_UPDATE_INITIAL_DELAY_MS = 5_000;
const DESKTOP_UPDATE_CHECK_INTERVAL_MS = 30 * 60_000;
const DEFAULT_BUILT_IN_PET_ID = 'orange-owl';
const BUILT_IN_PETS = discoverBuiltInPets(
  path.join(__dirname, '..', 'assets', 'pets'),
  {
    defaultPetId: DEFAULT_BUILT_IN_PET_ID,
    onWarning: (message) => console.error(`BUILT_IN_PET_SKIPPED ${message}`)
  }
);

// Transparent, click-through canvases can disappear on some Windows GPU/driver
// combinations. Software compositing is a little less efficient but is much
// more reliable for a small desktop pet.
if (isWindows) app.disableHardwareAcceleration();

// Keep the macOS app out of the Dock while it runs as a menu-bar desktop pet.
if (isMac) app.setActivationPolicy('accessory');

let overlay;
let managementWindow;
let networkManager;
let remoteAssetCache;
let clientControl = null;
let rendererToolState = {
  activeId: clientTools.DEFAULT_CLIENT_TOOL_ID,
  locked: false
};
let clientProviderSequence = 0;
const pendingClientProviderRequests = new Map();
let lanDiscoveryEnabled = true;
let avoidSystemBars = true;
let petnetControlServerUrl = PRODUCTION_PETNET_CONTROL_SERVER_URL;
let lanDiscoveryToggleOperation = Promise.resolve();
let petProfile;
let petProfileSelection = { kind: 'built-in', id: DEFAULT_BUILT_IN_PET_ID };
let selectedDisplayId = null;
const remoteDisplayAssignments = new Map();
const remoteAssetRequests = new Map();
const petnetAssetReferences = new Map();
const petnetAssetUploads = new Map();
let isQuitting = false;
let availableDesktopUpdate = null;
let desktopUpdateDialogOpen = false;
let desktopUpdateInstallInProgress = false;
let desktopUpdateInstallProgress = null;
let desktopUpdateCheckInProgress = false;
let desktopUpdateInitialTimer = null;
let desktopUpdateIntervalTimer = null;
let pendingRoomInvite = null;
let desktopMockConnectedLogged = false;
let desktopMockPublishingLogged = false;
const smokeTest = process.argv.includes('--smoke-test');
const desktopMock = process.argv.includes('--desktop-mock');
const desktopMockIdArgument = process.argv.find((value) => value.startsWith('--mock-id='));
const desktopMockConnectArgument = process.argv.find((value) => value.startsWith('--mock-connect='));
const desktopMockId = String(desktopMockIdArgument?.slice('--mock-id='.length) || 'default')
  .replace(/[^a-z0-9_-]/gi, '-')
  .slice(0, 40) || 'default';
const desktopMockConnectUrl = String(
  desktopMockConnectArgument?.slice('--mock-connect='.length) || 'ws://127.0.0.1:17654'
);
if (smokeTest) {
  app.setPath('userData', path.join(app.getPath('temp'), 'pethop-smoke'));
} else if (desktopMock) {
  app.setPath(
    'userData',
    path.join(app.getPath('temp'), `pethop-desktop-mock-${desktopMockId}`)
  );
}
if (!smokeTest && !desktopMock) {
  if (process.defaultApp && process.argv[1]) {
    app.setAsDefaultProtocolClient(
      ROOM_DEEP_LINK_SCHEME,
      process.execPath,
      [path.resolve(process.argv[1])]
    );
  } else {
    app.setAsDefaultProtocolClient(ROOM_DEEP_LINK_SCHEME);
  }
}
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function showPrimaryInstance() {
  if (desktopMock) return;
  if (!app.isReady()) return;
  if (managementWindow && !managementWindow.isDestroyed()) {
    managementWindow.show();
    managementWindow.focus();
    return;
  }
  if (overlay && !overlay.isDestroyed()) {
    overlay.showInactive();
    sendDesktopBounds();
    publishClientState();
  }
}

async function runZeroDeltaRemoteGrabDebugTest() {
  if (app.isPackaged || !overlay || overlay.isDestroyed()) return false;
  try {
    const target = await overlay.webContents.executeJavaScript(`
      (window.__petDebug.remoteCharacters || []).find((pet) => pet.presentationMode === 'desktop') || null
    `);
    if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) {
      console.error('REMOTE_GRAB_ZERO_DELTA_SKIPPED no-desktop-remote');
      return false;
    }
    const x = Math.round(target.x);
    const y = Math.round(target.y);
    overlay.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: 0, movementY: 0 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    overlay.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    overlay.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    console.log(`REMOTE_GRAB_ZERO_DELTA_SENT ${x} ${y}`);
    return true;
  } catch (error) {
    console.error(`REMOTE_GRAB_ZERO_DELTA_FAILED ${error.message}`);
    return false;
  }
}

function notifyRoomInviteAvailable() {
  if (!pendingRoomInvite || !managementWindow || managementWindow.isDestroyed() ||
      managementWindow.webContents.isLoadingMainFrame()) return;
  managementWindow.webContents.send('petnet:room-invite-available');
}

function queueRoomInvite(invite) {
  if (!invite) return false;
  pendingRoomInvite = invite;
  if (app.isReady()) showManagementWindow('/petnet');
  return true;
}

if (hasSingleInstanceLock) {
  app.on('open-url', (event, value) => {
    event.preventDefault();
    queueRoomInvite(parseRoomDeepLink(value));
  });
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--debug-zero-delta-grab')) {
      void runZeroDeltaRemoteGrabDebugTest();
      return;
    }
    if (!queueRoomInvite(findRoomDeepLink(commandLine))) showPrimaryInstance();
  });
}

queueRoomInvite(findRoomDeepLink(process.argv));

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
    developmentMode: !app.isPackaged,
    selectedDisplayId: selectedDisplay.id,
    primary: {
      x: primary.x - left,
      y: primary.y - top,
      width: primary.width,
      height: primary.height
    },
    displays: displays.map((display, index) => {
      const normalizedDisplay = {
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
      };
      return {
        ...normalizedDisplay,
        movementArea: systemBarMovementBounds(
          normalizedDisplay,
          process.platform,
          avoidSystemBars
        )
      };
    })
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
  return status ? { ...status, lanDiscoveryEnabled } : null;
}

function desktopUpdateStatus() {
  return {
    available: Boolean(availableDesktopUpdate),
    latestVersion: availableDesktopUpdate?.latestVersion || null,
    installing: desktopUpdateInstallInProgress,
    phase: desktopUpdateInstallInProgress
      ? desktopUpdateInstallProgress?.phase || 'downloading'
      : (availableDesktopUpdate ? 'available' : null),
    percent: desktopUpdateInstallInProgress && Number.isFinite(desktopUpdateInstallProgress?.percent)
      ? desktopUpdateInstallProgress.percent
      : null
  };
}

function sendDesktopUpdateStatus() {
  const status = desktopUpdateStatus();
  if (managementWindow && !managementWindow.isDestroyed()) {
    managementWindow.webContents.send('update:status', status);
  }
  if (overlay && !overlay.isDestroyed()) {
    overlay.webContents.send('desktop-update:status', status);
  }
  publishClientState();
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
  publishClientState();
}

function loadNetworkIdentity() {
  const identityPath = networkIdentityPath();
  try {
    const saved = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
    if (typeof saved.userId === 'string' && typeof saved.petId === 'string') {
      if (desktopMock) {
        saved.displayName = `Mock ${desktopMockId}`;
        saveNetworkIdentity(saved);
      }
      return saved;
    }
  } catch {
    // Create a stable local identity below.
  }
  const userId = crypto.randomUUID();
  const identity = {
    userId,
    petId: `pet-${userId}`,
    displayName: desktopMock ? `Mock ${desktopMockId}` : os.hostname().slice(0, 40)
  };
  saveNetworkIdentity(identity);
  return identity;
}

function networkIdentityPath() {
  return path.join(app.getPath('userData'), 'network-identity.json');
}

function networkSettingsPath() {
  return path.join(app.getPath('userData'), 'network-settings.json');
}

function appSettingsPath() {
  return path.join(app.getPath('userData'), 'app-settings.json');
}

function recentPetnetRoomPath() {
  return path.join(app.getPath('userData'), 'recent-petnet-room.json');
}

function rememberPetnetRoom(roomId, hasPassword, password) {
  const previousRoom = loadRecentPetnetRoom(recentPetnetRoomPath());
  const savedPassword = hasPassword && password === undefined && previousRoom?.roomId === roomId
    ? previousRoom.password
    : hasPassword ? password : null;
  const recentRoom = {
    roomId,
    hasPassword: hasPassword === true,
    password: savedPassword,
    connectedAt: new Date().toISOString()
  };
  try {
    return recentPetnetRoomSummary(saveRecentPetnetRoom(recentPetnetRoomPath(), recentRoom));
  } catch (error) {
    console.error(`RECENT_PETNET_ROOM_SAVE_FAILED ${error.message}`);
    return recentPetnetRoomSummary(recentRoom);
  }
}

function loadLanDiscoveryEnabled() {
  try {
    const saved = JSON.parse(fs.readFileSync(networkSettingsPath(), 'utf8'));
    if (typeof saved.lanDiscoveryEnabled === 'boolean') {
      return saved.lanDiscoveryEnabled;
    }
    return saved.enabled !== false;
  } catch {
    return true;
  }
}

function loadAppSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(appSettingsPath(), 'utf8'));
    return { avoidSystemBars: saved.avoidSystemBars === true };
  } catch {
    return { avoidSystemBars: true };
  }
}

function loadPetnetControlServerUrl() {
  if (app.isPackaged) return PRODUCTION_PETNET_CONTROL_SERVER_URL;
  const environmentUrl = String(
    process.env.PETHOP_PETNET_CONTROL_SERVER_URL || ''
  ).trim();
  if (environmentUrl) return normalizePetnetServerUrl(environmentUrl);
  return PRODUCTION_PETNET_CONTROL_SERVER_URL;
}

function saveNetworkSettings() {
  const settingsPath = networkSettingsPath();
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({ lanDiscoveryEnabled }, null, 2),
    'utf8'
  );
}

function saveAppSettings() {
  const settingsPath = appSettingsPath();
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({ avoidSystemBars }, null, 2),
    'utf8'
  );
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
  if (data.length > MAX_ATLAS_BYTES) throw new Error('宠物 atlas 不能超过 2 MiB');
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${data.toString('base64')}`
  };
}

function defaultPetProfile() {
  return builtInPetProfile(DEFAULT_BUILT_IN_PET_ID);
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
  const formatVersion = Number(manifest.formatVersion);
  if (![LEGACY_PET_PACKAGE_FORMAT_VERSION, PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
    PET_PACKAGE_FORMAT_VERSION].includes(formatVersion)) {
    throw new Error('pethop 只支持 formatVersion 3、4 或 5 宠物包');
  }
  const baseDirectory = path.dirname(manifestPath);
  if (isDirectoryPetFormat(formatVersion)) {
    return normalizeDirectoryPetProfile(manifest, manifestPath, (resourcePath) => {
      const resolved = path.resolve(baseDirectory, ...resourcePath.split('/'));
      const relative = path.relative(baseDirectory, resolved);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relative)) {
        throw new Error(`宠物资源路径越界：${resourcePath}`);
      }
      return fs.readFileSync(resolved);
    });
  }
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('宠物 ID 必须使用小写 kebab-case');
  const sprite = manifest.sprite;
  if (!sprite || Number(sprite.cellWidth) !== 192 ||
      Number(sprite.cellHeight) !== 208 || Number(sprite.columns) !== 8) {
    throw new Error('宠物精灵图必须使用 192×208 单格和 8 列布局');
  }
  const animations = normalizePetAnimations(manifest.animations);
  const states = normalizePetStates(manifest.states, animations, formatVersion);
  const image = String(sprite.image || '').trim();
  if (!image) throw new Error('宠物包缺少 sprite.image');
  const asset = imageAsset(path.resolve(baseDirectory, image));
  return {
    formatVersion,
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
      states,
      defaultAnimation: 'idle'
    }
  };
}

function materializeNetworkAsset(asset) {
  if (!asset?.dataUrl || asset.mimeType !== 'application/zip') return asset;
  const match = /^data:application\/zip;base64,([A-Za-z0-9+/=]+)$/.exec(asset.dataUrl);
  if (!match) throw new Error('宠物 bundle Data URL 无效');
  const bundleData = Buffer.from(match[1], 'base64');
  if (bundleData.length < 1 || bundleData.length > 10 * 1024 * 1024) {
    throw new Error('宠物 bundle 不能超过 10 MiB');
  }
  const actualHash = crypto.createHash('sha256').update(bundleData).digest('hex');
  if (actualHash !== asset.hash) throw new Error('宠物 bundle 哈希不匹配');
  const entries = new AdmZip(bundleData).getEntries().filter((entry) => !entry.isDirectory);
  if (entries.length < 2 || entries.length > 256) throw new Error('宠物 bundle 文件数量无效');
  const files = new Map();
  let uncompressedBytes = 0;
  for (const entry of entries) {
    const name = String(entry.entryName || '');
    if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') ||
        /^[a-z]:/i.test(name)) throw new Error('宠物 bundle 包含无效路径');
    const normalized = path.posix.normalize(name.replace(/^\.\//, ''));
    if (normalized === '..' || normalized.startsWith('../') || files.has(normalized)) {
      throw new Error('宠物 bundle 包含越界或重复路径');
    }
    const declaredSize = Number(entry.header?.size);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
      throw new Error('宠物 bundle 文件大小信息无效');
    }
    uncompressedBytes += declaredSize;
    if (uncompressedBytes > 10 * 1024 * 1024) {
      throw new Error('宠物 bundle 解压后不能超过 10 MiB');
    }
    files.set(normalized, entry.getData());
  }
  const manifests = [...files.keys()].filter((name) => name.toLowerCase().endsWith('.pet.json'));
  if (manifests.length !== 1) throw new Error('宠物 bundle 必须且只能包含一个 manifest');
  const manifestName = manifests[0];
  if (files.get(manifestName).length > 128 * 1024) {
    throw new Error('宠物 manifest 不能超过 128 KiB');
  }
  const manifest = JSON.parse(files.get(manifestName).toString('utf8'));
  if (!isDirectoryPetFormat(manifest.formatVersion) ||
      (asset.profile && (
        manifest.id !== asset.profile.id ||
        Number(asset.profile.formatVersion) !== Number(manifest.formatVersion)
      ))) {
    throw new Error('宠物 bundle 与网络 profile 不一致');
  }
  const manifestDirectory = path.posix.dirname(manifestName);
  const runtime = normalizeDirectoryPetProfile(
    manifest,
    manifestName,
    (resourcePath) => {
      const entryName = path.posix.normalize(path.posix.join(manifestDirectory, resourcePath));
      const data = files.get(entryName);
      if (!data) throw new Error(`宠物 bundle 缺少资源：${resourcePath}`);
      return data;
    },
    bundleData
  );
  return {
    ...asset,
    profile: {
      formatVersion: runtime.formatVersion,
      id: runtime.id,
      name: runtime.name,
      sprite: runtime.pet.sprite,
      animations: runtime.pet.animations,
      states: runtime.pet.states,
      defaultAnimation: runtime.pet.defaultAnimation
    },
    materialized: true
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

function petManagementEntry(profile, kind, selected, removable = false) {
  const directoryFormat = isDirectoryPetFormat(profile.formatVersion);
  const previewAnimationName = Number(profile.formatVersion) === PET_PACKAGE_FORMAT_VERSION
    ? directionalActionAnimationName(profile.pet.defaultAnimation, 'right')
    : profile.pet.defaultAnimation;
  const previewAnimation = profile.pet.animations[previewAnimationName];
  const animationPreviews = Object.entries(profile.pet.animations).map(([name, definition]) => {
    if (directoryFormat) {
      return {
        name,
        row: 0,
        frames: definition.frames.slice(),
        fps: definition.fps,
        playback: definition.playback,
        flipX: Boolean(definition.flipX),
        dataUrl: definition.frameDataUrls[0],
        frameDataUrls: definition.frameDataUrls.slice(),
        collisionShapes: profile.pet.collisionShapes || {},
        collisionTrack: Array.isArray(definition.collisionTrack)
          ? definition.collisionTrack.map((keyframe) => ({ ...keyframe }))
          : []
      };
    }
    let resolved = definition;
    let flipX = false;
    const visited = new Set([name]);
    while (resolved.source) {
      flipX = flipX !== Boolean(resolved.flipX);
      if (visited.has(resolved.source)) {
        resolved = previewAnimation;
        flipX = false;
        break;
      }
      visited.add(resolved.source);
      resolved = profile.pet.animations[resolved.source];
    }
    return {
      name,
      row: resolved.row,
      frames: resolved.frames.slice(),
      fps: resolved.fps,
      playback: resolved.playback,
      flipX
    };
  });
  const defaultPreview = animationPreviews.find(({ name }) =>
    name === previewAnimationName
  );
  return {
    key: `${kind}:${profile.id}`,
    id: profile.id,
    name: profile.name,
    kind,
    selected,
    removable,
    formatVersion: profile.formatVersion,
    defaultAnimation: profile.pet.defaultAnimation,
    animations: Object.keys(profile.pet.animations),
    hash: profile.pet.hash,
    previewDataUrl: directoryFormat
      ? defaultPreview.frameDataUrls[0]
      : profile.pet.dataUrl,
    previewAnimation: defaultPreview,
    animationPreviews,
    sprite: {
      cellWidth: profile.pet.sprite.cellWidth,
      cellHeight: profile.pet.sprite.cellHeight,
      columns: directoryFormat ? 1 : profile.pet.sprite.columns,
      rows: directoryFormat ? 1 : 9
    }
  };
}

function petManagementEntries() {
  const entries = BUILT_IN_PETS.map((pet) => {
    const profile = builtInPetProfile(pet.id);
    return petManagementEntry(
      profile,
      'built-in',
      petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id
    );
  });
  for (const installed of installedPetProfiles()) {
    entries.push(petManagementEntry(
      installed.profile,
      'installed',
      petProfileSelection.kind === 'installed' && petProfileSelection.id === installed.id,
      true
    ));
  }
  if (petProfileSelection.kind === 'external' && petProfile) {
    entries.push(petManagementEntry(petProfile, 'external', true));
  }
  return entries;
}

function sendPetLibraryChanged() {
  if (!managementWindow || managementWindow.isDestroyed()) return;
  managementWindow.webContents.send('pets:changed', petManagementEntries());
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
  petProfileSelection = { kind: 'built-in', id: DEFAULT_BUILT_IN_PET_ID };
  return defaultPetProfile();
}

function loadPetProfileFromPath(filePath) {
  if (path.extname(filePath).toLowerCase() !== '.json') {
    throw new Error('请选择 pethop formatVersion 3、4 或 5 的 .pet.json 文件');
  }
  const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return normalizePetProfile(manifest, filePath);
}

function importPetProfileFromPath(filePath) {
  if (!filePath.toLowerCase().endsWith('.pethop')) {
    throw new Error('请选择 .pethop 宠物包');
  }
  const imported = installPetArchive(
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

function setDesktopUpdateInstallProgress(progress) {
  if (!desktopUpdateInstallInProgress || !progress || typeof progress !== 'object') return;
  const allowedPhases = new Set(['downloading', 'verifying', 'ready', 'launching']);
  const phase = allowedPhases.has(progress.phase)
    ? progress.phase
    : desktopUpdateInstallProgress?.phase || 'downloading';
  const percent = Number.isFinite(progress.percent)
    ? Math.max(0, Math.min(100, Math.round(progress.percent)))
    : desktopUpdateInstallProgress?.percent ?? null;
  if (desktopUpdateInstallProgress?.phase === phase && desktopUpdateInstallProgress?.percent === percent) return;
  desktopUpdateInstallProgress = { phase, percent };
  sendDesktopUpdateStatus();
}

function importPetProfileResult(filePath) {
  try {
    if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 ||
        !path.isAbsolute(filePath)) {
      throw new Error('宠物包路径无效');
    }
    const lowerPath = filePath.toLowerCase();
    if (!lowerPath.endsWith('.pethop')) {
      throw new Error('请选择 .pethop 宠物包');
    }
    const imported = importPetProfileFromPath(filePath);
    publishClientState();
    const pets = petManagementEntries();
    sendPetLibraryChanged();
    return {
      ok: true,
      pets,
      pet: pets.find((pet) =>
        pet.kind === 'installed' && pet.id === imported.profile.id
      )
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function replacePetProfileResult(filePath) {
  try {
    if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 ||
        !path.isAbsolute(filePath) || !filePath.toLowerCase().endsWith('.pethop')) {
      throw new Error('请选择 .pethop 宠物包');
    }
    const imported = importPetProfileFromPath(filePath);
    activateManagedPet('installed', imported.profile.id);
    return { ok: true, id: imported.profile.id, name: imported.profile.name };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function profileNetworkAsset(profile = petProfile) {
  const wireProfile = profile.pet.wireProfile || {
    formatVersion: profile.formatVersion,
    id: profile.id,
    name: profile.name,
    sprite: profile.pet.sprite,
    animations: profile.pet.animations,
    states: profile.pet.states,
    defaultAnimation: profile.pet.defaultAnimation
  };
  return {
    hash: profile.pet.hash,
    mimeType: profile.pet.mimeType,
    dataUrl: profile.pet.dataUrl,
    profile: wireProfile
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
  const asset = profileNetworkAsset(profile);
  networkManager?.setAsset(asset);
  if (networkManager?.remoteSession?.networkMode === 'petnet' &&
      !networkManager.remoteSession.stopped) {
    const cached = petnetAssetReferences.get(petnetAssetCacheKey(asset));
    if (cached) {
      publishPreparedPetnetAsset(asset, cached);
    } else {
      prepareSelectedPetnetAsset(asset).catch((error) => {
        console.error(`PETNET_ASSET_UPLOAD_FAILED ${error.message}`);
      });
    }
  }
  sendPetProfile();
  publishClientState();
  sendPetLibraryChanged();
}

function activateManagedPet(kind, id) {
  if (kind === 'built-in') {
    activatePetProfile(
      builtInPetProfile(id),
      { builtInId: id },
      { kind: 'built-in', id }
    );
    return;
  }
  if (kind === 'installed') {
    const installed = installedPetProfiles().find((pet) => pet.id === id);
    if (!installed) throw new Error(`已导入宠物不存在：${id}`);
    activatePetProfile(
      installed.profile,
      { installedPetId: installed.id },
      { kind: 'installed', id: installed.id, path: installed.manifestPath }
    );
    return;
  }
  throw new Error('该宠物来源不能被手动启用');
}

function switchBuiltInPet(id) {
  try {
    activateManagedPet('built-in', id);
  } catch (error) {
    dialog.showErrorBox('无法切换宠物', error.message);
  }
}

function switchInstalledPet(id) {
  try {
    activateManagedPet('installed', id);
  } catch (error) {
    dialog.showErrorBox('无法切换宠物', error.message);
  }
}

async function importPetProfile() {
  const result = await dialog.showOpenDialog({
    title: '导入宠物包',
    properties: ['openFile'],
    filters: [
      { name: 'pethop 宠物包', extensions: ['pethop'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) return;
  try {
    importPetProfileFromPath(result.filePaths[0]);
    publishClientState();
    sendPetLibraryChanged();
    await dialog.showMessageBox({
      type: 'info',
      title: '导入成功',
      message: '导入成功',
      buttons: ['确定']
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

function sendNetworkStatus(status = networkManager?.status()) {
  const value = networkStatus(status);
  if (!value) return;
  if (managementWindow && !managementWindow.isDestroyed()) {
    managementWindow.webContents.send('network:status', value);
  }
  publishClientState();
}

function createNetworkManager() {
  remoteAssetCache = new RemoteAssetCache({
    directory: path.join(app.getPath('userData'), 'petnet-assets')
  });
  networkManager = new PetNetworkManager({
    identity: loadNetworkIdentity(),
    asset: profileNetworkAsset()
  });
  const forwardRemotePet = (channel, pet) => {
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
      const wirePet = { ...pet };
      if (wirePet.asset?.dataUrl) {
        try {
          wirePet.asset = materializeNetworkAsset(wirePet.asset);
        } catch (error) {
          console.error(`PET_ASSET_MATERIALIZE_FAILED ${pet.petId} ${error.message}`);
          delete wirePet.asset;
        }
      } else if (wirePet.asset?.assetId) {
        delete wirePet.asset;
      }
      overlay.webContents.send(channel, {
        ...wirePet,
        targetDisplayId: assignedDisplay.id
      });
    }
    let downloadableAsset = validCdnAsset(pet.asset) ? pet.asset : null;
    if (!downloadableAsset && remoteAssetCache.publicBaseUrl && pet.assetHash) {
      try {
        downloadableAsset = contentAddressedAsset(pet.assetHash, 'application/zip');
      } catch {
        // Older room servers can publish a non-content-addressed assetHash.
      }
    }
    if (downloadableAsset) {
      const currentRequest = remoteAssetRequests.get(pet.petId);
      if (currentRequest?.hash === downloadableAsset.hash) return;
      const request = { hash: downloadableAsset.hash, lastPercent: null };
      remoteAssetRequests.set(pet.petId, request);
      const reportAssetProgress = (progress) => {
        if (remoteAssetRequests.get(pet.petId) !== request ||
            !overlay || overlay.isDestroyed()) return;
        const percent = Number.isFinite(progress.percent)
          ? Math.max(0, Math.min(100, Math.round(progress.percent)))
          : null;
        if (percent !== null && request.lastPercent === percent) return;
        request.lastPercent = percent;
        overlay.webContents.send('network:remote-pet-asset-progress', {
          petId: pet.petId,
          assetHash: downloadableAsset.hash,
          receivedBytes: progress.receivedBytes,
          totalBytes: progress.totalBytes,
          percent
        });
      };
      reportAssetProgress({ receivedBytes: 0, totalBytes: null, percent: 0 });
      remoteAssetCache.resolveWithRetry(downloadableAsset, {
        onProgress: reportAssetProgress,
        shouldRetry: () => remoteAssetRequests.get(pet.petId) === request &&
          networkManager.remoteRoutes.has(pet.petId)
      }).then((asset) => {
        if (remoteAssetRequests.get(pet.petId) === request &&
            networkManager.remoteRoutes.has(pet.petId) &&
            overlay && !overlay.isDestroyed()) {
          const materialized = materializeNetworkAsset(asset);
          overlay.webContents.send(channel, {
            ...pet,
            asset: materialized,
            targetDisplayId: assignedDisplay.id
          });
        }
      }).catch((error) => {
        if (remoteAssetRequests.get(pet.petId) === request) {
          console.error(`PETNET_ASSET_DOWNLOAD_FAILED ${downloadableAsset.hash} ${error.message}`);
          if (overlay && !overlay.isDestroyed()) {
            overlay.webContents.send('network:remote-pet-asset-failed', {
              petId: pet.petId,
              assetHash: downloadableAsset.hash
            });
          }
        }
      }).finally(() => {
        if (remoteAssetRequests.get(pet.petId) === request) {
          remoteAssetRequests.delete(pet.petId);
        }
      });
    }
  };
  networkManager.on('remote-pet-snapshot', (pet) => {
    if (desktopMock && !desktopMockConnectedLogged) {
      desktopMockConnectedLogged = true;
      console.log(`DESKTOP_MOCK_CONNECTED ${desktopMockId} ${pet.petId}`);
    }
    forwardRemotePet('network:remote-pet', pet);
  });
  networkManager.on('remote-pet-removed', (petId) => {
    remoteDisplayAssignments.delete(petId);
    remoteAssetRequests.delete(petId);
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
    sendNetworkStatus(status);
  });
}

function managementRoute(value) {
  const route = String(value || '').trim();
  if (route === '/petnet' ||
      route === '/lan' ||
      route === '/pet' ||
      route === '/pets' ||
      route.startsWith('/pets/') ||
      route === '/settings') return route;
  return '/petnet';
}

function showManagementWindow(
  route = '/petnet',
  { focusDisplayName = false, confirmDesktopUpdate = false } = {}
) {
  const targetRoute = managementRoute(route);
  const navigation = { route: targetRoute, focusDisplayName, confirmDesktopUpdate };
  if (managementWindow && !managementWindow.isDestroyed()) {
    managementWindow.show();
    managementWindow.focus();
    managementWindow.webContents.send('management:navigate', navigation);
    notifyRoomInviteAvailable();
    return;
  }
  managementWindow = new BrowserWindow({
    width: 940,
    height: 760,
    minWidth: 680,
    minHeight: 600,
    title: `pethop v${app.getVersion()}`,
    icon: path.join(__dirname, '..', 'assets', 'app-icon.png'),
    backgroundColor: '#120e0b',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#e8cdb0',
      height: 36
    },
    webPreferences: {
      preload: path.join(__dirname, 'management-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  const devUrl = String(process.env.PETHOP_UI_DEV_URL || '').trim();
  if (devUrl) {
    managementWindow.loadURL(`${devUrl.replace(/\/$/, '')}/#${targetRoute}`);
  } else {
    managementWindow.loadFile(
      path.join(__dirname, '..', 'ui-dist', 'index.html'),
      { hash: targetRoute }
    );
  }
  managementWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  managementWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  managementWindow.webContents.on('did-finish-load', () => {
    sendNetworkStatus();
    sendPetLibraryChanged();
    sendDesktopUpdateStatus();
    managementWindow.webContents.send('management:navigate', navigation);
    notifyRoomInviteAvailable();
  });
  managementWindow.on('closed', () => { managementWindow = null; });
}

function clientPetItems() {
  const items = BUILT_IN_PETS.map((pet) => ({
    key: `built-in:${pet.id}`,
    kind: 'built-in',
    id: pet.id,
    name: pet.name,
    selected: petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id
  }));
  let installed = [];
  try {
    installed = installedPetProfiles();
  } catch (error) {
    console.error(`CLIENT_PET_LIST_FAILED ${error.message}`);
  }
  for (const pet of installed) {
    items.push({
      key: `installed:${pet.id}`,
      kind: 'installed',
      id: pet.id,
      name: pet.profile.name,
      selected: petProfileSelection.kind === 'installed' && petProfileSelection.id === pet.id
    });
  }
  if (petProfileSelection.kind === 'external' && petProfile) {
    items.push({
      key: `external:${petProfile.id}`,
      kind: 'external',
      id: petProfile.id,
      name: petProfile.name,
      selected: true
    });
  }
  return items;
}

function clientDisplayItems() {
  const primaryId = screen.getPrimaryDisplay().id;
  const activeId = selectedDisplayId ?? primaryId;
  return screen.getAllDisplays().map((display, index) => ({
    id: display.id,
    label: `显示器 ${index + 1}${display.id === primaryId ? ' · 主显示器' : ''}`,
    detail: `${display.bounds.width}×${display.bounds.height}`,
    selected: String(display.id) === String(activeId)
  }));
}

function clientNetworkSnapshot() {
  if (!networkManager) {
    return { connected: false, petnetConnected: false, remotePetCount: 0 };
  }
  let status = null;
  try {
    status = networkManager.status();
  } catch (error) {
    console.error(`CLIENT_NETWORK_STATUS_FAILED ${error.message}`);
  }
  return {
    connected: networkManager.hasActiveRoomConnection() === true,
    petnetConnected: Boolean(status?.outbound?.some((connection) =>
      connection.networkMode === 'petnet' &&
      (connection.state === 'OPEN' || connection.state === 'CONNECTING')
    )),
    remotePetCount: Math.max(0, Number(status?.remotePetCount) || 0)
  };
}

function clientStateSnapshot() {
  const pets = clientPetItems();
  const activePet = pets.find((pet) => pet.selected) || null;
  const displays = clientDisplayItems();
  const activeDisplay = displays.find((display) => display.selected) || displays[0] || null;
  return {
    version: app.getVersion(),
    tools: {
      items: clientTools.CLIENT_TOOLS.map((tool) => clientTools.publicToolDescriptor(tool)),
      activeId: clientTools.isClientToolId(rendererToolState.activeId)
        ? rendererToolState.activeId
        : clientTools.DEFAULT_CLIENT_TOOL_ID,
      locked: rendererToolState.locked === true
    },
    pets: {
      items: pets,
      activeKey: activePet?.key || ''
    },
    displays: {
      items: displays,
      activeId: activeDisplay?.id ?? null
    },
    network: clientNetworkSnapshot(),
    update: desktopUpdateStatus()
  };
}

function publishClientState() {
  if (!clientControl) return null;
  return clientControl.publish();
}

function isTrustedClientSender(sender) {
  return Boolean(
    (overlay && !overlay.isDestroyed() && sender === overlay.webContents) ||
    (managementWindow && !managementWindow.isDestroyed() &&
      sender === managementWindow.webContents)
  );
}

function updateRendererToolState(state, { publish = true } = {}) {
  if (!state || typeof state !== 'object' ||
      !clientTools.isClientToolId(state.activeId) ||
      typeof state.locked !== 'boolean') return false;
  if (rendererToolState.activeId === state.activeId &&
      rendererToolState.locked === state.locked) return false;
  rendererToolState = { activeId: state.activeId, locked: state.locked };
  if (publish) publishClientState();
  return true;
}

function rejectPendingClientProviderRequests(message) {
  for (const pending of pendingClientProviderRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
  }
  pendingClientProviderRequests.clear();
}

function requestOverlayClientProvider(method, payload) {
  if (!overlay || overlay.isDestroyed() || overlay.webContents.isDestroyed()) {
    return Promise.reject(new Error('桌面交互尚未就绪'));
  }
  return new Promise((resolve, reject) => {
    const id = `client-provider-${++clientProviderSequence}`;
    const timer = setTimeout(() => {
      pendingClientProviderRequests.delete(id);
      reject(new Error('桌面交互响应超时'));
    }, 4000);
    pendingClientProviderRequests.set(id, { resolve, reject, timer });
    overlay.webContents.send('client:provider-command', { id, method, payload });
  });
}

function setupClientControl() {
  if (clientControl) return clientControl;
  clientControl = new ClientControlCenter({ getSnapshot: clientStateSnapshot });

  clientControl.register('tools.activate', (payload) => {
    if (!clientTools.isClientToolId(payload.toolId)) {
      throw new Error('未知的桌面工具');
    }
    return requestOverlayClientProvider('tools.activate', { toolId: payload.toolId });
  });
  clientControl.register('tools.cycle', (payload) => {
    const direction = Number(payload.direction) < 0 ? -1 : 1;
    return requestOverlayClientProvider('tools.cycle', { direction });
  });
  clientControl.register('pet.activate', (payload) => {
    const kind = payload.kind;
    const id = payload.id;
    if ((kind !== 'built-in' && kind !== 'installed') ||
        typeof id !== 'string' || !id || id.length > 100) {
      throw new Error('宠物选择无效');
    }
    activateManagedPet(kind, id);
    return { activeKey: `${kind}:${id}` };
  });
  clientControl.register('display.activate', (payload) => {
    if (payload.id === undefined || payload.id === null ||
        String(payload.id).length > 100) {
      throw new Error('显示器选择无效');
    }
    const display = screen.getAllDisplays().find((candidate) =>
      String(candidate.id) === String(payload.id)
    );
    if (!display) throw new Error('显示器不存在');
    selectDisplay(display.id);
    return { id: display.id };
  });
  clientControl.register('management.open', (payload) => {
    const route = String(payload.route || '');
    if (!['/petnet', '/lan', '/pet', '/pets', '/settings'].includes(route)) {
      throw new Error('管理页面无效');
    }
    showManagementWindow(route);
    return { route };
  });
  clientControl.register('network.leave', () => {
    if (!networkManager?.hasActiveRoomConnection()) {
      throw new Error('当前不在房间中');
    }
    networkManager.disconnectActiveRoom();
    return { disconnected: true };
  });
  clientControl.register('update.install', (payload) => {
    if (!availableDesktopUpdate) throw new Error('当前没有可用更新');
    if (desktopUpdateDialogOpen || desktopUpdateInstallInProgress) {
      return { alreadyStarted: true };
    }
    void installAvailableDesktopUpdate({
      confirmed: payload.confirmed === true
    }).catch((error) => {
      console.error(`UPDATE_OFFER_FAILED ${error.message}`);
    });
    return { started: true };
  });
  clientControl.register('app.quit', () => {
    isQuitting = true;
    setTimeout(() => app.quit(), 0);
    return { quitting: true };
  });

  clientControl.subscribe((snapshot) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('client:snapshot', snapshot);
    }
    if (managementWindow && !managementWindow.isDestroyed()) {
      managementWindow.webContents.send('client:snapshot', snapshot);
    }
  });

  ipcMain.handle('client:invoke', (event, method, payload) => {
    if (!isTrustedClientSender(event.sender)) {
      return { ok: false, error: '客户端请求来源无效' };
    }
    return clientControl.invoke(method, payload);
  });
  ipcMain.handle('client:snapshot', (event) => {
    if (!isTrustedClientSender(event.sender)) return null;
    return clientControl.snapshot();
  });
  ipcMain.on('client:tool-state', (event, state) => {
    if (!overlay || overlay.isDestroyed() ||
        event.sender !== overlay.webContents) return;
    updateRendererToolState(state);
  });
  ipcMain.on('client:provider-result', (event, message) => {
    if (!overlay || overlay.isDestroyed() ||
        event.sender !== overlay.webContents) return;
    const id = typeof message?.id === 'string' ? message.id : '';
    const pending = pendingClientProviderRequests.get(id);
    if (!pending) return;
    pendingClientProviderRequests.delete(id);
    clearTimeout(pending.timer);
    if (message.ok) {
      updateRendererToolState(message.value, { publish: false });
      pending.resolve(message.value);
    } else {
      pending.reject(new Error(
        typeof message.error === 'string' && message.error
          ? message.error
          : '桌面交互失败'
      ));
    }
  });
  return clientControl;
}

function sendDesktopBounds() {
  if (!overlay || overlay.isDestroyed()) return;
  const bounds = virtualDesktopBounds();
  overlay.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  const viewportBounds = alignDesktopBoundsToViewport(bounds, overlay.getContentBounds());
  overlay.webContents.send('desktop-bounds', viewportBounds);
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
      backgroundThrottling: false,
      additionalArguments: desktopMock ? ['--pethop-desktop-mock'] : []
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
    if (!desktopMock) overlay.showInactive();
  });
  overlay.webContents.on('did-finish-load', () => {
    if (desktopMock) {
      console.log(`DESKTOP_MOCK_RENDERER_READY ${desktopMockId} hidden=${!overlay.isVisible()}`);
    }
    sendDesktopBounds();
    sendPetProfile();
    sendDesktopUpdateStatus();
    if (smokeTest) {
      setTimeout(async () => {
        try {
          const initialState = await overlay.webContents.executeJavaScript(`({
            state: window.__petDebug.state,
            sceneId: window.__petDebug.sceneId,
            launchObjectVisible: window.__petDebug.launchObjectVisible
          })`);
          overlay.webContents.send('pet-command', 'default:slingshot:start');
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
              directionalSlingshotState: [
                'fly-left',
                'fly-right',
                'fly-up',
                'fly-down'
              ].includes(window.__petDebug.state),
              remainedInDefaultScene: window.__petDebug.sceneId === 'default',
              ballisticFlight:
                window.__petDebug.slingshotFlightModel === 'ballistic' &&
                window.__petDebug.slingshotReturnMode === 'walk' &&
                window.__petDebug.trajectoryGuideVisible === false &&
                window.__petDebug.ballisticSelfTestPassed,
              skillPromptPresent: Boolean(document.getElementById('skill')) ||
                document.body.innerText.includes('本次技能'),
              debug: window.__petDebug || null,
              viewport: [window.innerWidth, window.innerHeight]
            };
          })()`);
          if (!state.canvas || !state.painted || !state.debug ||
              state.debug.frames < 1 || !state.debug.spriteLoaded ||
              !state.debug.stateMachine || !state.debug.state ||
              !state.debug.selfTestPassed || state.debug.stateCount < 31 ||
              !state.debug.coordinateMappingSelfTestPassed ||
              state.debug.launchObjectVisible || !state.debug.stateActionLaunch ||
              !state.debug.petCollisionEngine ||
              !state.debug.collisionEngineSelfTestPassed ||
              state.initialState.sceneId !== 'default' ||
              state.initialState.state === 'sling-ready' ||
              state.initialState.launchObjectVisible ||
              !state.launchVisibleBefore ||
              !state.stateActionTriggered ||
              !state.directionalSlingshotState ||
              !state.remainedInDefaultScene ||
              !state.ballisticFlight ||
              state.skillPromptPresent) {
            throw new Error('Renderer did not initialize the desktop pet');
          }
          if (petContextMenuItems().some((item) => item.label === '弹弓')) {
            throw new Error('Slingshot should be selected as a desktop interaction');
          }
          state.slingshotMenuPlacementPassed = true;
          const settingsItem = petContextMenuItems()
            .find((item) => item.label === '设置');
          if (!settingsItem || typeof settingsItem.click !== 'function') {
            throw new Error('Pet context menu is missing the settings action');
          }
          const contextItems = petContextMenuItems();
          const contextFirstSeparator = contextItems.findIndex((item) => item.type === 'separator');
          const packageManagementIndex = contextItems
            .findIndex((item) => item.label === '宠物包管理');
          if (packageManagementIndex < 0 || packageManagementIndex >= contextFirstSeparator ||
              contextItems.some((item) => item.label === '导入宠物包…')) {
            throw new Error('Pet context menu package actions are not grouped correctly');
          }
          let roomDisconnected = false;
          const activeExitRoomItem = exitRoomMenuItem({
            hasActiveRoomConnection: () => true,
            disconnectActiveRoom: () => { roomDisconnected = true; }
          });
          activeExitRoomItem?.click();
          if (activeExitRoomItem?.label !== '退出房间' || !roomDisconnected ||
              exitRoomMenuItem({ hasActiveRoomConnection: () => false }) !== null) {
            throw new Error('Pet context menu room exit action is invalid');
          }
          const clientCapabilities = [
            'tools.activate',
            'tools.cycle',
            'pet.activate',
            'display.activate',
            'management.open',
            'network.leave',
            'update.install',
            'app.quit'
          ];
          if (!clientCapabilities.every((method) => clientControl?.has(method)) ||
              clientControl.snapshot().tools.items.length !== 4) {
            throw new Error('Client control capabilities are incomplete');
          }
          state.petSettingsMenuPassed = true;
          state.clientCapabilitiesPassed = true;
          const petBeforeImport = petProfile.id;
          const importFixture = BUILT_IN_PETS
            .find((pet) => pet.id !== DEFAULT_BUILT_IN_PET_ID) || BUILT_IN_PETS[0];
          const importFixturePath = path.join(
            app.getPath('temp'),
            `pethop-self-test-${process.pid}.pethop`
          );
          fs.writeFileSync(
            importFixturePath,
            bundlePetPackage(readPetManifest(importFixture.manifestPath))
          );
          let importedFixture;
          try {
            importedFixture = importPetProfileFromPath(importFixturePath);
          } finally {
            fs.rmSync(importFixturePath, { force: true });
          }
          if (petProfile.id !== petBeforeImport ||
              importedFixture.profile.id !== importFixture.id) {
            throw new Error('Importing a pet unexpectedly changed the active pet');
          }
          const installedFixtureLabel = `已导入 · ${importFixture.name}`;
          const installedFixtureItem = petSwitchMenuItems()
            .find((item) => item.label === installedFixtureLabel);
          if (!installedFixtureItem || installedFixtureItem.type !== 'radio' ||
              typeof installedFixtureItem.click !== 'function') {
            throw new Error('Imported pet is missing from the switch menu');
          }
          const petRadioGroup = petSwitchMenuItems();
          const firstRadio = petRadioGroup.findIndex((item) => item.type === 'radio');
          const lastRadio = petRadioGroup.findLastIndex((item) => item.type === 'radio');
          if (petRadioGroup.slice(firstRadio, lastRadio + 1)
            .some((item) => item.type === 'separator')) {
            throw new Error('Pet context menu radio group is split by a separator');
          }
          installedFixtureItem.click();
          const selectedInstalledFixture = petSwitchMenuItems()
            .find((item) => item.label === installedFixtureLabel);
          if (petProfile.id !== importFixture.id ||
              petProfileSelection.kind !== 'installed' ||
              !selectedInstalledFixture?.checked) {
            throw new Error('Pet context menu switch did not activate the imported pet');
          }
          for (const [index, expectedPet] of BUILT_IN_PETS.entries()) {
            const item = petSwitchMenuItems()[index];
            if (!item || item.label !== expectedPet.name || item.type !== 'radio' ||
                typeof item.click !== 'function') {
              throw new Error(`Pet context menu switch is missing ${expectedPet.name}`);
            }
            item.click();
            const selected = petSwitchMenuItems()[index];
            if (petProfile.id !== expectedPet.id ||
                petProfileSelection.kind !== 'built-in' || !selected?.checked) {
              throw new Error(`Pet context menu switch did not activate ${expectedPet.name}`);
            }
          }
          const defaultPetIndex = BUILT_IN_PETS
            .findIndex((pet) => pet.id === DEFAULT_BUILT_IN_PET_ID);
          const defaultPetItem = petSwitchMenuItems()[defaultPetIndex];
          defaultPetItem?.click();
          const selectedDefaultPet = petSwitchMenuItems()[defaultPetIndex];
          if (petProfile.id !== DEFAULT_BUILT_IN_PET_ID || !selectedDefaultPet?.checked) {
            throw new Error('Pet context menu switch did not restore the default pet');
          }
          if (petSwitchMenuItems().some((item) => item.label === '导入宠物包…')) {
            throw new Error('Pet context menu import action is mixed into the switch submenu');
          }
          state.petSwitchPassed = true;
          state.petImportInstallOnly = true;
          state.petInstalledSwitchPassed = true;
          state.petImportSeparated = true;
          if (clientControl.snapshot().update.available) {
            throw new Error('Client update state is visible without an available update');
          }
          availableDesktopUpdate = {
            latestTag: 'v9.9.9',
            latestVersion: '9.9.9',
            currentVersion: app.getVersion()
          };
          if (!clientControl.snapshot().update.available ||
              clientControl.snapshot().update.latestVersion !== '9.9.9') {
            throw new Error('Client update state is missing for an available update');
          }
          desktopUpdateInstallInProgress = true;
          desktopUpdateInstallProgress = { phase: 'downloading', percent: 42 };
          if (!clientControl.snapshot().update.installing ||
              clientControl.snapshot().update.percent !== 42) {
            throw new Error('Client update state does not expose download progress');
          }
          desktopUpdateInstallInProgress = false;
          desktopUpdateInstallProgress = null;
          availableDesktopUpdate = null;
          state.clientUpdateStatePassed = true;
          availableDesktopUpdate = {
            latestTag: 'v9.9.9',
            latestVersion: '9.9.9',
            currentVersion: app.getVersion()
          };
          showManagementWindow('/petnet');
          if (managementWindow.webContents.isLoadingMainFrame()) {
            await new Promise((resolve) => {
              managementWindow.webContents.once('did-finish-load', resolve);
            });
          }
          const managementState = await managementWindow.webContents.executeJavaScript(`(async () => {
            const developmentUi = ${JSON.stringify(Boolean(process.env.PETHOP_UI_DEV_URL))};
            const headerHeight = () =>
              document.querySelector('.page-header')?.getBoundingClientRect().height;
            const headerHeights = [headerHeight()];
            const expectedRoomInvite = ${JSON.stringify(findRoomDeepLink(process.argv)?.roomId || null)};
            let roomInviteReady = !expectedRoomInvite;
            if (expectedRoomInvite) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              roomInviteReady =
                Boolean(document.querySelector('[data-dialog-content]')) &&
                document.querySelector('#join-room-id')?.value === expectedRoomInvite;
              document.querySelector('[data-dialog-close]')?.click();
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            const petnetPageReady =
              window.location.hash === '#/petnet' &&
              Boolean(document.querySelector('a[href="#/petnet"]')) &&
              Boolean(document.querySelector('a[href="#/lan"]')) &&
              Boolean(document.querySelector('a[href="#/pet"]')) &&
              Boolean(document.querySelector('a[href="#/pets"]')) &&
              document.body.innerText.includes('宠联网') &&
              !document.body.innerText.includes('宠联网主服务器');
            document.querySelector('#create-room-trigger')?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const createDialogReady =
              Boolean(document.querySelector('[data-dialog-content]')) &&
              document.body.innerText.includes('密码不会以明文写入服务端') &&
              Boolean(document.querySelector('#create-room-password'));
            document.querySelector('[data-dialog-close]')?.click();
            document.querySelector('#join-room-trigger')?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const joinDialogReady =
              Boolean(document.querySelector('[data-dialog-content]')) &&
              document.body.innerText.includes('如果房主设置了密码') &&
              Boolean(document.querySelector('#join-room-id'));
            document.querySelector('[data-dialog-close]')?.click();
            const petnetReady = petnetPageReady && createDialogReady && joinDialogReady;
            const petnetDirectReady = Boolean(
              document.querySelector('input[aria-label="宠联网房间 WebSocket 地址"]')
            );
            window.location.hash = '/lan';
            await new Promise((resolve) => setTimeout(resolve, 200));
            headerHeights.push(headerHeight());
            const lanReady =
              window.location.hash === '#/lan' &&
              Boolean(document.querySelector('.lan-discovery-control input[role="switch"]')) &&
              document.body.innerText.includes('局域网连接') &&
              Boolean(document.querySelector('input[aria-label="局域网服务器地址"]'));
            window.location.hash = '/pet';
            await new Promise((resolve) => setTimeout(resolve, 200));
            headerHeights.push(headerHeight());
            const petProfileReady =
              window.location.hash === '#/pet' &&
              document.body.innerText.includes('显示名称') &&
              document.body.innerText.includes('成长与睡眠行为');
            window.location.hash = '/pets';
            await new Promise((resolve) => setTimeout(resolve, 300));
            headerHeights.push(headerHeight());
            const listedPets = await window.pethopAdmin.listPets();
            const listedDefaultPet = listedPets.find((pet) => pet.key === 'built-in:orange-owl');
            const previewPayloadReady =
              listedDefaultPet?.previewAnimation?.frameDataUrls?.length > 1 &&
              listedDefaultPet.previewAnimation.collisionTrack?.length > 0;
            const firstPetCard = document.querySelector('.pet-card');
            const firstPetPreview = firstPetCard?.querySelector('.pet-preview');
            const initialPreviewFrame = firstPetPreview?.style.backgroundImage;
            firstPetCard?.dispatchEvent(new MouseEvent('mouseenter'));
            for (let attempt = 0; attempt < 20 &&
                firstPetPreview?.style.backgroundImage === initialPreviewFrame; attempt += 1) {
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            const hoverAnimationReady =
              Boolean(initialPreviewFrame) &&
              firstPetPreview?.style.backgroundImage !== initialPreviewFrame;
            firstPetCard?.dispatchEvent(new MouseEvent('mouseleave'));
            const petsReady =
              window.location.hash === '#/pets' &&
              document.querySelector('.page-header .button')?.textContent.includes('导入宠物包') &&
              !document.body.innerText.includes('管理你的桌面伙伴') &&
              document.body.innerText.includes('橘团') &&
              previewPayloadReady &&
              hoverAnimationReady;
            window.location.hash = '/pets/built-in%3Aorange-owl';
            await new Promise((resolve) => setTimeout(resolve, 400));
            headerHeights.push(headerHeight());
            const colliderToggle = document.querySelector('.detail-actions button[aria-pressed]');
            if (developmentUi) {
              colliderToggle?.click();
              await new Promise((resolve) => setTimeout(resolve, 150));
            }
            const colliderPreviewCount =
              document.querySelectorAll('.pet-preview-collider, .pet-preview-polygon').length;
            const animationCardCount = document.querySelectorAll('.animation-card').length;
            const declaredAnimationCount = Number(
              document.querySelector('.animation-gallery')?.dataset.animationCount
            );
            const colliderDebugReady = developmentUi
              ? Boolean(colliderToggle) && colliderToggle.getAttribute('aria-pressed') === 'true' &&
                colliderPreviewCount === animationCardCount + 1 &&
                document.querySelectorAll('.pet-preview-polygon').length > 0
              : !colliderToggle && colliderPreviewCount === 0;
            const detailReady =
              window.location.hash === '#/pets/built-in%3Aorange-owl' &&
              document.body.innerText.includes('动作一览') &&
              !document.body.innerText.includes('包信息') &&
              !document.body.innerText.includes('内容哈希') &&
              declaredAnimationCount > 0 &&
              declaredAnimationCount === animationCardCount &&
              Boolean(document.querySelector('.page-scrollbar[role="scrollbar"]')) &&
              colliderDebugReady;
            window.location.hash = '/settings';
            await new Promise((resolve) => setTimeout(resolve, 200));
            headerHeights.push(headerHeight());
            const settingsReady =
              window.location.hash === '#/settings' &&
              document.body.innerText.includes('避开系统栏') &&
              !document.body.innerText.includes('宠联网主服务器');
            return {
              networkReady:
                petnetReady &&
                (developmentUi ? petnetDirectReady : !petnetDirectReady) &&
                lanReady,
              roomInviteReady,
              petProfileReady,
              petsReady,
              detailReady,
              settingsReady,
              headerHeightReady: headerHeights.every((height) => height === 96),
              updateReady:
                document.querySelector('.sidebar-update')?.textContent.includes('更新 v9.9.9'),
              apiReady:
                typeof window.pethopAdmin?.listPets === 'function' &&
                typeof window.pethopAdmin?.getAppSettings === 'function' &&
                typeof window.pethopAdmin?.setAvoidSystemBars === 'function' &&
                typeof window.pethopAdmin?.setLanDiscoveryEnabled === 'function' &&
                typeof window.pethopAdmin?.disconnectPetnet === 'function' &&
                typeof window.pethopAdmin?.copyRoomInvite === 'function' &&
                typeof window.pethopAdmin?.consumeRoomInvite === 'function' &&
                typeof window.pethopAdmin?.onRoomInvite === 'function' &&
                typeof window.pethopAdmin?.getDesktopUpdateStatus === 'function' &&
                typeof window.pethopAdmin?.installDesktopUpdate === 'function'
            };
          })()`);
          if (!managementState.networkReady ||
              !managementState.roomInviteReady ||
              !managementState.petProfileReady ||
              !managementState.petsReady ||
              !managementState.detailReady ||
              !managementState.settingsReady ||
              !managementState.headerHeightReady ||
              !managementState.updateReady ||
              !managementState.apiReady) {
            throw new Error(
              `Management UI routes or preload API did not initialize: ${JSON.stringify(managementState)}`
            );
          }
          state.deepLinkInvitePassed = managementState.roomInviteReady;
          state.managementUiPassed = true;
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
  overlay.webContents.on('destroyed', () => {
    rejectPendingClientProviderRequests('桌面交互已关闭');
  });
  overlay.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    app.quit();
  });
}

async function installAvailableDesktopUpdate({ confirmed = false } = {}) {
  const update = availableDesktopUpdate;
  if (!update || desktopUpdateDialogOpen || desktopUpdateInstallInProgress) return;
  desktopUpdateDialogOpen = true;
  try {
    if (!confirmed) {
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
    }

    desktopUpdateInstallInProgress = true;
    desktopUpdateInstallProgress = { phase: 'downloading', percent: 0 };
    sendDesktopUpdateStatus();
    let installerLaunched = false;
    try {
      await downloadAndLaunchDesktopUpdate(update.latestTag, {
        onProgress: setDesktopUpdateInstallProgress
      });
      installerLaunched = true;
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
      if (!installerLaunched) {
        desktopUpdateInstallInProgress = false;
        desktopUpdateInstallProgress = null;
        sendDesktopUpdateStatus();
      }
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
  sendDesktopUpdateStatus();
  if (offer && availableDesktopUpdate) await installAvailableDesktopUpdate();
}

function maybeOfferDesktopUpdate() {
  if (smokeTest || !app.isPackaged || process.mas) return;
  const check = async () => {
    if (desktopUpdateCheckInProgress || isQuitting) return;
    desktopUpdateCheckInProgress = true;
    try {
      await discoverDesktopUpdate();
    } catch (error) {
      console.error(`UPDATE_OFFER_FAILED ${error.message}`);
    } finally {
      desktopUpdateCheckInProgress = false;
    }
  };
  desktopUpdateInitialTimer = setTimeout(() => {
    desktopUpdateInitialTimer = null;
    void check();
    desktopUpdateIntervalTimer = setInterval(() => {
      void check();
    }, DESKTOP_UPDATE_CHECK_INTERVAL_MS);
  }, DESKTOP_UPDATE_INITIAL_DELAY_MS);
}

function exitRoomMenuItem(manager = networkManager) {
  if (!manager?.hasActiveRoomConnection()) return null;
  return {
    label: '退出房间',
    click: () => manager.disconnectActiveRoom()
  };
}

function petContextMenuItems() {
  const exitRoomItem = exitRoomMenuItem();
  return [
    {
      label: `切换宠物（当前：${petProfile?.name || '默认宠物'}）`,
      submenu: petSwitchMenuItems()
    },
    { label: '宠物包管理', click: () => showManagementWindow('/pets') },
    { type: 'separator' },
    { label: '宠联网', click: () => showManagementWindow('/petnet') },
    ...(exitRoomItem ? [exitRoomItem] : []),
    { type: 'separator' },
    { label: '设置', click: () => showManagementWindow('/settings') }
  ];
}

ipcMain.on('pointer-mode', (_event, interactive) => {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!Boolean(interactive), { forward: true });
});

ipcMain.on('update:open-management', (event) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents) return;
  if (!availableDesktopUpdate) return;
  showManagementWindow('/settings', { confirmDesktopUpdate: true });
});

ipcMain.on('show-pet-menu', () => {
  const menu = Menu.buildFromTemplate(petContextMenuItems());
  menu.popup({ window: overlay });
});

ipcMain.on('show-remote-pet-menu', (_event, target) => {
  if (!target || typeof target !== 'object') return;
  const { targetPetId } = target;
  if (typeof targetPetId !== 'string' ||
      !targetPetId ||
      targetPetId.length > 100) return;
  const interact = (action) => {
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('remote-interaction-command', { targetPetId, action });
    }
  };
  const exitRoomItem = exitRoomMenuItem();
  const template = [
    { label: '🔨 锤一下', click: () => interact('punch') },
    { label: '❤️ 送爱心', click: () => interact('heart') },
    ...(exitRoomItem ? [{ type: 'separator' }, exitRoomItem] : [])
  ];
  Menu.buildFromTemplate(template).popup({ window: overlay });
});

ipcMain.on('network:pet-snapshot', (_event, snapshot) => {
  if (desktopMock && !desktopMockPublishingLogged) {
    desktopMockPublishingLogged = true;
    console.log(`DESKTOP_MOCK_PUBLISHING ${desktopMockId} ${snapshot?.petId || 'unknown'}`);
  }
  networkManager?.updateLocalPet(snapshot);
});

ipcMain.on('network:send-interaction', (_event, targetPetId, action, payload) => {
  networkManager?.sendInteraction(targetPetId, action, payload);
});

ipcMain.handle('app:get-version', () => app.getVersion());
ipcMain.handle('app:get-settings', () => ({ avoidSystemBars }));
ipcMain.handle('app:set-avoid-system-bars', (_event, enabled) => {
  if (typeof enabled !== 'boolean') {
    return { ok: false, error: '系统栏避让开关状态无效' };
  }
  const previousValue = avoidSystemBars;
  try {
    avoidSystemBars = enabled;
    saveAppSettings();
    sendDesktopBounds();
    return { ok: true, value: { avoidSystemBars } };
  } catch (error) {
    avoidSystemBars = previousValue;
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('update:get-status', () => desktopUpdateStatus());
ipcMain.handle('update:install', (event, options) => {
  if (!managementWindow || managementWindow.isDestroyed() || event.sender !== managementWindow.webContents) {
    return { ok: false, error: '更新请求来源无效' };
  }
  if (!availableDesktopUpdate) {
    return { ok: false, error: '当前没有可用更新' };
  }
  if (desktopUpdateDialogOpen || desktopUpdateInstallInProgress) {
    return { ok: true, alreadyStarted: true };
  }
  void installAvailableDesktopUpdate({ confirmed: options?.confirmed === true }).catch((error) => {
    console.error(`UPDATE_INSTALL_FAILED ${error.message}`);
  });
  return { ok: true };
});
ipcMain.handle('pets:list', () => petManagementEntries());
ipcMain.handle('pets:import', async () => {
  const options = {
    title: '导入宠物包',
    properties: ['openFile'],
    filters: [
      { name: 'pethop 宠物包', extensions: ['pethop'] }
    ]
  };
  const result = managementWindow && !managementWindow.isDestroyed()
    ? await dialog.showOpenDialog(managementWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths[0]) {
    return { ok: true, canceled: true, pets: petManagementEntries() };
  }
  return importPetProfileResult(result.filePaths[0]);
});
ipcMain.handle('pets:import-path', (_event, filePath) => importPetProfileResult(filePath));
ipcMain.handle('pets:replace-from-path', (event, filePath) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents) {
    return { ok: false, error: '宠物替换请求来源无效' };
  }
  return replacePetProfileResult(filePath);
});
ipcMain.handle('pets:activate', (_event, payload) => {
  try {
    const kind = payload?.kind;
    const id = payload?.id;
    if ((kind !== 'built-in' && kind !== 'installed') ||
        typeof id !== 'string' ||
        !id ||
        id.length > 100) {
      throw new Error('宠物选择无效');
    }
    activateManagedPet(kind, id);
    return { ok: true, pets: petManagementEntries() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('pets:remove', (_event, id) => {
  try {
    if (typeof id !== 'string' || !id || id.length > 100) {
      throw new Error('宠物标识无效');
    }
    const installed = installedPetProfiles().find((pet) => pet.id === id);
    if (!installed) throw new Error(`已安装宠物不存在：${id}`);
    if (petProfileSelection.kind === 'installed' && petProfileSelection.id === id) {
      activateManagedPet('built-in', DEFAULT_BUILT_IN_PET_ID);
    }
    if (!removeInstalledPet(petLibraryPath(), installedPetDirectory(), id)) {
      throw new Error(`无法删除宠物：${id}`);
    }
    publishClientState();
    const pets = petManagementEntries();
    sendPetLibraryChanged();
    return { ok: true, pets };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('network:get-status', () => networkStatus());
ipcMain.handle('network:set-lan-discovery-enabled', async (_event, enabled) => {
  if (typeof enabled !== 'boolean') {
    return { ok: false, error: '局域网发现开关状态无效' };
  }
  const operation = lanDiscoveryToggleOperation.catch(() => {}).then(async () => {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    if (enabled) {
      await networkManager.startDiscovery();
    } else {
      await networkManager.stopDiscovery({ clearPeers: true });
    }
    lanDiscoveryEnabled = enabled;
    saveNetworkSettings();
    sendNetworkStatus();
    return { ok: true, status: networkStatus() };
  });
  lanDiscoveryToggleOperation = operation.catch(() => {});
  try {
    return await operation;
  } catch (error) {
    sendNetworkStatus();
    return { ok: false, error: error.message, status: networkStatus() };
  }
});
ipcMain.handle('network:set-display-name', (_event, value) => {
  try {
    if (!networkManager) throw new Error('网络服务尚未启动');
    const displayName = normalizeDisplayName(value);
    networkManager.setDisplayName(displayName);
    saveNetworkIdentity(networkManager.identity);
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('identity:display-name', displayName);
    }
    sendNetworkStatus();
    return { ok: true, displayName };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('identity:get-display-name', () =>
  networkManager?.identity?.displayName || ''
);
ipcMain.handle('identity:get-pet-id', () =>
  networkManager?.identity?.petId || ''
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
ipcMain.handle('network:connect-url', (_event, value) => {
  try {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('远程服务器地址无效');
    }
    return { ok: true, url: networkManager.connectRemoteServer(value) };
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

ipcMain.handle('network:lan-connect-peer', (_event, userId) => {
  try {
    if (typeof userId !== 'string' || userId.length > 100) {
      throw new Error('设备标识无效');
    }
    return { ok: true, url: networkManager.connectDiscoveredPeer(userId) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('network:lan-disconnect-peer', (_event, userId) => {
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

ipcMain.handle('network:lan-connect-url', (_event, value) => {
  try {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('局域网服务器地址无效');
    }
    return { ok: true, url: networkManager.connectRemoteServer(value) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('network:lan-disconnect-url', (_event, value) => {
  try {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('局域网服务器地址无效');
    }
    if (!networkManager.disconnect(value)) {
      throw new Error('该局域网服务器当前未连接');
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

async function loginToPetnet() {
  if (!networkManager) throw new Error('网络服务尚未初始化');
  const session = await loginPetnet({
    serverUrl: petnetControlServerUrl,
    userId: networkManager.identity.userId,
    displayName: networkManager.identity.displayName
  });
  if (session.assetPublicBaseUrl) {
    remoteAssetCache.setPublicBaseUrl(session.assetPublicBaseUrl);
  }
  return session;
}

function petnetAssetCacheKey(asset) {
  return `${petnetControlServerUrl}\n${asset.hash}`;
}

async function cachePetnetAsset(session, asset) {
  const key = petnetAssetCacheKey(asset);
  const cached = petnetAssetReferences.get(key);
  if (cached) return cached;
  const pending = petnetAssetUploads.get(key);
  if (pending) return pending;
  const operation = lookupPetnetAsset({
    serverUrl: petnetControlServerUrl,
    accessToken: session.accessToken,
    asset
  }).then((stored) => stored || uploadPetnetAsset({
    serverUrl: petnetControlServerUrl,
    accessToken: session.accessToken,
    asset
  })).then((uploaded) => {
    petnetAssetReferences.set(key, uploaded);
    return uploaded;
  }).finally(() => {
    petnetAssetUploads.delete(key);
  });
  petnetAssetUploads.set(key, operation);
  return operation;
}

function publishPreparedPetnetAsset(sourceAsset, prepared) {
  if (!networkManager || networkManager.asset?.hash !== sourceAsset.hash) return false;
  remoteAssetCache.setPublicBaseUrl(prepared.publicBaseUrl);
  if (!networkManager.setPetnetAsset(prepared.asset)) {
    throw new Error('Invalid petnet asset reference');
  }
  return true;
}

async function prepareSelectedPetnetAsset(asset, session = null) {
  const activeSession = session || await loginToPetnet();
  const prepared = await cachePetnetAsset(activeSession, asset);
  publishPreparedPetnetAsset(asset, prepared);
  return activeSession;
}

async function preparePetnetAsset(session = null) {
  if (!networkManager) throw new Error('网络服务尚未初始化');
  const activeSession = session || await loginToPetnet();
  const currentAsset = profileNetworkAsset();
  const uploaded = await cachePetnetAsset(activeSession, currentAsset);
  remoteAssetCache.setPublicBaseUrl(uploaded.publicBaseUrl);
  if (!networkManager.setPetnetAsset(uploaded.asset)) {
    throw new Error('宠物素材引用无效');
  }
  return activeSession;
}

async function prefetchPetnetAssets(assets) {
  const uniqueAssets = new Map();
  for (const asset of Array.isArray(assets) ? assets : []) {
    if (validCdnAsset(asset)) uniqueAssets.set(asset.hash, asset);
  }
  await Promise.all([...uniqueAssets.values()].map((asset) => remoteAssetCache.resolve(asset)));
}

async function preparePetnetRoom(session, roomOperation) {
  const currentAssetOperation = preparePetnetAsset(session).then(
    (value) => ({ value }),
    (error) => ({ error })
  );
  const room = await roomOperation;
  if (!remoteAssetCache.publicBaseUrl) {
    const outcome = await currentAssetOperation;
    if (outcome.error) throw outcome.error;
  }
  const [outcome] = await Promise.all([
    currentAssetOperation,
    prefetchPetnetAssets(room.assets)
  ]);
  if (outcome.error) throw outcome.error;
  return room;
}

async function connectToPetnetServer(value, { refreshUrl = null } = {}) {
  if (!networkManager) throw new Error('网络服务尚未初始化');
  return networkManager.connectPetnetServerAndWait(value, { refreshUrl });
}

function directPetnetRefreshUrl(connection) {
  if (!connection.hasTicket) return async () => connection.websocketUrl;
  return async () => (await issuePetnetRoomTicket(connection)).websocketUrl;
}

function managedPetnetRefreshUrl({ roomId, password }) {
  return async () => {
    const session = await loginToPetnet();
    const room = await joinPetnetRoom({
      roomId,
      password,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    });
    return room.websocketUrl;
  };
}

const FRAME_MIME_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
});

function normalizePetResourcePath(value) {
  const reference = String(value || '').trim();
  if (!reference || reference.includes('\0') || reference.includes('\\') ||
      reference.startsWith('/') || /^[a-z]:/i.test(reference)) {
    throw new Error(`宠物资源路径无效：${reference}`);
  }
  const normalized = path.posix.normalize(reference.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`宠物资源路径越界：${reference}`);
  }
  if (!FRAME_MIME_TYPES[path.posix.extname(normalized).toLowerCase()]) {
    throw new Error(`宠物帧仅支持 PNG、JPEG 或 WebP：${reference}`);
  }
  return normalized;
}

function frameDataUrl(data, resourcePath) {
  const mimeType = FRAME_MIME_TYPES[path.posix.extname(resourcePath).toLowerCase()];
  if (!Buffer.isBuffer(data) || data.length < 1 || data.length > MAX_ATLAS_BYTES) {
    throw new Error(`宠物帧大小无效：${resourcePath}`);
  }
  return `data:${mimeType};base64,${data.toString('base64')}`;
}

function deterministicPetBundle(manifest, resources) {
  const zip = new AdmZip();
  const fixedTime = new Date('1980-01-01T00:00:00.000Z');
  zip.addFile(
    `${manifest.id}.pet.json`,
    Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  );
  for (const [resourcePath, data] of [...resources.entries()].sort(([a], [b]) =>
    a.localeCompare(b, 'en')
  )) {
    zip.addFile(resourcePath, data);
  }
  for (const entry of zip.getEntries()) entry.header.time = fixedTime;
  return zip.toBuffer();
}

function normalizeDirectoryPetProfile(manifest, manifestLabel, loadResource, bundleData = null) {
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('宠物 ID 必须使用小写 kebab-case');
  }
  const formatVersion = Number(manifest.formatVersion);
  const normalized = normalizeDirectoryPetManifest(manifest);
  const resources = new Map();
  const animations = {};
  for (const [name, animation] of Object.entries(normalized.animations)) {
    const frameDataUrls = animation.framePaths.map((reference) => {
      const resourcePath = normalizePetResourcePath(reference);
      let data = resources.get(resourcePath);
      if (!data) {
        data = loadResource(resourcePath);
        resources.set(resourcePath, data);
      }
      return frameDataUrl(data, resourcePath);
    });
    animations[name] = {
      fps: animation.fps,
      playback: animation.playback,
      frames: frameDataUrls.map((_, index) => index),
      frameDataUrls,
      ...(Array.isArray(animation.collisionTrack)
        ? { collisionTrack: animation.collisionTrack }
        : { frameColliders: animation.frameColliders || [] }),
      flipX: Boolean(animation.flipX),
      ...(animation.source ? { source: animation.source } : {})
    };
  }
  const data = bundleData || deterministicPetBundle(manifest, resources);
  if (data.length > 10 * 1024 * 1024) throw new Error('宠物 bundle 不能超过 10 MiB');
  const name = String(
    manifest.name || path.basename(manifestLabel, path.extname(manifestLabel))
  ).slice(0, 60);
  return {
    formatVersion,
    id,
    name,
    pet: {
      hash: crypto.createHash('sha256').update(data).digest('hex'),
      mimeType: 'application/zip',
      dataUrl: `data:application/zip;base64,${data.toString('base64')}`,
      sprite: {
        cellWidth: normalized.grid?.width || 192,
        cellHeight: normalized.grid?.height || 208,
        columns: 1,
        anchor: normalized.grid?.anchor || { x: 0.5, y: 0.9 }
      },
      animations,
      collisionShapes: normalized.collisionShapes || {},
      states: normalized.states,
      defaultAnimation: 'idle',
      wireProfile: {
        formatVersion,
        id,
        name,
        ...(formatVersion === PET_PACKAGE_FORMAT_VERSION
          ? { grid: normalized.grid, collisionShapes: manifest.collisionShapes, actions: manifest.actions }
          : { states: manifest.states }),
        defaultAnimation: 'idle'
      }
    }
  };
}

ipcMain.handle('petnet:connect-url', async (_event, value) => {
  try {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('宠联网房间地址无效');
    }
    const connection = roomConnectionFromWebSocketUrl(value);
    const session = await loginToPetnet();
    await preparePetnetRoom(session, getPetnetRoom({
      serverUrl: connection.roomServerUrl,
      roomId: connection.roomId,
      accessToken: session.accessToken
    }));
    const url = await connectToPetnetServer(connection.websocketUrl, {
      refreshUrl: directPetnetRefreshUrl(connection)
    });
    return {
      ok: true,
      url,
      value: rememberPetnetRoom(connection.roomId, connection.hasTicket)
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:get-recent-room', () =>
  recentPetnetRoomSummary(loadRecentPetnetRoom(recentPetnetRoomPath()))
);

ipcMain.handle('petnet:rejoin-recent-room', async () => {
  try {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const recentRoom = loadRecentPetnetRoom(recentPetnetRoomPath());
    if (!recentRoom) throw new Error('没有可再次加入的房间');
    if (recentRoom.hasPassword && !recentRoom.password) {
      throw new Error('旧的最近房间记录没有保存密码，请手动加入一次');
    }
    const session = await loginToPetnet();
    const room = await preparePetnetRoom(session, joinPetnetRoom({
      roomId: recentRoom.roomId,
      password: recentRoom.password || undefined,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    }));
    await connectToPetnetServer(room.websocketUrl, {
      refreshUrl: managedPetnetRefreshUrl({
        roomId: room.roomId,
        password: recentRoom.password || undefined
      })
    });
    rememberPetnetRoom(room.roomId, room.hasPassword, recentRoom.password);
    return {
      ok: true,
      value: {
        serverUrl: room.serverUrl,
        roomServerUrl: room.roomServerUrl,
        roomId: room.roomId,
        hasPassword: room.hasPassword,
        websocketUrl: room.websocketUrl
      }
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:consume-room-invite', () => {
  const invite = pendingRoomInvite;
  pendingRoomInvite = null;
  return invite;
});

ipcMain.handle('petnet:copy-room-invite', (_event, roomId) => {
  try {
    const url = roomInviteUrl(roomId);
    clipboard.writeText(url);
    return { ok: true, url };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:disconnect', () => {
  try {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    networkManager.disconnectPetnetServer();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:create-room', async (_event, options) => {
  try {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const session = await loginToPetnet();
    const room = await preparePetnetRoom(session, createPetnetRoom({
      password: options?.password,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    }));
    await connectToPetnetServer(room.websocketUrl, {
      refreshUrl: managedPetnetRefreshUrl({
        roomId: room.roomId,
        password: options?.password
      })
    });
    rememberPetnetRoom(room.roomId, room.hasPassword, options?.password);
    return {
      ok: true,
      value: {
        serverUrl: room.serverUrl,
        roomServerUrl: room.roomServerUrl,
        roomId: room.roomId,
        ownerToken: room.ownerToken,
        hasPassword: room.hasPassword,
        websocketUrl: room.websocketUrl
      }
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:join-room', async (_event, options) => {
  try {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const session = await loginToPetnet();
    const room = await preparePetnetRoom(session, joinPetnetRoom({
      roomId: options?.roomId,
      password: options?.password,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    }));
    await connectToPetnetServer(room.websocketUrl, {
      refreshUrl: managedPetnetRefreshUrl({
        roomId: room.roomId,
        password: options?.password
      })
    });
    rememberPetnetRoom(room.roomId, room.hasPassword, options?.password);
    return {
      ok: true,
      value: {
        serverUrl: room.serverUrl,
        roomServerUrl: room.roomServerUrl,
        roomId: room.roomId,
        hasPassword: room.hasPassword,
        websocketUrl: room.websocketUrl
      }
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('petnet:remove-room-password', async (_event, options) => {
  try {
    const session = await loginToPetnet();
    const value = await removePetnetRoomPassword({
      roomId: options?.roomId,
      ownerToken: options?.ownerToken,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    });
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  loadDisplayPreference();
  lanDiscoveryEnabled = loadLanDiscoveryEnabled();
  ({ avoidSystemBars } = loadAppSettings());
  petnetControlServerUrl = loadPetnetControlServerUrl();
  petProfile = loadPetProfile();
  createNetworkManager();
  setupClientControl();
  createOverlay();
  if (!desktopMock) maybeOfferDesktopUpdate();
  if (pendingRoomInvite) showManagementWindow('/petnet');
  if (!smokeTest && !desktopMock) {
    try {
      await networkManager.startServer();
    } catch (error) {
      console.error(`NETWORK_START_FAILED ${error.message}`);
    }
    if (lanDiscoveryEnabled && networkManager.serverPort) {
      try {
        await networkManager.startDiscovery();
      } catch (error) {
        console.error(`DISCOVERY_START_FAILED ${error.message}`);
      }
    }
  } else if (desktopMock) {
    try {
      networkManager.connectRemoteServer(desktopMockConnectUrl, {
        networkMode: 'lan',
        refreshUrl: () => desktopMockConnectUrl
      });
      console.log(
        `DESKTOP_MOCK_CONNECTING ${desktopMockId} ${desktopMockConnectUrl} ` +
        `${networkManager.identity.petId}`
      );
    } catch (error) {
      console.error(`DESKTOP_MOCK_CONNECT_FAILED ${error.message}`);
    }
  }
  const handleDisplayChange = () => {
    sendDesktopBounds();
    publishClientState();
  };
  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  screen.on('display-metrics-changed', handleDisplayChange);
});

if (hasSingleInstanceLock) app.on('window-all-closed', () => {
  // The HUD overlay is the primary client surface; closing it ends the app.
  app.quit();
});

if (hasSingleInstanceLock) app.on('before-quit', () => {
  isQuitting = true;
  if (desktopUpdateInitialTimer) clearTimeout(desktopUpdateInitialTimer);
  if (desktopUpdateIntervalTimer) clearInterval(desktopUpdateIntervalTimer);
  desktopUpdateInitialTimer = null;
  desktopUpdateIntervalTimer = null;
  networkManager?.shutdown().catch(() => {});
});

if (hasSingleInstanceLock) app.on('activate', () => {
  if (overlay && !desktopMock) {
    overlay.showInactive();
    publishClientState();
  }
});
