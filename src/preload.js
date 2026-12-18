const { contextBridge, ipcRenderer, webUtils } = require('electron');

let clientProviderHandler = null;

ipcRenderer.on('client:provider-command', (_event, request) => {
  const id = typeof request?.id === 'string' ? request.id : '';
  if (!id) return;
  Promise.resolve()
    .then(() => {
      if (typeof clientProviderHandler !== 'function') {
        throw new Error('桌面交互尚未就绪');
      }
      return clientProviderHandler(request.method, request.payload);
    })
    .then((value) => {
      ipcRenderer.send('client:provider-result', { id, ok: true, value });
    })
    .catch((error) => {
      ipcRenderer.send('client:provider-result', {
        id,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    });
});

contextBridge.exposeInMainWorld('pethopClient', {
  invoke: (method, payload) => ipcRenderer.invoke('client:invoke', method, payload),
  snapshot: () => ipcRenderer.invoke('client:snapshot'),
  subscribe: (callback) => {
    const listener = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('client:snapshot', listener);
    return () => ipcRenderer.removeListener('client:snapshot', listener);
  },
  on: (topic, callback) => {
    const listener = (_event, message) => {
      if (message?.topic === topic) callback(message.payload);
    };
    ipcRenderer.on('client:event', listener);
    return () => ipcRenderer.removeListener('client:event', listener);
  },
  pathForFile: (file) => webUtils.getPathForFile(file)
});

contextBridge.exposeInMainWorld('desktopPet', {
  isDesktopMock: process.argv.includes('--pethop-desktop-mock'),
  registerClientProvider: (handler) => {
    clientProviderHandler = typeof handler === 'function' ? handler : null;
  },
  reportClientToolState: (state) => ipcRenderer.send('client:tool-state', state),
  setInteractive: (value) => ipcRenderer.send('pointer-mode', Boolean(value)),
  getDesktopUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  showMenu: () => ipcRenderer.send('show-pet-menu'),
  replacePetFromFile: (file) =>
    ipcRenderer.invoke('pets:replace-from-path', webUtils.getPathForFile(file)),
  showRemoteMenu: (target) => ipcRenderer.send('show-remote-pet-menu', target),
  publishSnapshot: (snapshot) => ipcRenderer.send('network:pet-snapshot', snapshot),
  sendInteraction: (targetPetId, action, payload) => {
    ipcRenderer.send('network:send-interaction', targetPetId, action, payload);
  },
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
  onRemoteInteractionCommand: (callback) => {
    ipcRenderer.on('remote-interaction-command', (_event, value) => callback(value));
  }
});
