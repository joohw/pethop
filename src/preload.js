const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktopPet', {
  isDesktopMock: process.argv.includes('--pethop-desktop-mock'),
  setInteractive: (value) => ipcRenderer.send('pointer-mode', Boolean(value)),
  setGameInputMode: (value) => ipcRenderer.send('game-input-mode', Boolean(value)),
  getDesktopUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  openDesktopUpdate: () => ipcRenderer.send('update:open-management'),
  showMenu: () => ipcRenderer.send('show-pet-menu'),
  replacePetFromFile: (file) =>
    ipcRenderer.invoke('pets:replace-from-path', webUtils.getPathForFile(file)),
  showRemoteMenu: (target) => ipcRenderer.send('show-remote-pet-menu', target),
  publishSnapshot: (snapshot) => ipcRenderer.send('network:pet-snapshot', snapshot),
  publishPose: (pose) => ipcRenderer.send('network:pet-pose', pose),
  clearPose: () => ipcRenderer.send('network:clear-pet-pose'),
  sendInteraction: (targetPetId, action, payload) => {
    ipcRenderer.send('network:send-interaction', targetPetId, action, payload);
  },
  sendGameEvent: (event) => ipcRenderer.send('network:send-game-event', event),
  getPetId: () => ipcRenderer.invoke('identity:get-pet-id'),
  getDisplayName: () => ipcRenderer.invoke('identity:get-display-name'),
  onDisplayName: (callback) => {
    ipcRenderer.on('identity:display-name', (_event, value) => callback(value));
  },
  onDesktopUpdateStatus: (callback) => {
    ipcRenderer.on('desktop-update:status', (_event, value) => callback(value));
  },
  onDesktopBounds: (callback) => ipcRenderer.on('desktop-bounds', (_event, value) => callback(value)),
  onPetProfile: (callback) => ipcRenderer.on('pet-profile', (_event, value) => callback(value)),
  onCommand: (callback) => ipcRenderer.on('pet-command', (_event, value) => callback(value)),
  onRemotePet: (callback) => ipcRenderer.on('network:remote-pet', (_event, value) => callback(value)),
  onRemotePetPose: (callback) => {
    ipcRenderer.on('network:remote-pet-pose', (_event, value) => callback(value));
  },
  onRemotePetAssetFailed: (callback) => {
    ipcRenderer.on('network:remote-pet-asset-failed', (_event, value) => callback(value));
  },
  onRemotePetAssetProgress: (callback) => {
    ipcRenderer.on('network:remote-pet-asset-progress', (_event, value) => callback(value));
  },
  onRemotePetRemoved: (callback) => {
    ipcRenderer.on('network:remote-pet-removed', (_event, value) => callback(value));
  },
  onPetInteraction: (callback) => {
    ipcRenderer.on('network:pet-interaction', (_event, value) => callback(value));
  },
  onGameEvent: (callback) => {
    ipcRenderer.on('network:game-event', (_event, value) => callback(value));
  },
  onRemoteInteractionCommand: (callback) => {
    ipcRenderer.on('remote-interaction-command', (_event, value) => callback(value));
  },
  onRemoteGameCommand: (callback) => {
    ipcRenderer.on('remote-game-command', (_event, value) => callback(value));
  }
});
