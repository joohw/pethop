const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petNetworkPanel', {
  getStatus: () => ipcRenderer.invoke('network:get-status'),
  startServer: (port) => ipcRenderer.invoke('network:start-server', port),
  connect: (url) => ipcRenderer.invoke('network:connect', url),
  disconnect: (url) => ipcRenderer.invoke('network:disconnect', url),
  removeHistory: (url) => ipcRenderer.invoke('network:remove-history', url),
  copy: (text) => ipcRenderer.invoke('network:copy', text),
  onStatus: (callback) => ipcRenderer.on('network:status', (_event, status) => callback(status))
});
