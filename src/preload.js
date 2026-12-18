const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Expose only payloads and an idempotent unsubscribe function across contextBridge.
function listen(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('Expected an IPC listener');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

let removeProvider = null;

function dispatchProviderCommand(handler, request) {
  const id = typeof request?.id === 'string' ? request.id : '';
  if (!id) return;
  Promise.resolve()
    .then(() => handler(request.method, request.payload))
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
}

contextBridge.exposeInMainWorld('pethopClient', {
  invoke: (method, payload) => ipcRenderer.invoke('client:invoke', method, payload),
  snapshot: () => ipcRenderer.invoke('client:snapshot'),
  subscribe: callback => listen('client:snapshot', callback),
  on: (topic, callback) => listen('client:event', message => {
    if (message?.topic === topic) callback(message.payload);
  }),
  pathForFile: (file) => webUtils.getPathForFile(file)
});

contextBridge.exposeInMainWorld('desktopPet', {
  isDesktopMock: process.argv.includes('--pethop-desktop-mock'),
  registerClientProvider: (handler) => {
    if (typeof handler !== 'function') throw new TypeError('Expected a client provider');
    removeProvider?.();
    const off = listen('client:provider-command', request => dispatchProviderCommand(handler, request));
    removeProvider = off;
    return () => {
      off();
      if (removeProvider === off) removeProvider = null;
    };
  },
  reportClientToolState: (state) => ipcRenderer.send('client:tool-state', state),
  setInteractive: (value) => ipcRenderer.send('pointer-mode', Boolean(value)),
  showMenu: () => ipcRenderer.send('show-pet-menu'),
  replacePetFromFile: (file) =>
    ipcRenderer.invoke('pets:replace-from-path', webUtils.getPathForFile(file)),
  showRemoteMenu: (target) => ipcRenderer.send('show-remote-pet-menu', target),
  publishSnapshot: (snapshot) => ipcRenderer.send('network:pet-snapshot', snapshot),
  sendInteraction: (targetPetId, action, payload) => {
    ipcRenderer.send('network:send-interaction', targetPetId, action, payload);
  },
  onDesktopBounds: callback => listen('desktop-bounds', callback),
  onPetProfile: callback => listen('pet-profile', callback),
  onCommand: callback => listen('pet-command', callback),
  onRemotePet: callback => listen('network:remote-pet', callback),
  onRemotePetAssetFailed: callback => listen('network:remote-pet-asset-failed', callback),
  onRemotePetAssetProgress: callback => listen('network:remote-pet-asset-progress', callback),
  onRemotePetRemoved: callback => listen('network:remote-pet-removed', callback),
  onPetInteraction: callback => listen('network:pet-interaction', callback),
  onRemoteInteractionCommand: callback => listen('remote-interaction-command', callback)
});
