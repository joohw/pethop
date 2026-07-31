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
  setNetworkEnabled: (enabled) => ipcRenderer.invoke('network:set-enabled', enabled),
  setDisplayName: (value) => ipcRenderer.invoke('network:set-display-name', value),
  connectUrl: (value) => ipcRenderer.invoke('network:connect-url', value),
  connectPeer: (userId) => ipcRenderer.invoke('network:connect-peer', userId),
  disconnectPeer: (userId) => ipcRenderer.invoke('network:disconnect-peer', userId),
  onNetworkStatus: (callback) => subscribe('network:status', callback),
  onNavigate: (callback) => subscribe('management:navigate', callback),
  listPets: () => ipcRenderer.invoke('pets:list'),
  importPet: () => ipcRenderer.invoke('pets:import'),
  activatePet: (kind, id) => ipcRenderer.invoke('pets:activate', { kind, id }),
  removePet: (id) => ipcRenderer.invoke('pets:remove', id),
  onPetsChanged: (callback) => subscribe('pets:changed', callback)
});
