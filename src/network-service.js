'use strict';

function createNetworkService({
  networkManager, rooms, lanDiscoveryEnabled, saveNetworkSettings, saveNetworkIdentity,
  publishClientState, publishEvent
}) {
  let closed = false;
  networkManager.on('status', sendNetworkStatus);

  let lanDiscoveryToggleOperation = Promise.resolve();
  function networkStatus(status = networkManager?.status()) {
    return status ? { ...status, lanDiscoveryEnabled } : null;
  }

  function normalizeDisplayName(value) {
    if (typeof value !== 'string') throw new Error('显示名称必须是文本');
    const displayName = value.trim();
    if (!displayName) throw new Error('显示名称不能为空');
    if (displayName.length > 40) throw new Error('显示名称不能超过 40 个字符');
    return displayName;
  }

  function sendNetworkStatus(status = networkManager?.status()) {
    const value = networkStatus(status);
    if (!value) return;
    publishEvent('network.status', value);
    publishClientState();
  }

  function clientNetworkSnapshot() {
    if (!networkManager) {
      return { connected: false, petnetConnected: false, remotePetCount: 0 };
    }
    let status = null;
    try {
      status = networkManager.status();
    } catch (error) {
      console.error(`CLIENT_NETWORK_STATUS_FAILED ${error.message}`);
    }
    return {
      connected: networkManager.hasActiveRoomConnection() === true,
      petnetConnected: Boolean(status?.outbound?.some((connection) =>
        connection.networkMode === 'petnet' &&
        (connection.state === 'OPEN' || connection.state === 'CONNECTING')
      )),
      remotePetCount: Math.max(0, Number(status?.remotePetCount) || 0)
    };
  }

  function connectLanPeer(userId) {
    if (typeof userId !== 'string' || userId.length > 100) {
      throw new Error('设备标识无效');
    }
    return { url: networkManager.connectDiscoveredPeer(userId) };
  }

  function disconnectLanPeer(userId) {
    if (typeof userId !== 'string' || userId.length > 100) {
      throw new Error('设备标识无效');
    }
    if (!networkManager.disconnectDiscoveredPeer(userId)) {
      throw new Error('该设备当前未连接');
    }
    return {};
  }

  function connectLanUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('局域网服务器地址无效');
    }
    return { url: networkManager.connectRemoteServer(value) };
  }

  function disconnectLanUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('局域网服务器地址无效');
    }
    if (!networkManager.disconnect(value)) {
      throw new Error('该局域网服务器当前未连接');
    }
    return {};
  }

  async function setLanDiscoveryEnabled(enabled) {
    if (typeof enabled !== 'boolean') {
      throw new Error('局域网发现开关状态无效');
    }
    const operation = lanDiscoveryToggleOperation.catch(() => {}).then(async () => {
      if (!networkManager) throw new Error('网络服务尚未初始化');
      if (enabled) {
        await networkManager.startDiscovery();
      } else {
        await networkManager.stopDiscovery({ clearPeers: true });
      }
      lanDiscoveryEnabled = enabled;
      saveNetworkSettings(lanDiscoveryEnabled);
      sendNetworkStatus();
      return { status: networkStatus() };
    });
    lanDiscoveryToggleOperation = operation.catch(() => {});
    try {
      return await operation;
    } catch (error) {
      sendNetworkStatus();
      throw error;
    }
  }

  function setDisplayName(value) {
    if (!networkManager) throw new Error('网络服务尚未启动');
    const displayName = normalizeDisplayName(value);
    networkManager.setDisplayName(displayName);
    saveNetworkIdentity(networkManager.identity);
    sendNetworkStatus();
    return { displayName };
  }

  async function start({ smokeTest, desktopMock, desktopMockId, desktopMockConnectUrl } = {}) {
    if (!smokeTest && !desktopMock) {
      try {
        await networkManager.startServer();
      } catch (error) {
        console.error(`NETWORK_START_FAILED ${error.message}`);
      }
      if (!closed && lanDiscoveryEnabled && networkManager.serverPort) {
        try {
          await networkManager.startDiscovery();
        } catch (error) {
          console.error(`DISCOVERY_START_FAILED ${error.message}`);
        }
      }
    } else if (desktopMock) {
      try {
        networkManager.connectRemoteServer(desktopMockConnectUrl, {
          networkMode: 'lan',
          refreshUrl: () => desktopMockConnectUrl
        });
        console.log(
          `DESKTOP_MOCK_CONNECTING ${desktopMockId} ${desktopMockConnectUrl} ` +
          `${networkManager.identity.petId}`
        );
      } catch (error) {
        console.error(`DESKTOP_MOCK_CONNECT_FAILED ${error.message}`);
      }
    }
  }

  async function dispose() {
    if (closed) return;
    closed = true;
    networkManager.off('status', sendNetworkStatus);
    await lanDiscoveryToggleOperation;
    await networkManager.shutdown();
  }

  function register(clientControl) {
    rooms.register(clientControl);
    clientControl.register('network.leave', () => {
      if (!networkManager?.hasActiveRoomConnection()) {
        throw new Error('当前不在房间中');
      }
      networkManager.disconnectActiveRoom();
      return { disconnected: true };
    });
    clientControl.register('network.getStatus', () => networkStatus());
    clientControl.register('network.setLanDiscoveryEnabled', (payload) =>
      setLanDiscoveryEnabled(payload.enabled));
    clientControl.register('network.setDisplayName', (payload) =>
      setDisplayName(payload.value));
    clientControl.register('network.connectLanPeer', (payload) =>
      connectLanPeer(payload.userId));
    clientControl.register('network.disconnectLanPeer', (payload) =>
      disconnectLanPeer(payload.userId));
    clientControl.register('network.connectLanUrl', (payload) =>
      connectLanUrl(payload.value));
    clientControl.register('network.disconnectLanUrl', (payload) =>
      disconnectLanUrl(payload.value));
  }

  return {
    register, start, dispose, clientNetworkSnapshot,
    setAsset: rooms.setAsset,
    get identity() { return networkManager.identity; },
    hasActiveRoomConnection: () => networkManager.hasActiveRoomConnection(),
    disconnectActiveRoom: () => networkManager.disconnectActiveRoom(),
    updateLocalPet: snapshot => networkManager.updateLocalPet(snapshot),
    sendInteraction: (petId, action, payload) => networkManager.sendInteraction(petId, action, payload)
  };
}

module.exports = { createNetworkService };
