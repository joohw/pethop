const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petNetworkPanel', {
  getStatus: () => ipcRenderer.invoke('network:get-status'),
  connectPeer: (userId) => ipcRenderer.invoke('network:connect-peer', userId),
  onStatus: (callback) => ipcRenderer.on('network:status', (_event, status) => callback(status))
});
