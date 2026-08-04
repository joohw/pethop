const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('pethopAdmin', {
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  getDesktopUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  installDesktopUpdate: () => ipcRenderer.invoke('update:install'),
  onDesktopUpdateStatus: (callback) => subscribe('update:status', callback),
  getNetworkStatus: () => ipcRenderer.invoke('network:get-status'),
  setLanDiscoveryEnabled: (enabled) =>
    ipcRenderer.invoke('network:set-lan-discovery-enabled', enabled),
  setDisplayName: (value) => ipcRenderer.invoke('network:set-display-name', value),
  connectLanPeer: (userId) => ipcRenderer.invoke('network:lan-connect-peer', userId),
  disconnectLanPeer: (userId) => ipcRenderer.invoke('network:lan-disconnect-peer', userId),
  connectPetnetUrl: (value) => ipcRenderer.invoke('petnet:connect-url', value),
  disconnectPetnet: () => ipcRenderer.invoke('petnet:disconnect'),
  getPetnetSettings: () => ipcRenderer.invoke('petnet:get-settings'),
  setPetnetServerUrl: (value) => ipcRenderer.invoke('petnet:set-server-url', value),
  createPetnetRoom: (options) => ipcRenderer.invoke('petnet:create-room', options),
  joinPetnetRoom: (options) => ipcRenderer.invoke('petnet:join-room', options),
  removePetnetRoomPassword: (options) =>
    ipcRenderer.invoke('petnet:remove-room-password', options),
  onNetworkStatus: (callback) => subscribe('network:status', callback),
  onNavigate: (callback) => subscribe('management:navigate', callback),
  listPets: () => ipcRenderer.invoke('pets:list'),
  importPet: () => ipcRenderer.invoke('pets:import'),
  activatePet: (kind, id) => ipcRenderer.invoke('pets:activate', { kind, id }),
  removePet: (id) => ipcRenderer.invoke('pets:remove', id),
  onPetsChanged: (callback) => subscribe('pets:changed', callback)
});
