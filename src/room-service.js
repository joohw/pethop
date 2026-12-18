'use strict';

const path = require('node:path');
const {
  createPetnetRoom,
  getPetnetRoom,
  issuePetnetRoomTicket,
  joinPetnetRoom,
  loginPetnet,
  lookupPetnetAsset,
  removePetnetRoomPassword,
  roomConnectionFromWebSocketUrl,
  uploadPetnetAsset
} = require('./petnet-client');
const {
  loadRecentPetnetRoom,
  recentPetnetRoomSummary,
  saveRecentPetnetRoom
} = require('./recent-petnet-room');
const { validCdnAsset } = require('./pet-asset-reference');
const { roomInviteUrl } = require('./deep-link');

function createRoomService({
  networkManager, remoteAssetCache, petnetControlServerUrl, userData, clipboard
}) {
  const petnetAssetReferences = new Map();
  const petnetAssetUploads = new Map();
  function recentPetnetRoomPath() {
    return path.join(userData, 'recent-petnet-room.json');
  }

  function rememberPetnetRoom(roomId, hasPassword, password) {
    const previousRoom = loadRecentPetnetRoom(recentPetnetRoomPath());
    const savedPassword = hasPassword && password === undefined && previousRoom?.roomId === roomId
      ? previousRoom.password
      : hasPassword ? password : null;
    const recentRoom = {
      roomId,
      hasPassword: hasPassword === true,
      password: savedPassword,
      connectedAt: new Date().toISOString()
    };
    try {
      return recentPetnetRoomSummary(saveRecentPetnetRoom(recentPetnetRoomPath(), recentRoom));
    } catch (error) {
      console.error(`RECENT_PETNET_ROOM_SAVE_FAILED ${error.message}`);
      return recentPetnetRoomSummary(recentRoom);
    }
  }

  async function connectPetnetRoomUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new Error('宠联网房间地址无效');
    }
    const connection = roomConnectionFromWebSocketUrl(value);
    const session = await loginToPetnet();
    await preparePetnetRoom(session, getPetnetRoom({
      serverUrl: connection.roomServerUrl,
      roomId: connection.roomId,
      accessToken: session.accessToken
    }));
    const url = await connectToPetnetServer(connection.websocketUrl, {
      refreshUrl: directPetnetRefreshUrl(connection)
    });
    return {
      url,
      value: rememberPetnetRoom(connection.roomId, connection.hasTicket)
    };
  }

  function getRecentPetnetRoom() {
    return recentPetnetRoomSummary(loadRecentPetnetRoom(recentPetnetRoomPath()));
  }

  async function rejoinRecentPetnetRoom() {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const recentRoom = loadRecentPetnetRoom(recentPetnetRoomPath());
    if (!recentRoom) throw new Error('没有可再次加入的房间');
    if (recentRoom.hasPassword && !recentRoom.password) {
      throw new Error('旧的最近房间记录没有保存密码，请手动加入一次');
    }
    const session = await loginToPetnet();
    const room = await preparePetnetRoom(session, joinPetnetRoom({
      roomId: recentRoom.roomId,
      password: recentRoom.password || undefined,
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken
    }));
    await connectToPetnetServer(room.websocketUrl, {
      refreshUrl: managedPetnetRefreshUrl({
        roomId: room.roomId,
        password: recentRoom.password || undefined
      })
    });
    rememberPetnetRoom(room.roomId, room.hasPassword, recentRoom.password);
    return {
      serverUrl: room.serverUrl,
      roomServerUrl: room.roomServerUrl,
      roomId: room.roomId,
      hasPassword: room.hasPassword,
      websocketUrl: room.websocketUrl
    };
  }

  function copyRoomInvite(roomId) {
    const url = roomInviteUrl(roomId);
    clipboard.writeText(url);
    return { url };
  }

  async function loginToPetnet() {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const session = await loginPetnet({
      serverUrl: petnetControlServerUrl,
      userId: networkManager.identity.userId,
      displayName: networkManager.identity.displayName
    });
    if (session.assetPublicBaseUrl) {
      remoteAssetCache.setPublicBaseUrl(session.assetPublicBaseUrl);
    }
    return session;
  }

  function petnetAssetCacheKey(asset) {
    return `${petnetControlServerUrl}\n${asset.hash}`;
  }

  async function cachePetnetAsset(session, asset) {
    const key = petnetAssetCacheKey(asset);
    const cached = petnetAssetReferences.get(key);
    if (cached) return cached;
    const pending = petnetAssetUploads.get(key);
    if (pending) return pending;
    const operation = lookupPetnetAsset({
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken,
      asset
    }).then((stored) => stored || uploadPetnetAsset({
      serverUrl: petnetControlServerUrl,
      accessToken: session.accessToken,
      asset
    })).then((uploaded) => {
      petnetAssetReferences.set(key, uploaded);
      return uploaded;
    }).finally(() => {
      petnetAssetUploads.delete(key);
    });
    petnetAssetUploads.set(key, operation);
    return operation;
  }

  function publishPreparedPetnetAsset(sourceAsset, prepared) {
    if (!networkManager || networkManager.asset?.hash !== sourceAsset.hash) return false;
    remoteAssetCache.setPublicBaseUrl(prepared.publicBaseUrl);
    if (!networkManager.setPetnetAsset(prepared.asset)) {
      throw new Error('Invalid petnet asset reference');
    }
    return true;
  }

  async function prepareSelectedPetnetAsset(asset, session = null) {
    const activeSession = session || await loginToPetnet();
    const prepared = await cachePetnetAsset(activeSession, asset);
    publishPreparedPetnetAsset(asset, prepared);
    return activeSession;
  }

  async function preparePetnetAsset(session = null) {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    const activeSession = session || await loginToPetnet();
    const currentAsset = networkManager.asset;
    const uploaded = await cachePetnetAsset(activeSession, currentAsset);
    remoteAssetCache.setPublicBaseUrl(uploaded.publicBaseUrl);
    if (!networkManager.setPetnetAsset(uploaded.asset)) {
      throw new Error('宠物素材引用无效');
    }
    return activeSession;
  }

  async function prefetchPetnetAssets(assets) {
    const uniqueAssets = new Map();
    for (const asset of Array.isArray(assets) ? assets : []) {
      if (validCdnAsset(asset)) uniqueAssets.set(asset.hash, asset);
    }
    await Promise.all([...uniqueAssets.values()].map((asset) => remoteAssetCache.resolve(asset)));
  }

  async function preparePetnetRoom(session, roomOperation) {
    const currentAssetOperation = preparePetnetAsset(session).then(
      (value) => ({ value }),
      (error) => ({ error })
    );
    const room = await roomOperation;
    if (!remoteAssetCache.publicBaseUrl) {
      const outcome = await currentAssetOperation;
      if (outcome.error) throw outcome.error;
    }
    const [outcome] = await Promise.all([
      currentAssetOperation,
      prefetchPetnetAssets(room.assets)
    ]);
    if (outcome.error) throw outcome.error;
    return room;
  }

  async function connectToPetnetServer(value, { refreshUrl = null } = {}) {
    if (!networkManager) throw new Error('网络服务尚未初始化');
    return networkManager.connectPetnetServerAndWait(value, { refreshUrl });
  }

  function directPetnetRefreshUrl(connection) {
    if (!connection.hasTicket) return async () => connection.websocketUrl;
    return async () => (await issuePetnetRoomTicket(connection)).websocketUrl;
  }

  function managedPetnetRefreshUrl({ roomId, password }) {
    return async () => {
      const session = await loginToPetnet();
      const room = await joinPetnetRoom({
        roomId,
        password,
        serverUrl: petnetControlServerUrl,
        accessToken: session.accessToken
      });
      return room.websocketUrl;
    };
  }

  function setAsset(asset) {
    networkManager?.setAsset(asset);
    if (networkManager?.remoteSession?.networkMode === 'petnet' &&
        !networkManager.remoteSession.stopped) {
      const cached = petnetAssetReferences.get(petnetAssetCacheKey(asset));
      if (cached) {
        publishPreparedPetnetAsset(asset, cached);
      } else {
        prepareSelectedPetnetAsset(asset).catch((error) => {
          console.error(`PETNET_ASSET_UPLOAD_FAILED ${error.message}`);
        });
      }
    }
  }

  function register(clientControl) {
    clientControl.register('network.connectPetnetUrl', (payload) =>
      connectPetnetRoomUrl(payload.value));
    clientControl.register('network.disconnectPetnet', () => {
      if (!networkManager) throw new Error('网络服务尚未初始化');
      networkManager.disconnectPetnetServer();
      return {};
    });
    clientControl.register('network.getRecentRoom', () => getRecentPetnetRoom());
    clientControl.register('network.rejoinRecentRoom', () => rejoinRecentPetnetRoom());
    clientControl.register('network.createRoom', async (payload) => {
      if (!networkManager) throw new Error('网络服务尚未初始化');
      const session = await loginToPetnet();
      const room = await preparePetnetRoom(session, createPetnetRoom({
        password: payload.password,
        serverUrl: petnetControlServerUrl,
        accessToken: session.accessToken
      }));
      await connectToPetnetServer(room.websocketUrl, {
        refreshUrl: managedPetnetRefreshUrl({
          roomId: room.roomId,
          password: payload.password
        })
      });
      rememberPetnetRoom(room.roomId, room.hasPassword, payload.password);
      return {
        serverUrl: room.serverUrl,
        roomServerUrl: room.roomServerUrl,
        roomId: room.roomId,
        ownerToken: room.ownerToken,
        hasPassword: room.hasPassword,
        websocketUrl: room.websocketUrl
      };
    });
    clientControl.register('network.joinRoom', async (payload) => {
      if (!networkManager) throw new Error('网络服务尚未初始化');
      const session = await loginToPetnet();
      const room = await preparePetnetRoom(session, joinPetnetRoom({
        roomId: payload.roomId,
        password: payload.password,
        serverUrl: petnetControlServerUrl,
        accessToken: session.accessToken
      }));
      await connectToPetnetServer(room.websocketUrl, {
        refreshUrl: managedPetnetRefreshUrl({
          roomId: room.roomId,
          password: payload.password
        })
      });
      rememberPetnetRoom(room.roomId, room.hasPassword, payload.password);
      return {
        serverUrl: room.serverUrl,
        roomServerUrl: room.roomServerUrl,
        roomId: room.roomId,
        hasPassword: room.hasPassword,
        websocketUrl: room.websocketUrl
      };
    });
    clientControl.register('network.removeRoomPassword', async (payload) => {
      const session = await loginToPetnet();
      return removePetnetRoomPassword({
        roomId: payload.roomId,
        ownerToken: payload.ownerToken,
        serverUrl: petnetControlServerUrl,
        accessToken: session.accessToken
      });
    });
    clientControl.register('network.copyRoomInvite', (payload) =>
      copyRoomInvite(payload.roomId));
  }

  return {
    register, setAsset
  };
}

module.exports = { createRoomService };
