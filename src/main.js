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
const {
  alignDesktopBoundsToViewport,
  systemBarMovementBounds
} = require('./screen-space');
const { PetNetworkClient } = require('./network-client');
const { PetRelayServer } = require('./network-relay');
const { RemoteAssetCache } = require('./remote-asset-cache');
const {
  ROOM_DEEP_LINK_SCHEME,
  findRoomDeepLink,
  parseRoomDeepLink
} = require('./deep-link');
const { normalizePetnetServerUrl } = require('./petnet-client');
const { createPetService } = require('./pet-service');
const { createRoomService } = require('./room-service');
const { createUpdateService } = require('./update-service');
const { createNetworkService } = require('./network-service');
const { createDesktopPreferences } = require('./desktop-preferences');
const { bindOverlayClient } = require('./overlay-client-bridge');
const { bindRemotePets } = require('./remote-pet-bridge');
const { ClientControlCenter } = require('./client-control');
const clientTools = require('./client-tools');

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const PRODUCTION_PETNET_CONTROL_SERVER_URL = 'https://api.pet-hop.online';

// Transparent, click-through canvases can disappear on some Windows GPU/driver
// combinations. Software compositing is a little less efficient but is much
// more reliable for a small desktop pet.
if (isWindows) app.disableHardwareAcceleration();

// Keep the macOS app out of the Dock while it runs as a menu-bar desktop pet.
if (isMac) app.setActivationPolicy('accessory');

let overlay;
let network;
let preferences;
let pets;
let updates;
let clientBridge;
const desktopSubscriptions = [];

function listen(emitter, name, handler) {
  emitter.on(name, handler);
  desktopSubscriptions.push(() => emitter.removeListener(name, handler));
}

let remotePets;
let clientControl = null;
let pendingHudPanel = null;
let avoidSystemBars = true;
let selectedDisplayId = null;
let isQuitting = false;
let pendingRoomInvite = null;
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
  if (overlay && !overlay.isDestroyed()) {
    overlay.showInactive();
    sendDesktopBounds();
    publishClientState();
    flushPendingHudPanel();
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
  if (!pendingRoomInvite || !overlay || overlay.isDestroyed() ||
      overlay.webContents.isLoadingMainFrame()) return;
  clientControl?.publishEvent('network.room-invite', { available: true });
}

function queueRoomInvite(invite) {
  if (!invite) return false;
  pendingRoomInvite = invite;
  if (app.isReady()) {
    openHudPanel('network');
    notifyRoomInviteAvailable();
  }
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

function selectDisplay(displayId) {
  const display = screen.getAllDisplays().find((candidate) =>
    String(candidate.id) === String(displayId)
  );
  if (!display) return;
  selectedDisplayId = display.id;
  remotePets.resetDisplays();
  preferences.saveDisplayPreference(selectedDisplayId);
  sendDesktopBounds();
  publishClientState();
}

function loadPetnetControlServerUrl() {
  if (app.isPackaged) return PRODUCTION_PETNET_CONTROL_SERVER_URL;
  const environmentUrl = String(
    process.env.PETHOP_PETNET_CONTROL_SERVER_URL || ''
  ).trim();
  if (environmentUrl) return normalizePetnetServerUrl(environmentUrl);
  return PRODUCTION_PETNET_CONTROL_SERVER_URL;
}

const HUD_PANELS = Object.freeze(['pet', 'network', 'settings']);

function flushPendingHudPanel() {
  if (!pendingHudPanel || !overlay || overlay.isDestroyed() ||
      overlay.webContents.isLoadingMainFrame()) return;
  const panel = pendingHudPanel;
  pendingHudPanel = null;
  clientControl?.publishEvent('hud.open-panel', { panel });
}

function openHudPanel(panel) {
  if (!HUD_PANELS.includes(panel)) return false;
  pendingHudPanel = panel;
  if (!overlay || overlay.isDestroyed()) return true;
  if (!desktopMock) overlay.showInactive();
  if (overlay.webContents.isLoadingMainFrame()) return true;
  flushPendingHudPanel();
  return true;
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

/** @returns {Omit<import('./client-contract').ClientState, 'revision'>} */
function clientStateSnapshot() {
  const items = pets.clientPetItems();
  const activePet = items.find((pet) => pet.selected) || null;
  const displays = clientDisplayItems();
  const activeDisplay = displays.find((display) => display.selected) || displays[0] || null;
  return {
    version: app.getVersion(),
    identity: {
      petId: network?.identity?.petId || '',
      displayName: network?.identity?.displayName || ''
    },
    tools: {
      items: clientTools.CLIENT_TOOLS.map((tool) => clientTools.publicToolDescriptor(tool)),
      activeId: clientTools.isClientToolId(clientBridge.toolState.activeId)
        ? clientBridge.toolState.activeId
        : clientTools.DEFAULT_CLIENT_TOOL_ID,
      locked: clientBridge.toolState.locked === true
    },
    pets: {
      items,
      activeKey: activePet?.key || ''
    },
    displays: {
      items: displays,
      activeId: activeDisplay?.id ?? null
    },
    network: network.clientNetworkSnapshot(),
    update: updates.desktopUpdateStatus()
  };
}

function publishClientState() {
  if (!clientControl) return null;
  return clientControl.publish();
}

function updateAvoidSystemBars(enabled) {
  if (typeof enabled !== 'boolean') {
    throw new Error('系统栏避让开关状态无效');
  }
  const previousValue = avoidSystemBars;
  try {
    avoidSystemBars = enabled;
    preferences.saveAppSettings(avoidSystemBars);
    sendDesktopBounds();
    return { avoidSystemBars };
  } catch (error) {
    avoidSystemBars = previousValue;
    throw error;
  }
}

function setupClientControl() {
  if (clientControl) return clientControl;
  clientControl = new ClientControlCenter({ getSnapshot: clientStateSnapshot });

  clientBridge = bindOverlayClient({ clientControl, ipcMain, getOverlay: () => overlay });
  for (const service of [pets, network, updates]) service.register(clientControl);

  clientControl.register('settings.get', () => ({ avoidSystemBars }));
  clientControl.register('settings.setAvoidSystemBars', (payload) =>
    updateAvoidSystemBars(payload.enabled));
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
  clientControl.register('network.consumeRoomInvite', () => {
    const invite = pendingRoomInvite;
    pendingRoomInvite = null;
    return invite;
  });
  clientControl.register('app.quit', () => {
    isQuitting = true;
    setTimeout(() => app.quit(), 0);
    return { quitting: true };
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
    pets.sendPetProfile();
    updates.sendDesktopUpdateStatus();
    flushPendingHudPanel();
  });
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', (event) => event.preventDefault());
  overlay.webContents.on('destroyed', () => {
    clientBridge.rejectPendingClientProviderRequests('桌面交互已关闭');
  });
  overlay.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    app.quit();
  });
}

function exitRoomMenuItem(manager = network) {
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
      label: `切换宠物（当前：${pets.name || '默认宠物'}）`,
      submenu: pets.petSwitchMenuItems()
    },
    { label: '宠物包管理', click: () => openHudPanel('pet') },
    { type: 'separator' },
    { label: '宠联网', click: () => openHudPanel('network') },
    ...(exitRoomItem ? [exitRoomItem] : []),
    { type: 'separator' },
    { label: '设置', click: () => openHudPanel('settings') }
  ];
}

listen(ipcMain, 'pointer-mode', (_event, interactive) => {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!Boolean(interactive), { forward: true });
});

listen(ipcMain, 'show-pet-menu', () => {
  const menu = Menu.buildFromTemplate(petContextMenuItems());
  menu.popup({ window: overlay });
});

listen(ipcMain, 'show-remote-pet-menu', (_event, target) => {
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

listen(ipcMain, 'network:pet-snapshot', (_event, snapshot) => {
  if (desktopMock && !desktopMockPublishingLogged) {
    desktopMockPublishingLogged = true;
    console.log(`DESKTOP_MOCK_PUBLISHING ${desktopMockId} ${snapshot?.petId || 'unknown'}`);
  }
  network?.updateLocalPet(snapshot);
});

listen(ipcMain, 'network:send-interaction', (_event, targetPetId, action, payload) => {
  network?.sendInteraction(targetPetId, action, payload);
});

ipcMain.handle('pets:replace-from-path', (event, filePath) => {
  if (!overlay || overlay.isDestroyed() || event.sender !== overlay.webContents) {
    return { ok: false, error: '宠物替换请求来源无效' };
  }
  return pets.replacePetProfileResult(filePath);
});

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  const userData = app.getPath('userData');
  const getOverlay = () => overlay;
  const publishEvent = (topic, value) => clientControl?.publishEvent(topic, value);
  preferences = createDesktopPreferences({ userData, desktopMock, desktopMockId });
  selectedDisplayId = preferences.loadDisplayPreference();
  const lanDiscoveryEnabled = preferences.loadLanDiscoveryEnabled();
  ({ avoidSystemBars } = preferences.loadAppSettings());
  pets = createPetService({
    userData, dialog, getOverlay, publishClientState, publishEvent,
    onAssetChanged: asset => network.setAsset(asset)
  });
  updates = createUpdateService({
    app, dialog, getOverlay, publishClientState, smokeTest, isQuitting: () => isQuitting
  });
  const remoteAssetCache = new RemoteAssetCache({ directory: path.join(userData, 'petnet-assets') });
  const networkManager = new PetNetworkClient({
    relayServer: new PetRelayServer(),
    identity: preferences.loadNetworkIdentity(),
    asset: pets.profileNetworkAsset()
  });
  const rooms = createRoomService({
    networkManager, remoteAssetCache, userData, clipboard,
    petnetControlServerUrl: loadPetnetControlServerUrl()
  });
  network = createNetworkService({
    networkManager, rooms, lanDiscoveryEnabled, publishClientState, publishEvent,
    saveNetworkSettings: preferences.saveNetworkSettings,
    saveNetworkIdentity: preferences.saveNetworkIdentity
  });
  remotePets = bindRemotePets({
    networkManager, remoteAssetCache, screen, desktopMock, desktopMockId,
    getSelectedDisplayId: () => selectedDisplayId,
    isAvailable: () => Boolean(overlay && !overlay.isDestroyed()),
    send: (channel, payload) => overlay.webContents.send(channel, payload)
  });
  setupClientControl();
  createOverlay();
  if (!desktopMock) updates.maybeOfferDesktopUpdate();
  if (pendingRoomInvite) openHudPanel('network');
  await network.start({ smokeTest, desktopMock, desktopMockId, desktopMockConnectUrl });
  if (isQuitting) return;
  const handleDisplayChange = () => {
    sendDesktopBounds();
    publishClientState();
  };
  listen(screen, 'display-added', handleDisplayChange);
  listen(screen, 'display-removed', handleDisplayChange);
  listen(screen, 'display-metrics-changed', handleDisplayChange);
});

if (hasSingleInstanceLock) app.on('window-all-closed', () => {
  // The HUD overlay is the primary client surface; closing it ends the app.
  app.quit();
});

if (hasSingleInstanceLock) app.on('before-quit', () => {
  isQuitting = true;
  for (const unsubscribe of desktopSubscriptions.splice(0)) unsubscribe();
  ipcMain.removeHandler('pets:replace-from-path');
  updates?.dispose();
  remotePets?.dispose();
  clientBridge?.dispose();
  network?.dispose().catch(() => {});
});

if (hasSingleInstanceLock) app.on('activate', () => {
  if (overlay && !desktopMock) {
    overlay.showInactive();
    publishClientState();
  }
});
