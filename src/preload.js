const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopPet', {
  setInteractive: (value) => ipcRenderer.send('pointer-mode', Boolean(value)),
  showMenu: () => ipcRenderer.send('show-pet-menu'),
  onDesktopBounds: (callback) => ipcRenderer.on('desktop-bounds', (_event, value) => callback(value)),
  onWindowRects: (callback) => ipcRenderer.on('window-rects', (_event, value) => callback(value)),
  onCommand: (callback) => ipcRenderer.on('pet-command', (_event, value) => callback(value))
});
