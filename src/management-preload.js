const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('pethopClient', {
  invoke: (method, payload) => ipcRenderer.invoke('client:invoke', method, payload),
  snapshot: () => ipcRenderer.invoke('client:snapshot'),
  subscribe: (callback) => subscribe('client:snapshot', callback)
});

contextBridge.exposeInMainWorld('pethopAdmin', {
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  getAppSettings: () => ipcRenderer.invoke('app:get-settings'),
  setAvoidSystemBars: (enabled) =>
    ipcRenderer.invoke('app:set-avoid-system-bars', enabled),
  getDesktopUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  installDesktopUpdate: () => ipcRenderer.invoke('update:install', { confirmed: true }),
  onDesktopUpdateStatus: (callback) => subscribe('update:status', callback),
  getNetworkStatus: () => ipcRenderer.invoke('network:get-status'),
  setLanDiscoveryEnabled: (enabled) =>
    ipcRenderer.invoke('network:set-lan-discovery-enabled', enabled),
  setDisplayName: (value) => ipcRenderer.invoke('network:set-display-name', value),
  connectLanPeer: (userId) => ipcRenderer.invoke('network:lan-connect-peer', userId),
  disconnectLanPeer: (userId) => ipcRenderer.invoke('network:lan-disconnect-peer', userId),
  connectLanUrl: (value) => ipcRenderer.invoke('network:lan-connect-url', value),
  disconnectLanUrl: (value) => ipcRenderer.invoke('network:lan-disconnect-url', value),
  connectPetnetUrl: (value) => ipcRenderer.invoke('petnet:connect-url', value),
  getRecentPetnetRoom: () => ipcRenderer.invoke('petnet:get-recent-room'),
  rejoinRecentPetnetRoom: () => ipcRenderer.invoke('petnet:rejoin-recent-room'),
  disconnectPetnet: () => ipcRenderer.invoke('petnet:disconnect'),
  createPetnetRoom: (options) => ipcRenderer.invoke('petnet:create-room', options),
  joinPetnetRoom: (options) => ipcRenderer.invoke('petnet:join-room', options),
  copyRoomInvite: (roomId) => ipcRenderer.invoke('petnet:copy-room-invite', roomId),
  consumeRoomInvite: () => ipcRenderer.invoke('petnet:consume-room-invite'),
  onRoomInvite: (callback) => subscribe('petnet:room-invite-available', callback),
  removePetnetRoomPassword: (options) =>
    ipcRenderer.invoke('petnet:remove-room-password', options),
  onNetworkStatus: (callback) => subscribe('network:status', callback),
  onNavigate: (callback) => subscribe('management:navigate', callback),
  listPets: () => ipcRenderer.invoke('pets:list'),
  importPet: () => ipcRenderer.invoke('pets:import'),
  importPetFile: (file) => ipcRenderer.invoke('pets:import-path', webUtils.getPathForFile(file)),
  activatePet: (kind, id) => ipcRenderer.invoke('pets:activate', { kind, id }),
  removePet: (id) => ipcRenderer.invoke('pets:remove', id),
  onPetsChanged: (callback) => subscribe('pets:changed', callback)
});
