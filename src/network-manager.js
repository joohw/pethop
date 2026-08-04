const { EventEmitter } = require('node:events');
const os = require('node:os');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { WebSocket, WebSocketServer } = require('ws');
const {
  SERVER_SCENE_INTERVAL_MS,
  ServerSceneCoordinator
} = require('./server-scene-coordinator');

const PROTOCOL_VERSION = 4;
const NETWORK_PORT = 17654;
const DISCOVERY_PORT = 17655;
const DISCOVERY_GROUP = '239.255.176.54';
const DISCOVERY_TYPE = 'pethop.discovery';
const DISCOVERY_VERSION = 1;
const DISCOVERY_INTERVAL_MS = 2500;
const DISCOVERY_STALE_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 8000;
const HEARTBEAT_TIMEOUT_MS = 20000;
const PETNET_RECONNECT_BASE_DELAY_MS = 1000;
const PETNET_RECONNECT_MAX_DELAY_MS = 15000;
const RELAY_STATE_FLUSH_INTERVAL_MS = 50;
const SOCKET_HIGH_WATER_MARK_BYTES = 512 * 1024;
const SOCKET_BACKPRESSURE_TIMEOUT_MS = 10 * 1000;
const MAX_NETWORK_ATLAS_BYTES = 2 * 1024 * 1024;
const MAX_ASSET_DATA_URL_LENGTH = Math.ceil(MAX_NETWORK_ATLAS_BYTES / 3) * 4 + 64;
const ALLOWED_INTERACTIONS = new Set(['punch', 'heart']);
const ALLOWED_GAME_EVENTS = new Set([
  'session.start',
  'session.join',
  'session.end',
  'input',
  'state'
]);
const ANIMATION_ROWS = new Map([
  ['idle', 0],
  ['move-right', 1],
  ['move-left', 2],
  ['move-up', 3],
  ['move-down', 4],
  ['hit', 5],
  ['dizzy', 6],
  ['sleep', 7],
  ['interact', 8]
]);
const BASE_POSES = new Set(ANIMATION_ROWS.keys());

function isOpen(socket) {
  return socket && socket.readyState === WebSocket.OPEN;
}

function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('请输入 WebSocket 地址');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw) && !/^wss?:\/\//i.test(raw)) {
    throw new Error('仅支持 ws:// 或 wss:// 地址');
  }
  const withProtocol = /^wss?:\/\//i.test(raw) ? raw : `ws://${raw}`;
  const url = new URL(withProtocol);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('仅支持 ws:// 或 wss:// 地址');
  }
  const authority = withProtocol.slice(withProtocol.indexOf('://') + 3).split(/[/?#]/)[0];
  const hasExplicitPort = authority.startsWith('[')
    ? /^\[[^\]]+\]:\d+$/.test(authority)
    : /:\d+$/.test(authority);
  if (url.protocol === 'ws:' && !hasExplicitPort) {
    url.port = String(NETWORK_PORT);
  }
  return url.toString().replace(/\/$/, '');
}

function isDisplayableLanAddress(address) {
  const parts = String(address).split('.').map(Number);
  if (parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  return !(parts[0] === 198 && (parts[1] === 18 || parts[1] === 19));
}

function localAddresses(port) {
  const addresses = new Set([`ws://127.0.0.1:${port}`]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' &&
          !entry.internal &&
          isDisplayableLanAddress(entry.address)) {
        addresses.add(`ws://${entry.address}:${port}`);
      }
    }
  }
  return [...addresses];
}

function stripAsset(value) {
  const { asset: _asset, ...wireValue } = value;
  return wireValue;
}

function parseWireMessage(raw) {
  try {
    return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
  } catch {
    return null;
  }
}

function normalizeDisplayName(value, fallback = '远程用户') {
  if (typeof value !== 'string') return fallback;
  const displayName = value.trim().slice(0, 40);
  return displayName || fallback;
}

function validAsset(asset) {
  return asset && typeof asset.hash === 'string' &&
    typeof asset.dataUrl === 'string' &&
    /^data:image\/(?:png|jpeg|webp);base64,/i.test(asset.dataUrl) &&
    asset.dataUrl.length <= MAX_ASSET_DATA_URL_LENGTH &&
    (!asset.profile || validProfile(asset.profile));
}

function validProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  let serializedLength;
  try {
    serializedLength = JSON.stringify(profile).length;
  } catch {
    return false;
  }
  if (serializedLength > 12000 ||
      Number(profile.formatVersion) !== 3 ||
      typeof profile.id !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id) ||
      typeof profile.name !== 'string' ||
      profile.sprite?.cellWidth !== 192 ||
      profile.sprite?.cellHeight !== 208 ||
      profile.sprite?.columns !== 8 ||
      !Number.isFinite(Number(profile.sprite?.anchor?.x)) ||
      !Number.isFinite(Number(profile.sprite?.anchor?.y)) ||
      Number(profile.sprite.anchor.x) < 0 ||
      Number(profile.sprite.anchor.x) > 1 ||
      Number(profile.sprite.anchor.y) < 0 ||
      Number(profile.sprite.anchor.y) > 1 ||
      !profile.animations ||
      typeof profile.animations !== 'object' ||
      Array.isArray(profile.animations) ||
      !profile.animations.idle ||
      !profile.animations['move-right']) return false;
  for (const [name, animation] of Object.entries(profile.animations)) {
    if (!ANIMATION_ROWS.has(name) || !animation || typeof animation !== 'object') return false;
    if (animation.source !== undefined) {
      if (!ANIMATION_ROWS.has(animation.source) ||
          !profile.animations[animation.source] ||
          animation.row !== undefined ||
          animation.frames !== undefined ||
          animation.fps !== undefined ||
          animation.playback !== undefined) return false;
      continue;
    }
    if (Number(animation.row) !== ANIMATION_ROWS.get(name) ||
        !Array.isArray(animation.frames) ||
        animation.frames.length < 1 ||
        animation.frames.length > 8 ||
        animation.frames.some((frame) =>
          !Number.isInteger(frame) || frame < 0 || frame > 7
        ) ||
        !Number.isFinite(Number(animation.fps)) ||
        Number(animation.fps) <= 0 ||
        Number(animation.fps) > 30 ||
        !['loop', 'once', 'once-hold'].includes(animation.playback)) return false;
  }
  return profile.defaultAnimation === 'idle';
}

function validPet(pet) {
  return pet && typeof pet === 'object' &&
    typeof pet.petId === 'string' &&
    typeof pet.ownerId === 'string' &&
    typeof pet.state === 'string' &&
    validAssetReference(pet.assetHash) &&
    Number.isFinite(Number(pet.seq)) &&
    pet.space && Number.isFinite(Number(pet.space.u)) &&
    Number.isFinite(Number(pet.space.v));
}

function validPose(pose) {
  return pose && typeof pose === 'object' &&
    typeof pose.petId === 'string' &&
    typeof pose.ownerId === 'string' &&
    validAssetReference(pose.assetHash) &&
    Number.isFinite(Number(pose.seq)) &&
    typeof pose.sceneId === 'string' &&
    /^[a-z][a-z0-9-]{0,39}$/.test(pose.sceneId) &&
    typeof pose.sessionId === 'string' &&
    pose.sessionId.length > 0 &&
    pose.sessionId.length <= 100 &&
    typeof pose.scenePose === 'string' &&
    /^[a-z][a-z0-9-]{0,63}$/.test(pose.scenePose) &&
    BASE_POSES.has(pose.basePose) &&
    (pose.state === undefined || pose.state === 'playing') &&
    (!pose.sceneSpace || (
      typeof pose.sceneSpace === 'object' &&
      Number(pose.sceneSpace.coordinateVersion) === 1 &&
      Number.isFinite(Number(pose.sceneSpace.u)) &&
      Number.isFinite(Number(pose.sceneSpace.v)) &&
      Number.isFinite(Number(pose.sceneSpace.velocityU || 0)) &&
      Number.isFinite(Number(pose.sceneSpace.velocityV || 0))
    )) &&
    pose.space &&
    Number.isFinite(Number(pose.space.u)) &&
    Number.isFinite(Number(pose.space.v)) &&
    (!pose.transform || (
      typeof pose.transform === 'object' &&
      Number.isFinite(Number(pose.transform.rotation || 0)) &&
      Number.isFinite(Number(pose.transform.opacity ?? 1))
    ));
}

function validAssetReference(assetHash) {
  return assetHash === undefined ||
    (typeof assetHash === 'string' && assetHash.length > 0 && assetHash.length <= 128);
}

function validInteraction(event) {
  return event && typeof event.eventId === 'string' &&
    ALLOWED_INTERACTIONS.has(event.action) &&
    typeof event.targetPetId === 'string' &&
    typeof event.actorPetId === 'string' &&
    typeof event.actorOwnerId === 'string';
}

function validGameEvent(event) {
  const valid = event && typeof event === 'object' &&
    typeof event.eventId === 'string' &&
    /^[a-z][a-z0-9-]{0,39}$/.test(event.gameId) &&
    typeof event.sessionId === 'string' &&
    event.sessionId.length > 0 &&
    event.sessionId.length <= 100 &&
    Number.isInteger(Number(event.seq)) &&
    Number(event.seq) > 0 &&
    ALLOWED_GAME_EVENTS.has(event.kind) &&
    typeof event.actorPetId === 'string' &&
    typeof event.actorOwnerId === 'string' &&
    (!event.payload || (
      typeof event.payload === 'object' &&
      JSON.stringify(event.payload).length <= 16000
    ));
  if (!valid) return false;
  if (event.kind === 'state' && event.payload?.scope === 'scene') {
    return event.payload.authority === 'server' &&
      event.payload.version === 1 &&
      Number.isInteger(event.payload.sceneTick) &&
      event.payload.sceneTick >= 0 &&
      event.payload.snapshot &&
      typeof event.payload.snapshot === 'object' &&
      event.payload.snapshot.sceneTick === event.payload.sceneTick;
  }
  return true;
}

class PetRelayServer {
  constructor({
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    stateFlushIntervalMs = RELAY_STATE_FLUSH_INTERVAL_MS,
    socketHighWaterMarkBytes = SOCKET_HIGH_WATER_MARK_BYTES,
    socketBackpressureTimeoutMs = SOCKET_BACKPRESSURE_TIMEOUT_MS
  } = {}) {
    this.server = null;
    this.port = null;
    this.error = null;
    this.clients = new Set();
    this.pets = new Map();
    this.poses = new Map();
    this.assets = new Map();
    this.activeGameSessions = new Map();
    this.activeSceneStates = new Map();
    this.pendingSnapshots = new Map();
    this.pendingPoses = new Map();
    this.serverId = crypto.randomUUID();
    this.serverEventSequences = new Map();
    this.sceneCoordinator = new ServerSceneCoordinator({
      publish: (state) => this.publishSceneState(state)
    });
    this.sceneTimer = null;
    this.stateFlushTimer = null;
    this.onStatus = () => {};
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.stateFlushIntervalMs = stateFlushIntervalMs;
    this.socketHighWaterMarkBytes = socketHighWaterMarkBytes;
    this.socketBackpressureTimeoutMs = socketBackpressureTimeoutMs;
    this.performance = {
      receivedMessages: 0,
      receivedBytes: 0,
      sentMessages: 0,
      sentBytes: 0,
      coalescedStateUpdates: 0,
      backpressureDrops: 0,
      stateFlushes: 0
    };
  }

  startRuntime() {
    if (this.stateFlushTimer) return;
    this.stateFlushTimer = setInterval(
      () => this.flushPendingState(),
      this.stateFlushIntervalMs
    );
    this.stateFlushTimer.unref?.();
  }

  startSceneRuntime() {
    if (this.sceneTimer) return;
    this.sceneCoordinator.lastAdvanceAt = Date.now();
    this.sceneTimer = setInterval(
      () => this.sceneCoordinator.advance(),
      SERVER_SCENE_INTERVAL_MS
    );
    this.sceneTimer.unref?.();
  }

  stopSceneRuntime() {
    if (this.sceneTimer) clearInterval(this.sceneTimer);
    this.sceneTimer = null;
    this.sceneCoordinator.lastAdvanceAt = null;
  }

  dispose(reason = 'server-stop') {
    if (this.stateFlushTimer) clearInterval(this.stateFlushTimer);
    this.stateFlushTimer = null;
    this.stopSceneRuntime();
    this.sceneCoordinator.stopAll(reason);
    for (const socket of this.clients) socket.close(1001, reason);
    this.clients.clear();
    this.pets.clear();
    this.poses.clear();
    this.assets.clear();
    this.activeGameSessions.clear();
    this.activeSceneStates.clear();
    this.pendingSnapshots.clear();
    this.pendingPoses.clear();
    this.serverEventSequences.clear();
  }

  async start(port = NETWORK_PORT) {
    const requestedPort = Number(port);
    if (!Number.isInteger(requestedPort) ||
        (requestedPort !== 0 && requestedPort < 1024) ||
        requestedPort > 65535) {
      throw new Error('端口必须在 1024–65535 之间');
    }
    await this.stop();
    this.error = null;
    await new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: '0.0.0.0',
        port: requestedPort,
        maxPayload: 3 * 1024 * 1024,
        perMessageDeflate: false
      });
      this.server = server;
      const onError = (error) => {
        server.off('listening', onListening);
        this.error = error.message;
        this.server = null;
        this.port = null;
        this.onStatus();
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        this.port = server.address().port;
        server.on('connection', (socket) => this.accept(socket));
        server.on('error', (error) => {
          this.error = error.message;
          this.onStatus();
        });
        this.startRuntime();
        this.onStatus();
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
    });
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.port = null;
    this.dispose(server ? 'server-restart' : 'server-stop');
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    this.onStatus();
  }

  accept(socket) {
    socket.meta = {
      authenticated: false,
      userId: null,
      petId: null,
      displayName: null
    };
    this.clients.add(socket);
    this.startSocketHeartbeat(socket);
    socket.on('message', (data) => this.handleMessage(socket, data));
    socket.on('close', () => {
      this.clients.delete(socket);
      if (socket.meta.authenticated && socket.meta.petId) {
        const petId = socket.meta.petId;
        const hasReplacement = [...this.clients].some((client) =>
          isOpen(client) &&
          client.meta.authenticated &&
          client.meta.petId === petId
        );
        if (!hasReplacement) {
          this.pendingSnapshots.delete(petId);
          this.pendingPoses.delete(petId);
          this.pets.delete(petId);
          this.poses.delete(petId);
          this.assets.delete(petId);
          this.broadcast({ type: 'pet.remove', petId }, socket);
          for (const ended of this.sceneCoordinator.removePet(petId)) {
            this.endScene(ended.gameId, ended.sessionId, 'last-player-disconnected');
          }
        }
      }
      this.onStatus();
    });
    socket.on('error', () => this.onStatus());
    this.onStatus();
  }

  startSocketHeartbeat(socket) {
    if (typeof socket.ping !== 'function' || typeof socket.terminate !== 'function') return;
    const heartbeat = {
      awaitingPong: false,
      lastPingAt: 0,
      timer: null
    };
    socket.meta.heartbeat = heartbeat;
    socket.on('pong', () => {
      heartbeat.awaitingPong = false;
    });
    heartbeat.timer = setInterval(
      () => this.checkSocketHeartbeat(socket),
      this.heartbeatIntervalMs
    );
    heartbeat.timer.unref?.();
    socket.once('close', () => clearInterval(heartbeat.timer));
  }

  checkSocketHeartbeat(socket, now = Date.now()) {
    const heartbeat = socket.meta?.heartbeat;
    if (!heartbeat || !isOpen(socket)) return false;
    if (heartbeat.awaitingPong && now - heartbeat.lastPingAt >= this.heartbeatTimeoutMs) {
      socket.terminate();
      return false;
    }
    if (heartbeat.awaitingPong) return true;
    heartbeat.awaitingPong = true;
    heartbeat.lastPingAt = now;
    try {
      socket.ping();
      return true;
    } catch {
      socket.terminate();
      return false;
    }
  }

  handleMessage(socket, raw) {
    this.performance.receivedMessages += 1;
    this.performance.receivedBytes += Buffer.isBuffer(raw)
      ? raw.length
      : Buffer.byteLength(String(raw));
    const message = parseWireMessage(raw);
    if (!message) return;
    if (message.type === 'hello') {
      this.acceptHello(socket, message);
      return;
    }
    if (!socket.meta.authenticated) return;

    if (message.type === 'pet.snapshot') {
      this.acceptSnapshot(socket, message.pet);
    } else if (message.type === 'pet.pose') {
      this.acceptPose(socket, message.pose);
    } else if (message.type === 'pet.interaction') {
      const event = message.event;
      if (!validInteraction(event) ||
          event.actorOwnerId !== socket.meta.userId ||
          event.actorPetId !== socket.meta.petId) return;
      this.broadcast(message, socket);
    } else if (message.type === 'game.event') {
      const event = message.event;
      if (!validGameEvent(event) ||
          event.actorOwnerId !== socket.meta.userId ||
          event.actorPetId !== socket.meta.petId) return;
      this.acceptGameEvent(socket, event);
    }
  }

  acceptHello(socket, message) {
    if (socket.meta.authenticated ||
        message.protocolVersion !== PROTOCOL_VERSION ||
        typeof message.userId !== 'string' ||
        typeof message.petId !== 'string') {
      socket.close(1008, 'invalid-hello');
      return;
    }
    socket.meta = {
      ...socket.meta,
      authenticated: true,
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName)
    };
    if (validAsset(message.asset)) {
      this.assets.set(message.petId, message.asset);
    }
    for (const pet of this.pets.values()) {
      this.send(socket, {
        type: 'pet.snapshot',
        pet: this.withAsset(pet)
      });
    }
    for (const pose of this.poses.values()) {
      this.send(socket, {
        type: 'pet.pose',
        pose: this.pets.has(pose.petId) ? pose : this.withAsset(pose)
      });
    }
    for (const event of this.activeGameSessions.values()) {
      this.send(socket, { type: 'game.event', event });
    }
    for (const event of this.activeSceneStates.values()) {
      this.send(socket, { type: 'game.event', event });
    }
    this.onStatus();
  }

  acceptSnapshot(socket, pet) {
    if (!validPet(pet) ||
        pet.ownerId !== socket.meta.userId ||
        pet.petId !== socket.meta.petId) return;
    socket.meta.displayName = normalizeDisplayName(pet.displayName, socket.meta.displayName);
    const previous = this.pets.get(pet.petId);
    const incomingAssetValid = validAsset(pet.asset);
    const previousAsset = this.assets.get(pet.petId);
    const assetChanged = incomingAssetValid && pet.asset.hash !== previousAsset?.hash;
    const stateAdvanced = !previous || Number(pet.seq) > Number(previous.seq);
    if (!stateAdvanced && !assetChanged) return;
    if (incomingAssetValid) this.assets.set(pet.petId, pet.asset);
    const acceptedState = stateAdvanced
      ? {
          ...stripAsset(pet),
          displayName: socket.meta.displayName,
          ...(pet.topology === undefined && previous?.topology
            ? { topology: previous.topology }
            : {})
        }
      : previous;
    const assetHash = this.assets.get(pet.petId)?.hash || acceptedState.assetHash;
    const accepted = {
      ...acceptedState,
      ...(assetHash ? { assetHash } : {})
    };
    if (stateAdvanced || assetChanged) this.pets.set(pet.petId, accepted);
    if (assetChanged && this.poses.has(pet.petId)) {
      const pose = { ...this.poses.get(pet.petId), assetHash };
      this.poses.set(pet.petId, pose);
      const pendingPose = this.pendingPoses.get(pet.petId);
      if (pendingPose) pendingPose.message.pose = {
        ...pendingPose.message.pose,
        assetHash
      };
    }
    const previousPending = this.pendingSnapshots.get(pet.petId);
    if (previousPending) this.performance.coalescedStateUpdates += 1;
    const includeAsset = assetChanged || !previous || Boolean(previousPending?.message.pet.asset);
    this.pendingSnapshots.set(pet.petId, {
      message: {
        type: 'pet.snapshot',
        pet: includeAsset ? this.withAsset(accepted) : accepted
      },
      except: socket
    });
  }

  acceptPose(socket, pose) {
    if (!validPose(pose) ||
        pose.ownerId !== socket.meta.userId ||
        pose.petId !== socket.meta.petId) return;
    socket.meta.displayName = normalizeDisplayName(pose.displayName, socket.meta.displayName);
    const previous = this.poses.get(pose.petId);
    if (previous && Number(pose.seq) <= Number(previous.seq)) return;
    const accepted = {
      ...stripAsset(pose),
      displayName: socket.meta.displayName,
      ...(this.assets.get(pose.petId)?.hash
        ? { assetHash: this.assets.get(pose.petId).hash }
        : {})
    };
    this.poses.set(pose.petId, accepted);
    const needsAsset = !previous && !this.pets.has(pose.petId);
    const previousPending = this.pendingPoses.get(pose.petId);
    if (previousPending) this.performance.coalescedStateUpdates += 1;
    this.pendingPoses.set(pose.petId, {
      message: {
        type: 'pet.pose',
        pose: needsAsset || Boolean(previousPending?.message.pose.asset)
          ? this.withAsset(accepted)
          : accepted
      },
      except: socket
    });
  }

  flushPendingState() {
    if (this.pendingSnapshots.size === 0 && this.pendingPoses.size === 0) return 0;
    const pending = [
      ...this.pendingSnapshots.values(),
      ...this.pendingPoses.values()
    ];
    this.pendingSnapshots.clear();
    this.pendingPoses.clear();
    this.performance.stateFlushes += 1;
    for (const entry of pending) {
      const state = entry.message.pet || entry.message.pose;
      this.broadcast(entry.message, entry.except, {
        droppable: !state?.asset
      });
    }
    return pending.length;
  }

  withAsset(value) {
    const asset = this.assets.get(value.petId);
    return asset ? { ...value, assetHash: asset.hash, asset } : value;
  }

  acceptGameEvent(socket, event) {
    return this.routeGameEvent(event, {
      except: socket,
      conflictSocket: socket
    });
  }

  observeGameEvent(event) {
    if (!validGameEvent(event)) return false;
    return this.routeGameEvent(event);
  }

  routeGameEvent(event, { except = null, conflictSocket = null } = {}) {
    const active = this.activeGameSessions.get(event.gameId) || null;
    if (active?.eventId === event.eventId) return false;
    if (event.kind === 'session.start') {
      if (active) {
        if (conflictSocket) {
          this.send(conflictSocket, { type: 'game.event', event: active });
          const checkpoint = this.activeSceneStates.get(event.gameId);
          if (checkpoint?.sessionId === active.sessionId) {
            this.send(conflictSocket, { type: 'game.event', event: checkpoint });
          }
        }
        return false;
      }
      this.activeGameSessions.set(event.gameId, event);
      this.activeSceneStates.delete(event.gameId);
      this.serverEventSequences.set(
        `${event.gameId}:${event.sessionId}`,
        0
      );
      if (!this.sceneCoordinator.start(event)) {
        this.activeGameSessions.delete(event.gameId);
        this.activeSceneStates.delete(event.gameId);
        this.serverEventSequences.delete(`${event.gameId}:${event.sessionId}`);
        return false;
      }
      this.startSceneRuntime();
      this.broadcast({ type: 'game.event', event }, except);
      this.sceneCoordinator.publishCurrent(event.gameId, event.sessionId);
      return true;
    }

    if (!active || active.sessionId !== event.sessionId) {
      if (event.kind === 'session.join' && conflictSocket) {
        if (active) this.send(conflictSocket, { type: 'game.event', event: active });
      }
      return false;
    }

    if (event.kind === 'state' && event.payload?.scope === 'scene') {
      return false;
    }

    if (event.kind === 'session.join') {
      if (!this.sceneCoordinator.join(event)) return false;
      this.broadcast({ type: 'game.event', event }, except);
      if (conflictSocket) {
        const checkpoint = this.activeSceneStates.get(event.gameId);
        if (checkpoint?.sessionId === event.sessionId) {
          this.send(conflictSocket, { type: 'game.event', event: checkpoint });
        }
      }
      return true;
    }

    if (!this.sceneCoordinator.hasParticipant(
      event.gameId,
      event.sessionId,
      event.actorPetId
    )) return false;

    if (event.kind === 'session.end') {
      const result = this.sceneCoordinator.leave(
        event.gameId,
        event.sessionId,
        event.actorPetId
      );
      if (!result.accepted) return false;
      if (result.ended) {
        this.endScene(event.gameId, event.sessionId, 'last-player-left');
      }
      return true;
    }

    if (event.kind === 'input' && !this.sceneCoordinator.input(event)) return false;
    this.broadcast({ type: 'game.event', event }, except);
    return true;
  }

  publishSceneState({ gameId, sessionId, payload }) {
    const active = this.activeGameSessions.get(gameId);
    if (!active || active.sessionId !== sessionId) return false;
    const event = this.makeServerEvent({
      gameId,
      sessionId,
      kind: 'state',
      payload
    });
    this.activeSceneStates.set(gameId, event);
    this.broadcast({ type: 'game.event', event });
    return true;
  }

  endScene(gameId, sessionId, reason) {
    const active = this.activeGameSessions.get(gameId);
    if (!active || active.sessionId !== sessionId) return false;
    this.sceneCoordinator.stop(gameId, sessionId, reason);
    const event = this.makeServerEvent({
      gameId,
      sessionId,
      kind: 'session.end',
      payload: { reason }
    });
    this.activeGameSessions.delete(gameId);
    this.activeSceneStates.delete(gameId);
    this.serverEventSequences.delete(`${gameId}:${sessionId}`);
    if (this.sceneCoordinator.sessions.size === 0) this.stopSceneRuntime();
    this.broadcast({ type: 'game.event', event });
    return true;
  }

  makeServerEvent({ gameId, sessionId, kind, payload }) {
    const key = `${gameId}:${sessionId}`;
    const seq = (this.serverEventSequences.get(key) || 0) + 1;
    this.serverEventSequences.set(key, seq);
    return {
      eventId: crypto.randomUUID(),
      gameId,
      sessionId,
      actorPetId: `server:${this.serverId}`,
      actorOwnerId: `server:${this.serverId}`,
      seq,
      sentAt: Date.now(),
      kind,
      payload
    };
  }

  hasUser(userId) {
    return [...this.clients].some((socket) =>
      isOpen(socket) &&
      socket.meta.authenticated &&
      socket.meta.userId === userId
    );
  }

  disconnectUser(userId, reason = 'user-disconnect') {
    let disconnected = 0;
    for (const socket of this.clients) {
      if (!isOpen(socket) ||
          !socket.meta.authenticated ||
          socket.meta.userId !== userId) continue;
      socket.close(1000, reason);
      disconnected += 1;
    }
    return disconnected;
  }

  countClientsExcept(userId) {
    return [...this.clients].filter((socket) =>
      isOpen(socket) &&
      socket.meta.authenticated &&
      socket.meta.userId !== userId
    ).length;
  }

  broadcast(message, except = null, options = {}) {
    let encoded;
    try {
      encoded = JSON.stringify(message);
    } catch {
      return 0;
    }
    let sent = 0;
    for (const socket of this.clients) {
      if (socket !== except && this.sendSerialized(socket, encoded, options)) sent += 1;
    }
    return sent;
  }

  send(socket, message) {
    try {
      return this.sendSerialized(socket, JSON.stringify(message));
    } catch {
      // Close/error handlers update connection state.
      return false;
    }
  }

  sendSerialized(socket, encoded, { droppable = false } = {}) {
    if (!isOpen(socket)) return false;
    const now = Date.now();
    if (droppable && Number(socket.bufferedAmount || 0) > this.socketHighWaterMarkBytes) {
      this.performance.backpressureDrops += 1;
      if (socket.meta) socket.meta.backpressureSince ||= now;
      if (socket.meta?.backpressureSince &&
          now - socket.meta.backpressureSince >= this.socketBackpressureTimeoutMs) {
        socket.terminate?.();
      }
      return false;
    }
    if (socket.meta) socket.meta.backpressureSince = null;
    try {
      socket.send(encoded);
      this.performance.sentMessages += 1;
      this.performance.sentBytes += Buffer.byteLength(encoded);
      return true;
    } catch {
      return false;
    }
  }

  performanceSnapshot() {
    return { ...this.performance };
  }
}

class PetNetworkManager extends EventEmitter {
  constructor({
    identity,
    asset,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    reconnectBaseDelayMs = PETNET_RECONNECT_BASE_DELAY_MS,
    reconnectMaxDelayMs = PETNET_RECONNECT_MAX_DELAY_MS
  }) {
    super();
    this.identity = identity;
    this.asset = asset;
    this.relayServer = new PetRelayServer();
    this.relayServer.onStatus = () => {
      this.reconcileGameServer();
      this.emitStatus();
    };
    this.serverPort = null;
    this.outbound = new Map();
    this.activeGameSessions = new Map();
    this.activeSceneStates = new Map();
    this.remoteRoutes = new Map();
    this.localSnapshot = null;
    this.localPose = null;
    this.localRelayUrl = null;
    this.gameServerUrl = null;
    this.seenInteractions = new Set();
    this.seenGameEvents = new Set();
    this.discoverySocket = null;
    this.discoveryPort = null;
    this.discoveryError = null;
    this.discoveryTimer = null;
    this.discoveryCleanupTimer = null;
    this.discoveredPeers = new Map();
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.reconnectBaseDelayMs = reconnectBaseDelayMs;
    this.reconnectMaxDelayMs = reconnectMaxDelayMs;
    this.petnetSession = null;
    this.localSequence = Date.now() * 1000;
    this.pendingAsset = null;
  }

  async startServer(port = NETWORK_PORT) {
    const requestedPort = Number(port);
    if (!Number.isInteger(requestedPort) ||
        (requestedPort !== 0 && requestedPort < 1024) ||
        requestedPort > 65535) {
      throw new Error('端口必须在 1024–65535 之间');
    }
    await this.stopServer();
    await this.relayServer.start(requestedPort);
    this.serverPort = this.relayServer.port;
    this.localRelayUrl = this.connect(`ws://127.0.0.1:${this.serverPort}`, {
      localRelay: true
    });
    this.emitStatus();
  }

  async startAutomaticNetworking() {
    try {
      await this.startServer(NETWORK_PORT);
      await this.startDiscovery();
    } catch (error) {
      await this.stopAutomaticNetworking('network-start-failed');
      throw error;
    }
  }

  async stopAutomaticNetworking(reason = 'network-disabled') {
    this.cancelPetnetReconnect(reason);
    await this.stopDiscovery();
    this.discoveredPeers.clear();
    for (const socket of this.outbound.values()) {
      socket.meta.intentionalClose = true;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, reason);
      }
    }
    this.outbound.clear();
    this.localRelayUrl = null;
    this.gameServerUrl = null;
    for (const petId of this.remoteRoutes.keys()) {
      this.emit('remote-pet-removed', petId);
    }
    this.remoteRoutes.clear();
    await this.stopServer();
    this.emitStatus();
  }

  async startDiscovery({
    port = DISCOVERY_PORT,
    group = DISCOVERY_GROUP,
    broadcastAddress = '255.255.255.255'
  } = {}) {
    await this.stopDiscovery();
    this.discoveryError = null;
    this.discoveryPort = Number(port);

    await new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.discoverySocket = socket;
      socket.on('message', (data, rinfo) => this.handleDiscoveryMessage(data, rinfo));
      const onError = (error) => {
        socket.off('listening', onListening);
        this.discoveryError = error.message;
        this.discoverySocket = null;
        this.discoveryPort = null;
        socket.close();
        this.emitStatus();
        reject(error);
      };
      const onListening = () => {
        socket.off('error', onError);
        socket.on('error', (error) => {
          this.discoveryError = error.message;
          this.emitStatus();
        });
        try {
          socket.setBroadcast(true);
          socket.setMulticastTTL(1);
          socket.setMulticastLoopback(true);
          socket.addMembership(group);
        } catch (error) {
          this.discoveryError = error.message;
        }
        this.discoveryTargets = [
          { port: this.discoveryPort, address: group },
          { port: this.discoveryPort, address: broadcastAddress }
        ];
        this.announceDiscovery();
        this.discoveryTimer = setInterval(
          () => this.announceDiscovery(),
          DISCOVERY_INTERVAL_MS
        );
        this.discoveryCleanupTimer = setInterval(
          () => this.removeStalePeers(),
          DISCOVERY_INTERVAL_MS
        );
        this.emitStatus();
        resolve();
      };
      socket.once('error', onError);
      socket.once('listening', onListening);
      socket.bind(this.discoveryPort, '0.0.0.0');
    });
  }

  discoveryAnnouncement({ requestReply = true } = {}) {
    return {
      type: DISCOVERY_TYPE,
      discoveryVersion: DISCOVERY_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      userId: this.identity.userId,
      petId: this.identity.petId,
      displayName: this.identity.displayName,
      port: this.serverPort || NETWORK_PORT,
      requestReply
    };
  }

  announceDiscovery() {
    if (!this.discoverySocket || !this.discoveryPort || !this.serverPort) return;
    const payload = Buffer.from(JSON.stringify(this.discoveryAnnouncement()));
    for (const target of this.discoveryTargets || []) {
      this.sendDiscoveryPayload(payload, target.port, target.address);
    }
  }

  sendDiscoveryPayload(payload, port, address) {
    if (!this.discoverySocket) return false;
    this.discoverySocket.send(payload, port, address, (error) => {
      if (!error) return;
      this.discoveryError = error.message;
      this.emitStatus();
    });
    return true;
  }

  replyToDiscovery(rinfo) {
    const port = Number(rinfo?.port);
    if (!rinfo || typeof rinfo.address !== 'string' ||
        !Number.isInteger(port) || port < 1 || port > 65535) return false;
    const payload = Buffer.from(JSON.stringify(
      this.discoveryAnnouncement({ requestReply: false })
    ));
    return this.sendDiscoveryPayload(payload, port, rinfo.address);
  }

  handleDiscoveryMessage(raw, rinfo) {
    const message = this.parseMessage(raw);
    if (!message ||
        message.type !== DISCOVERY_TYPE ||
        message.discoveryVersion !== DISCOVERY_VERSION ||
        message.protocolVersion !== PROTOCOL_VERSION ||
        typeof message.userId !== 'string' ||
        typeof message.petId !== 'string' ||
        message.userId === this.identity.userId ||
        !Number.isInteger(Number(message.port)) ||
        Number(message.port) < 1024 ||
        Number(message.port) > 65535 ||
        !rinfo || typeof rinfo.address !== 'string') return false;

    const address = rinfo.address.startsWith('::ffff:')
      ? rinfo.address.slice('::ffff:'.length)
      : rinfo.address;
    const url = `ws://${address}:${Number(message.port)}`;
    const previous = this.discoveredPeers.get(message.userId);
    this.discoveredPeers.set(message.userId, {
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName, '局域网设备'),
      address,
      port: Number(message.port),
      url,
      lastSeenAt: Date.now()
    });
    if (!previous ||
        previous.url !== url ||
        previous.displayName !== this.discoveredPeers.get(message.userId).displayName) {
      this.emitStatus();
    }
    if (message.requestReply !== false) this.replyToDiscovery(rinfo);
    return true;
  }

  connectDiscoveredPeer(userId) {
    const peer = this.discoveredPeers.get(userId);
    if (!peer) throw new Error('该设备已离开局域网，请等待重新发现');
    this.closeOutboundPeersExcept(peer.userId, 'server-switch');
    const alreadyInbound = this.relayServer.hasUser(peer.userId);
    if (alreadyInbound) return peer.url;
    return this.connect(peer.url, {
      peerUserId: peer.userId,
      gameServer: true
    });
  }

  connectRemoteServer(value, { networkMode = 'lan', metadata = {} } = {}) {
    const url = normalizeUrl(value);
    if (networkMode !== 'petnet') this.cancelPetnetReconnect('server-switch');
    for (const [existingUrl, socket] of this.outbound) {
      if (socket.meta?.localRelay || existingUrl === url) continue;
      socket.meta.intentionalClose = true;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'server-switch');
      }
      this.outbound.delete(existingUrl);
    }
    this.gameServerUrl = null;
    return this.connect(url, {
      gameServer: true,
      manual: true,
      networkMode,
      ...metadata
    });
  }

  connectPetnetServer(value, { refreshUrl = null } = {}) {
    this.cancelPetnetReconnect('server-switch');
    const session = {
      stopped: false,
      url: normalizeUrl(value),
      refreshUrl: typeof refreshUrl === 'function' ? refreshUrl : null,
      attempt: 0,
      timer: null,
      reconnecting: false,
      lastError: null
    };
    this.petnetSession = session;
    return this.connectRemoteServer(session.url, {
      networkMode: 'petnet',
      metadata: { petnetSession: session }
    });
  }

  disconnectPetnetServer() {
    let disconnected = Boolean(this.petnetSession && !this.petnetSession.stopped);
    this.cancelPetnetReconnect('user-disconnect');
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.networkMode !== 'petnet') continue;
      socket.meta.intentionalClose = true;
      if (socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) {
        continue;
      }
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      socket.close(1000, 'user-disconnect');
      disconnected = true;
    }
    this.emitStatus();
    return disconnected;
  }

  cancelPetnetReconnect(reason = 'user-disconnect') {
    const session = this.petnetSession;
    if (!session) return false;
    session.stopped = true;
    session.lastError = reason;
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    session.reconnecting = false;
    if (this.petnetSession === session) this.petnetSession = null;
    return true;
  }

  schedulePetnetReconnect(session, error) {
    if (!session || session.stopped || this.petnetSession !== session || session.timer) return false;
    session.reconnecting = true;
    session.lastError = error?.message || String(error || '连接已断开');
    const delay = Math.min(
      this.reconnectBaseDelayMs * (2 ** Math.min(session.attempt, 4)),
      this.reconnectMaxDelayMs
    );
    session.attempt += 1;
    session.timer = setTimeout(async () => {
      session.timer = null;
      if (session.stopped || this.petnetSession !== session) return;
      try {
        const refreshed = session.refreshUrl ? await session.refreshUrl() : session.url;
        if (session.stopped || this.petnetSession !== session) return;
        session.url = normalizeUrl(refreshed);
        this.gameServerUrl = session.url;
        this.connect(session.url, {
          gameServer: true,
          manual: true,
          networkMode: 'petnet',
          petnetSession: session
        });
      } catch (reconnectError) {
        this.schedulePetnetReconnect(session, reconnectError);
      }
    }, delay);
    session.timer.unref?.();
    this.emitStatus();
    return true;
  }

  waitForOutboundOpen(value, timeoutMs = 12_000) {
    const url = normalizeUrl(value);
    const socket = this.outbound.get(url);
    if (!socket) return Promise.reject(new Error('连接不存在'));
    if (socket.readyState === WebSocket.OPEN) return Promise.resolve(url);
    if (socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) {
      return Promise.reject(new Error(socket.lastError || '连接已关闭'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('open', onOpen);
        socket.off('error', onError);
        socket.off('close', onClose);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(url);
      };
      const onOpen = () => finish();
      const onError = (error) => finish(error);
      const onClose = (_code, reason) => finish(new Error(
        socket.lastError || reason?.toString() || '连接已关闭'
      ));
      const timer = setTimeout(() => {
        socket.lastError = '连接服务器超时';
        this.emitStatus();
        finish(new Error(socket.lastError));
        try {
          socket.terminate();
        } catch {
          // The socket may already be closing after the timeout status was emitted.
        }
      }, timeoutMs);

      socket.once('open', onOpen);
      socket.once('error', onError);
      socket.once('close', onClose);
    });
  }

  disconnectDiscoveredPeer(userId) {
    const outboundCount = this.closeOutboundPeer(userId, 'user-disconnect');
    const inboundCount = this.relayServer.disconnectUser(userId, 'user-disconnect');
    this.emitStatus();
    return outboundCount + inboundCount > 0;
  }

  removeStalePeers(now = Date.now()) {
    let changed = false;
    for (const [userId, peer] of this.discoveredPeers) {
      if (now - peer.lastSeenAt > DISCOVERY_STALE_MS) {
        this.discoveredPeers.delete(userId);
        changed = true;
      }
    }
    if (changed) this.emitStatus();
  }

  async stopDiscovery({ clearPeers = false } = {}) {
    if (this.discoveryTimer) clearInterval(this.discoveryTimer);
    if (this.discoveryCleanupTimer) clearInterval(this.discoveryCleanupTimer);
    this.discoveryTimer = null;
    this.discoveryCleanupTimer = null;
    this.discoveryTargets = null;
    const socket = this.discoverySocket;
    this.discoverySocket = null;
    this.discoveryPort = null;
    if (socket) {
      await new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    if (clearPeers) this.discoveredPeers.clear();
    this.emitStatus();
  }

  async stopServer() {
    if (this.localRelayUrl) {
      const socket = this.outbound.get(this.localRelayUrl);
      if (socket) socket.close(1000, 'local-relay-stop');
      this.outbound.delete(this.localRelayUrl);
      this.localRelayUrl = null;
    }
    if (!this.relayServer.server) return;
    await this.relayServer.stop();
    this.serverPort = null;
    this.emitStatus();
  }

  connect(value, metadata = {}) {
    const url = normalizeUrl(value);
    if (!metadata.localRelay &&
        (metadata.gameServer || !this.gameServerUrl)) {
      this.gameServerUrl = url;
    }
    const existing = this.outbound.get(url);
    if (existing && existing.readyState !== WebSocket.CLOSED) {
      if (metadata.peerUserId) existing.meta.peerUserId = metadata.peerUserId;
      if (metadata.networkMode) existing.meta.networkMode = metadata.networkMode;
      if (metadata.petnetSession) existing.meta.petnetSession = metadata.petnetSession;
      return url;
    }

    const socket = new WebSocket(url, { maxPayload: 3 * 1024 * 1024, perMessageDeflate: false });
    socket.meta = {
      url,
      peerUserId: metadata.peerUserId || null,
      localRelay: Boolean(metadata.localRelay),
      manual: Boolean(metadata.manual),
      networkMode: metadata.networkMode || 'lan',
      petnetSession: metadata.petnetSession || null,
      intentionalClose: false,
      heartbeat: null
    };
    this.outbound.set(url, socket);
    socket.on('open', () => {
      this.startOutboundHeartbeat(socket);
      if (socket.meta.petnetSession) {
        socket.meta.petnetSession.attempt = 0;
        socket.meta.petnetSession.reconnecting = false;
        socket.meta.petnetSession.lastError = null;
        socket.meta.petnetSession.url = url;
      }
      this.send(socket, {
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        userId: this.identity.userId,
        petId: this.identity.petId,
        displayName: this.identity.displayName,
        asset: this.asset
      });
      if (this.localSnapshot) {
        this.send(socket, {
          type: 'pet.snapshot',
          pet: {
            ...this.withLocalIdentity(this.localSnapshot),
            asset: this.asset
          }
        });
      }
      if (this.localPose) {
        this.send(socket, { type: 'pet.pose', pose: this.localPose });
      }
      if (socket === this.gameServerSocket()) {
        for (const event of this.activeGameSessions.values()) {
          this.send(socket, { type: 'game.event', event });
        }
      }
      this.emitStatus();
    });
    socket.on('message', (data) => this.handleOutboundMessage(socket, data));
    socket.on('close', () => {
      this.stopOutboundHeartbeat(socket);
      const isCurrentSocket = this.outbound.get(url) === socket;
      if (isCurrentSocket) {
        this.outbound.delete(url);
        if (this.gameServerUrl === url) this.gameServerUrl = null;
      }
      for (const [petId, route] of this.remoteRoutes) {
        if (route.kind === 'outbound' && route.socket === socket) {
          this.remoteRoutes.delete(petId);
          this.emit('remote-pet-removed', petId);
        }
      }
      const session = socket.meta.petnetSession;
      if (session && !socket.meta.intentionalClose) {
        this.schedulePetnetReconnect(session, new Error(socket.lastError || '连接意外断开'));
      }
      this.emitStatus();
    });
    socket.on('error', (error) => {
      socket.lastError = error.message;
      this.emitStatus();
    });
    this.emitStatus();
    return url;
  }

  startOutboundHeartbeat(socket) {
    if (socket.meta.heartbeat ||
        typeof socket.ping !== 'function' ||
        typeof socket.terminate !== 'function') return;
    const heartbeat = {
      awaitingPong: false,
      lastPingAt: 0,
      timer: null
    };
    socket.meta.heartbeat = heartbeat;
    socket.on('pong', () => {
      heartbeat.awaitingPong = false;
    });
    heartbeat.timer = setInterval(
      () => this.checkOutboundHeartbeat(socket),
      this.heartbeatIntervalMs
    );
    heartbeat.timer.unref?.();
  }

  stopOutboundHeartbeat(socket) {
    if (socket.meta?.heartbeat?.timer) clearInterval(socket.meta.heartbeat.timer);
    if (socket.meta) socket.meta.heartbeat = null;
  }

  checkOutboundHeartbeat(socket, now = Date.now()) {
    const heartbeat = socket.meta?.heartbeat;
    if (!heartbeat || !isOpen(socket)) return false;
    if (heartbeat.awaitingPong && now - heartbeat.lastPingAt >= this.heartbeatTimeoutMs) {
      socket.lastError = '连接失去响应';
      this.emitStatus();
      socket.terminate();
      return false;
    }
    if (heartbeat.awaitingPong) return true;
    heartbeat.awaitingPong = true;
    heartbeat.lastPingAt = now;
    try {
      socket.ping();
      return true;
    } catch (error) {
      socket.lastError = error.message;
      socket.terminate();
      return false;
    }
  }

  disconnect(value) {
    const url = normalizeUrl(value);
    const socket = this.outbound.get(url);
    if (!socket) return false;
    socket.meta.intentionalClose = true;
    socket.close(1000, 'user-disconnect');
    return true;
  }

  closeOutboundPeer(userId, reason) {
    let disconnected = 0;
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.localRelay || socket.meta?.peerUserId !== userId) continue;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, reason);
      }
      disconnected += 1;
    }
    return disconnected;
  }

  closeOutboundPeersExcept(userId, reason) {
    let disconnected = 0;
    const peerIds = new Set(
      [...this.outbound.values()]
        .filter((socket) =>
          !socket.meta?.localRelay &&
          socket.meta?.peerUserId &&
          socket.meta.peerUserId !== userId
        )
        .map((socket) => socket.meta.peerUserId)
    );
    for (const peerId of peerIds) {
      disconnected += this.closeOutboundPeer(peerId, reason);
    }
    return disconnected;
  }

  handleOutboundMessage(socket, raw) {
    const message = this.parseMessage(raw);
    if (!message) return;
    if (message.type === 'pet.snapshot' && this.validPet(message.pet)) {
      if (message.pet.ownerId === this.identity.userId) return;
      const isNewRemote = !this.remoteRoutes.has(message.pet.petId);
      this.remoteRoutes.set(message.pet.petId, {
        kind: 'outbound',
        socket,
        url: socket.meta.url
      });
      this.emit('remote-pet-snapshot', message.pet);
      if (isNewRemote) this.emitStatus();
    } else if (message.type === 'pet.pose' && this.validPose(message.pose)) {
      if (message.pose.ownerId === this.identity.userId) return;
      const isNewRemote = !this.remoteRoutes.has(message.pose.petId);
      this.remoteRoutes.set(message.pose.petId, {
        kind: 'outbound',
        socket,
        url: socket.meta.url
      });
      this.emit('remote-pet-pose', message.pose);
      if (isNewRemote) this.emitStatus();
    } else if (message.type === 'pet.remove' && typeof message.petId === 'string') {
      this.remoteRoutes.delete(message.petId);
      this.emit('remote-pet-removed', message.petId);
    } else if (message.type === 'pet.interaction' && this.validInteraction(message.event)) {
      this.deliverInteraction(message.event);
    } else if (message.type === 'game.event' &&
        socket === this.gameServerSocket() &&
        this.validGameEvent(message.event)) {
      this.deliverGameEvent(message.event);
    }
  }

  updateLocalPet(snapshot) {
    if (!this.validPet(snapshot)) return;
    const pendingAsset = this.pendingAsset;
    const previousTopology = this.localSnapshot?.topology;
    const pet = {
      ...this.withLocalIdentity(snapshot),
      ...(snapshot.topology === undefined && previousTopology
        ? { topology: previousTopology }
        : {}),
      seq: this.nextLocalSequence()
    };
    this.localSnapshot = pet;
    this.broadcastOutbound({
      type: 'pet.snapshot',
      pet: pendingAsset ? { ...pet, asset: pendingAsset } : pet
    }, { droppable: !pendingAsset });
    if (pendingAsset) this.pendingAsset = null;
  }

  updateLocalPose(pose) {
    if (!this.validPose(pose)) return false;
    const accepted = {
      ...pose,
      petId: this.identity.petId,
      ownerId: this.identity.userId,
      displayName: this.identity.displayName,
      protocolVersion: PROTOCOL_VERSION,
      seq: this.nextLocalSequence(),
      ...(this.asset?.hash ? { assetHash: this.asset.hash } : {})
    };
    const previous = this.localPose;
    if (previous && Number(accepted.seq) <= Number(previous.seq)) return false;
    this.localPose = accepted;
    const message = { type: 'pet.pose', pose: accepted };
    this.broadcastOutbound(message, { droppable: true });
    return true;
  }

  nextLocalSequence(now = Date.now()) {
    this.localSequence = Math.max(this.localSequence + 1, now * 1000);
    return this.localSequence;
  }

  setAsset(asset) {
    if (!this.validAsset(asset)) return false;
    this.asset = asset;
    this.pendingAsset = asset;
    if (this.localSnapshot) {
      const message = {
        type: 'pet.snapshot',
        pet: { ...this.withLocalIdentity(this.localSnapshot), asset }
      };
      this.broadcastOutbound(message);
      this.pendingAsset = null;
    }
    return true;
  }

  setDisplayName(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) {
      throw new Error('Display name must contain 1 to 40 characters');
    }
    const displayName = value.trim();
    if (this.identity.displayName === displayName) return displayName;
    this.identity.displayName = displayName;
    if (this.localSnapshot) this.localSnapshot.displayName = displayName;
    if (this.localPose) this.localPose.displayName = displayName;
    this.announceDiscovery();
    this.emitStatus();
    return displayName;
  }

  setPetId(value) {
    if (typeof value !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.trim())) {
      throw new Error('Pet ID must use 1 to 64 letters, numbers, dots, underscores, or hyphens');
    }
    const petId = value.trim();
    if (this.identity.petId === petId) return petId;
    this.identity.petId = petId;
    if (this.localSnapshot) this.localSnapshot.petId = petId;
    if (this.localPose) this.localPose.petId = petId;
    this.activeGameSessions.clear();
    this.activeSceneStates.clear();
    this.emitStatus();
    return petId;
  }

  withLocalIdentity(snapshot) {
    return {
      ...snapshot,
      petId: this.identity.petId,
      ownerId: this.identity.userId,
      displayName: this.identity.displayName,
      protocolVersion: PROTOCOL_VERSION,
      ...(this.asset?.hash ? { assetHash: this.asset.hash } : {})
    };
  }

  sendInteraction(targetPetId, action) {
    if (!ALLOWED_INTERACTIONS.has(action) || typeof targetPetId !== 'string') return;
    const event = {
      eventId: crypto.randomUUID(),
      action,
      targetPetId,
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now()
    };
    this.seenInteractions.add(event.eventId);
    const route = this.remoteRoutes.get(targetPetId);
    if (route?.kind === 'outbound' && isOpen(route.socket)) {
      this.send(route.socket, { type: 'pet.interaction', event });
      this.emit('pet-interaction', event);
    } else {
      for (const socket of this.outbound.values()) {
        this.send(socket, { type: 'pet.interaction', event });
      }
      this.emit('pet-interaction', event);
    }
    this.trimSeenInteractions();
  }

  sendGameEvent(gameEvent) {
    const event = {
      ...gameEvent,
      eventId: crypto.randomUUID(),
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now()
    };
    if (!this.validGameEvent(event)) return false;
    const socket = this.gameServerSocket();
    if (!isOpen(socket)) return false;
    this.seenGameEvents.add(event.eventId);
    this.trackGameSession(event);
    const message = { type: 'game.event', event };
    this.send(socket, message);
    this.trimSeenGameEvents();
    return true;
  }

  deliverInteraction(event) {
    if (this.seenInteractions.has(event.eventId)) return;
    this.seenInteractions.add(event.eventId);
    this.emit('pet-interaction', event);
    this.trimSeenInteractions();
  }

  deliverGameEvent(event) {
    if (this.seenGameEvents.has(event.eventId)) return;
    this.seenGameEvents.add(event.eventId);
    this.trackGameSession(event);
    this.emit('game-event', event);
    this.trimSeenGameEvents();
  }

  trackGameSession(event) {
    if (event.kind === 'session.start') {
      this.activeGameSessions.set(event.gameId, event);
    } else if (event.kind === 'session.end' &&
        this.activeGameSessions.get(event.gameId)?.sessionId === event.sessionId) {
      this.activeGameSessions.delete(event.gameId);
      this.activeSceneStates.delete(event.gameId);
    } else if (event.kind === 'state' && event.payload?.scope === 'scene') {
      const active = this.activeGameSessions.get(event.gameId);
      const previous = this.activeSceneStates.get(event.gameId);
      if (active?.sessionId === event.sessionId &&
          event.payload.authority === 'server' &&
          (!previous ||
           Number(event.payload.sceneTick) > Number(previous.payload.sceneTick))) {
        this.activeSceneStates.set(event.gameId, event);
      }
    }
  }

  gameServerSocket() {
    if (this.gameServerUrl) return this.outbound.get(this.gameServerUrl) || null;
    return this.localRelayUrl
      ? this.outbound.get(this.localRelayUrl) || null
      : null;
  }

  reconcileGameServer() {
    if (!this.gameServerUrl) return;
    const socket = this.outbound.get(this.gameServerUrl);
    const peerUserId = socket?.meta?.peerUserId;
    if (!peerUserId || !this.relayServer.hasUser(peerUserId)) return;
    if (this.identity.userId.localeCompare(peerUserId) < 0) {
      this.closeOutboundPeer(peerUserId, 'duplicate-peer-connection');
    }
  }

  trimSeenInteractions() {
    if (this.seenInteractions.size <= 500) return;
    const removeCount = this.seenInteractions.size - 350;
    const iterator = this.seenInteractions.values();
    for (let index = 0; index < removeCount; index += 1) {
      this.seenInteractions.delete(iterator.next().value);
    }
  }

  trimSeenGameEvents() {
    if (this.seenGameEvents.size <= 1000) return;
    const iterator = this.seenGameEvents.values();
    for (let index = 0; index < 400; index += 1) {
      this.seenGameEvents.delete(iterator.next().value);
    }
  }

  send(socket, message) {
    try {
      return this.sendSerialized(socket, JSON.stringify(message));
    } catch {
      // Close/error handlers update connection state.
      return false;
    }
  }

  sendSerialized(socket, encoded, { droppable = false } = {}) {
    if (!isOpen(socket)) return false;
    if (droppable && Number(socket.bufferedAmount || 0) > SOCKET_HIGH_WATER_MARK_BYTES) {
      return false;
    }
    try {
      socket.send(encoded);
      return true;
    } catch {
      return false;
    }
  }

  broadcastOutbound(message, options = {}) {
    let encoded;
    try {
      encoded = JSON.stringify(message);
    } catch {
      return 0;
    }
    let sent = 0;
    for (const socket of this.outbound.values()) {
      if (this.sendSerialized(socket, encoded, options)) sent += 1;
    }
    return sent;
  }

  parseMessage(raw) {
    return parseWireMessage(raw);
  }

  validAsset(asset) {
    return validAsset(asset);
  }

  validProfile(profile) {
    return validProfile(profile);
  }

  validPet(pet) {
    return validPet(pet);
  }

  validPose(pose) {
    return validPose(pose);
  }

  validInteraction(event) {
    return validInteraction(event);
  }

  validGameEvent(event) {
    return validGameEvent(event);
  }

  status() {
    const outbound = [...this.outbound.entries()]
      .filter(([, socket]) => !socket.meta?.localRelay)
      .map(([url, socket]) => ({
        url,
        state: ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][socket.readyState] || 'UNKNOWN',
        error: socket.lastError || socket.meta.petnetSession?.lastError || null,
        peerUserId: socket.meta?.peerUserId || null,
        manual: Boolean(socket.meta?.manual),
        networkMode: socket.meta?.networkMode || 'lan',
        reconnecting: Boolean(socket.meta?.petnetSession?.reconnecting)
      }));
    const reconnectSession = this.petnetSession;
    if (reconnectSession && !reconnectSession.stopped &&
        !outbound.some((connection) => connection.networkMode === 'petnet')) {
      outbound.push({
        url: reconnectSession.url,
        state: 'CONNECTING',
        error: reconnectSession.lastError,
        peerUserId: null,
        manual: true,
        networkMode: 'petnet',
        reconnecting: true
      });
    }
    return {
      identity: this.identity,
      server: {
        running: Boolean(this.relayServer.server && this.relayServer.port),
        port: this.serverPort,
        addresses: this.serverPort ? localAddresses(this.serverPort) : [],
        error: this.relayServer.error
      },
      inboundCount: this.relayServer.countClientsExcept(this.identity.userId),
      outbound,
      discovery: {
        running: Boolean(this.discoverySocket && this.discoveryPort),
        port: this.discoveryPort,
        error: this.discoveryError,
        peers: [...this.discoveredPeers.values()].map((peer) => ({
          ...peer,
          connected: this.relayServer.hasUser(peer.userId) ||
            [...this.outbound.values()].some((socket) =>
              isOpen(socket) && socket.meta?.peerUserId === peer.userId
            )
        }))
      },
      remotePetCount: this.remoteRoutes.size
    };
  }

  emitStatus() {
    this.emit('status', this.status());
  }

  async shutdown() {
    await this.stopAutomaticNetworking('app-quit');
  }
}

module.exports = {
  PetNetworkManager,
  PetRelayServer,
  PROTOCOL_VERSION,
  NETWORK_PORT,
  DISCOVERY_PORT,
  DISCOVERY_TYPE,
  ALLOWED_GAME_EVENTS,
  BASE_POSES,
  normalizeUrl,
  isDisplayableLanAddress
};
