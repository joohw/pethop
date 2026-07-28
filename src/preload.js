const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopPet', {
  setInteractive: (value) => ipcRenderer.send('pointer-mode', Boolean(value)),
  showMenu: () => ipcRenderer.send('show-pet-menu'),
  showRemoteMenu: (petId) => ipcRenderer.send('show-remote-pet-menu', petId),
  publishSnapshot: (snapshot) => ipcRenderer.send('network:pet-snapshot', snapshot),
  sendInteraction: (targetPetId, action) => {
    ipcRenderer.send('network:send-interaction', targetPetId, action);
  },
  onDesktopBounds: (callback) => ipcRenderer.on('desktop-bounds', (_event, value) => callback(value)),
  onWindowRects: (callback) => ipcRenderer.on('window-rects', (_event, value) => callback(value)),
  onCommand: (callback) => ipcRenderer.on('pet-command', (_event, value) => callback(value)),
  onRemotePet: (callback) => ipcRenderer.on('network:remote-pet', (_event, value) => callback(value)),
  onRemotePetRemoved: (callback) => {
    ipcRenderer.on('network:remote-pet-removed', (_event, value) => callback(value));
  },
  onPetInteraction: (callback) => {
    ipcRenderer.on('network:pet-interaction', (_event, value) => callback(value));
  },
  onRemoteInteractionCommand: (callback) => {
    ipcRenderer.on('remote-interaction-command', (_event, value) => callback(value));
  }
});
