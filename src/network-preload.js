const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petNetworkPanel', {
  getStatus: () => ipcRenderer.invoke('network:get-status'),
  setDisplayName: (value) => ipcRenderer.invoke('network:set-display-name', value),
  connectPeer: (userId) => ipcRenderer.invoke('network:connect-peer', userId),
  disconnectPeer: (userId) => ipcRenderer.invoke('network:disconnect-peer', userId),
  onStatus: (callback) => ipcRenderer.on('network:status', (_event, status) => callback(status)),
  onFocusDisplayName: (callback) => {
    ipcRenderer.on('network:focus-display-name', () => callback());
  }
});
