'use strict';

const clientTools = require('./client-tools');

function bindOverlayClient({
  clientControl, ipcMain, getOverlay
}) {
  let rendererToolState = {
    activeId: clientTools.DEFAULT_CLIENT_TOOL_ID,
    locked: false
  };
  let clientProviderSequence = 0;
  const pendingClientProviderRequests = new Map();
  function isTrustedClientSender(sender) {
    const overlay = getOverlay();
    return Boolean(overlay && !overlay.isDestroyed() && sender === overlay.webContents);
  }

  function updateRendererToolState(state, { publish = true } = {}) {
    if (!state || typeof state !== 'object' ||
        !clientTools.isClientToolId(state.activeId) ||
        typeof state.locked !== 'boolean') return false;
    if (rendererToolState.activeId === state.activeId &&
        rendererToolState.locked === state.locked) return false;
    rendererToolState = { activeId: state.activeId, locked: state.locked };
    if (publish) clientControl.publish();
    return true;
  }

  function rejectPendingClientProviderRequests(message) {
    for (const pending of pendingClientProviderRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
    }
    pendingClientProviderRequests.clear();
  }

  function requestOverlayClientProvider(method, payload) {
    const overlay = getOverlay();
    if (!overlay || overlay.isDestroyed() || overlay.webContents.isDestroyed()) {
      return Promise.reject(new Error('桌面交互尚未就绪'));
    }
    return new Promise((resolve, reject) => {
      const id = `client-provider-${++clientProviderSequence}`;
      const timer = setTimeout(() => {
        pendingClientProviderRequests.delete(id);
        reject(new Error('桌面交互响应超时'));
      }, 4000);
      pendingClientProviderRequests.set(id, { resolve, reject, timer });
      overlay.webContents.send('client:provider-command', { id, method, payload });
    });
  }

  clientControl.register('tools.activate', (payload) => {
    if (!clientTools.isClientToolId(payload.toolId)) {
      throw new Error('未知的桌面工具');
    }
    return requestOverlayClientProvider('tools.activate', { toolId: payload.toolId });
  });
  clientControl.register('tools.cycle', (payload) => {
    const direction = Number(payload.direction) < 0 ? -1 : 1;
    return requestOverlayClientProvider('tools.cycle', { direction });
  });
  const unsubscribe = clientControl.subscribe((snapshot) => {
    const overlay = getOverlay();
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('client:snapshot', snapshot);
    }
  });
  const offEvent = clientControl.onEvent((event) => {
    const overlay = getOverlay();
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('client:event', event);
    }
  });

  ipcMain.handle('client:invoke', (event, method, payload) => {
    if (!isTrustedClientSender(event.sender)) {
      return { ok: false, error: '客户端请求来源无效' };
    }
    return clientControl.invoke(method, payload);
  });
  ipcMain.handle('client:snapshot', (event) => {
    if (!isTrustedClientSender(event.sender)) return null;
    return clientControl.snapshot();
  });
  function onToolState(event, state) {
    if (!isTrustedClientSender(event.sender)) return;
    updateRendererToolState(state);
  }
  function onProviderResult(event, message) {
    if (!isTrustedClientSender(event.sender)) return;
    const id = typeof message?.id === 'string' ? message.id : '';
    const pending = pendingClientProviderRequests.get(id);
    if (!pending) return;
    pendingClientProviderRequests.delete(id);
    clearTimeout(pending.timer);
    if (message.ok) {
      updateRendererToolState(message.value, { publish: false });
      pending.resolve(message.value);
    } else {
      pending.reject(new Error(
        typeof message.error === 'string' && message.error
          ? message.error
          : '桌面交互失败'
      ));
    }
  }
  ipcMain.on('client:tool-state', onToolState);
  ipcMain.on('client:provider-result', onProviderResult);

  return {
    dispose() {
      unsubscribe();
      offEvent();
      ipcMain.removeListener('client:tool-state', onToolState);
      ipcMain.removeListener('client:provider-result', onProviderResult);
      ipcMain.removeHandler('client:invoke');
      ipcMain.removeHandler('client:snapshot');
      rejectPendingClientProviderRequests('客户端已关闭');
    },
    get toolState() { return rendererToolState; },
    rejectPendingClientProviderRequests
  };
}

module.exports = { bindOverlayClient };
