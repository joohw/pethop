const { EventEmitter } = require('node:events');
const os = require('node:os');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { WebSocket, WebSocketServer } = require('ws');
const { MAX_NETWORK_ASSET_BYTES, validCdnAsset } = require('./pet-asset-reference');
const {
  PET_PACKAGE_FORMAT_VERSION,
  PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest,
  normalizePetStates
} = require('./pet-state-profile');

const PROTOCOL_VERSION = 21;
const NETWORK_PORT = 17654;
const DISCOVERY_PORT = 17655;
const DISCOVERY_GROUP = '239.255.176.54';
const DISCOVERY_TYPE = 'pethop.discovery';
const DISCOVERY_VERSION = 1;
const DISCOVERY_INTERVAL_MS = 2500;
const DISCOVERY_STALE_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 8000;
const HEARTBEAT_TIMEOUT_MS = 20000;
const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15000;
const RELAY_STATE_FLUSH_INTERVAL_MS = 50;
const SOCKET_HIGH_WATER_MARK_BYTES = 512 * 1024;
const SOCKET_BACKPRESSURE_TIMEOUT_MS = 10 * 1000;
const MAX_WEBSOCKET_PAYLOAD_BYTES = 14 * 1024 * 1024;
const WEBSOCKET_COMPRESSION = Object.freeze({
  threshold: 1024,
  clientNoContextTakeover: true,
  serverNoContextTakeover: true
});
const MAX_ASSET_DATA_URL_LENGTH = Math.ceil(MAX_NETWORK_ASSET_BYTES / 3) * 4 + 64;
const ALLOWED_INTERACTIONS = new Set(['punch', 'heart', 'grab', 'slingshot']);
const ALLOWED_GAME_EVENTS = new Set([
  'session.start',
  'session.join',
  'session.end',
  'input',
  'authority.frame',
  'authority.change',
  'checkpoint',
  'scene.event'
]);
const SCENE_FIXED_HZ = 120;
const MAX_SCENE_EVENT_LOG = 256;
const MAX_GAME_EVENT_PAYLOAD_BYTES = 64 * 1024;
const MAX_GAME_EVENT_BYTES = 72 * 1024;
const MAX_INTERACTION_EVENT_BYTES = 4 * 1024;
const MAX_PERSISTED_PET_STATE_BYTES = 8 * 1024;
const INCOMPATIBLE_PROTOCOL_ERROR =
  '通信协议不兼容，请将两端 PetHop 更新到支持相同通信协议的版本';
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
const BASE_POSES = new Set([
  'idle', 'walk', 'run', 'jump', 'hit', 'dizzy', 'sleep', 'interact'
]);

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

function serializedByteLength(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return Infinity;
  }
}

function isFiniteNumeric(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value));
}

function isFiniteNumericOrEmpty(value) {
  return value === undefined || value === null || value === '' || isFiniteNumeric(value);
}

function validPetId(value) {
  return typeof value === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}

function validOwnerId(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 100;
}

function normalizeDisplayName(value, fallback = '远程用户') {
  if (typeof value !== 'string') return fallback;
  const displayName = value.trim().slice(0, 40);
  return displayName || fallback;
}

function validAsset(asset) {
  if (!asset || typeof asset.hash !== 'string' ||
      (asset.profile && !validProfile(asset.profile))) return false;
  const inline = typeof asset.dataUrl === 'string' &&
    /^data:(?:image\/(?:png|jpeg|webp)|application\/zip);base64,/i.test(asset.dataUrl) &&
    asset.dataUrl.length <= MAX_ASSET_DATA_URL_LENGTH;
  return inline || validCdnAsset(asset);
}

function validProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  let serializedLength;
  try {
    serializedLength = JSON.stringify(profile).length;
  } catch {
    return false;
  }
  const formatVersion = Number(profile.formatVersion);
  if (serializedLength > 64 * 1024 ||
      ![3, PREVIOUS_PET_PACKAGE_FORMAT_VERSION, PET_PACKAGE_FORMAT_VERSION]
        .includes(formatVersion) ||
      typeof profile.id !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id) ||
      typeof profile.name !== 'string' || profile.defaultAnimation !== 'idle') return false;
  if (isDirectoryPetFormat(formatVersion)) {
    try {
      normalizeDirectoryPetManifest(profile);
      return true;
    } catch {
      return false;
    }
  }
  if (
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
  try {
    normalizePetStates(profile.states, profile.animations, formatVersion);
    return true;
  } catch {
    return false;
  }
}

function validPet(pet) {
  return pet && typeof pet === 'object' &&
    typeof pet.petId === 'string' &&
    typeof pet.ownerId === 'string' &&
    typeof pet.state === 'string' &&
    validAssetReference(pet.assetHash) &&
    isFiniteNumeric(pet.seq) &&
    pet.space && typeof pet.space === 'object' &&
    isFiniteNumeric(pet.space.u) &&
    isFiniteNumeric(pet.space.v);
}

function validPose(pose) {
  return pose && typeof pose === 'object' &&
    typeof pose.petId === 'string' &&
    typeof pose.ownerId === 'string' &&
    validAssetReference(pose.assetHash) &&
    isFiniteNumeric(pose.seq) &&
    typeof pose.sceneId === 'string' &&
    /^[a-z][a-z0-9-]{0,39}$/.test(pose.sceneId) &&
    typeof pose.sessionId === 'string' &&
    pose.sessionId.length > 0 &&
    pose.sessionId.length <= 100 &&
    typeof pose.scenePose === 'string' &&
    /^[a-z][a-z0-9-]{0,63}$/.test(pose.scenePose) &&
    BASE_POSES.has(pose.basePose) &&
    (pose.state === undefined || pose.state === 'playing') &&
    pose.space === undefined &&
    pose.sceneSpace === undefined &&
    pose.transform &&
    typeof pose.transform === 'object' &&
    isFiniteNumeric(pose.transform.x) &&
    isFiniteNumeric(pose.transform.y) &&
    isFiniteNumeric(pose.transform.vx) &&
    isFiniteNumeric(pose.transform.vy) &&
    isFiniteNumeric(pose.transform.rotation) &&
    isFiniteNumeric(pose.transform.direction) &&
    (Number(pose.transform.direction) === -1 || Number(pose.transform.direction) === 1) &&
    isFiniteNumeric(pose.transform.width) &&
    Number(pose.transform.width) > 0 && Number(pose.transform.width) <= 512 &&
    isFiniteNumeric(pose.transform.height) &&
    Number(pose.transform.height) > 0 && Number(pose.transform.height) <= 512 &&
    isFiniteNumeric(pose.transform.scaleX) &&
    Math.abs(Number(pose.transform.scaleX)) > 0 &&
    Math.abs(Number(pose.transform.scaleX)) <= 8 &&
    isFiniteNumeric(pose.transform.scaleY) &&
    Math.abs(Number(pose.transform.scaleY)) > 0 &&
    Math.abs(Number(pose.transform.scaleY)) <= 8 &&
    isFiniteNumeric(pose.transform.opacity) &&
    Number(pose.transform.opacity) >= 0 &&
    Number(pose.transform.opacity) <= 1;
}

function validAssetReference(assetHash) {
  return assetHash === undefined ||
    (typeof assetHash === 'string' && assetHash.length > 0 && assetHash.length <= 128);
}

function validInteraction(event) {
  if (!event || typeof event.eventId !== 'string' ||
    event.eventId.length < 1 || event.eventId.length > 100 ||
    serializedByteLength(event) > MAX_INTERACTION_EVENT_BYTES ||
    !ALLOWED_INTERACTIONS.has(event.action) ||
    !validPetId(event.targetPetId) ||
    !validPetId(event.actorPetId) ||
    !validOwnerId(event.actorOwnerId)) return false;
  if (event.action !== 'grab' && event.action !== 'slingshot') return true;
  if (typeof event.grabId !== 'string' || event.grabId.length < 1 ||
      event.grabId.length > 100 ||
      !['start', 'change', 'stop'].includes(event.phase)) return false;
  return event.space &&
    typeof event.space === 'object' &&
    isFiniteNumeric(event.space.u) &&
    Number(event.space.u) >= 0 && Number(event.space.u) <= 1 &&
    isFiniteNumeric(event.space.v) &&
    Number(event.space.v) >= 0 && Number(event.space.v) <= 1;
}

function canonicalInteraction(event) {
  return {
    eventId: event.eventId,
    action: event.action,
    targetPetId: event.targetPetId,
    actorPetId: event.actorPetId,
    actorOwnerId: event.actorOwnerId,
    ...(isFiniteNumeric(event.sentAt) ? { sentAt: Number(event.sentAt) } : {}),
    ...(event.action === 'grab' || event.action === 'slingshot'
      ? {
          grabId: event.grabId,
          phase: event.phase,
          space: { u: Number(event.space.u), v: Number(event.space.v) }
        }
      : {})
  };
}

function validGameEvent(event) {
  return event && typeof event === 'object' &&
    typeof event.eventId === 'string' &&
    event.eventId.length > 0 &&
    event.eventId.length <= 100 &&
    serializedByteLength(event) <= MAX_GAME_EVENT_BYTES &&
    /^[a-z][a-z0-9-]{0,39}$/.test(event.gameId) &&
    typeof event.sessionId === 'string' &&
    event.sessionId.length > 0 &&
    event.sessionId.length <= 100 &&
    isFiniteNumeric(event.seq) &&
    Number.isInteger(Number(event.seq)) &&
    Number(event.seq) > 0 &&
    ALLOWED_GAME_EVENTS.has(event.kind) &&
    validPetId(event.actorPetId) &&
    validOwnerId(event.actorOwnerId) &&
    event.payload && (
      typeof event.payload === 'object' &&
      !Array.isArray(event.payload) &&
      serializedByteLength(event.payload) <= MAX_GAME_EVENT_PAYLOAD_BYTES
    ) && validGameEventPayload(event.kind, event.payload);
}

function validAuthorityEnvelope(payload) {
  return isFiniteNumeric(payload.authorityEpoch) &&
    Number.isInteger(Number(payload.authorityEpoch)) &&
    Number(payload.authorityEpoch) > 0 &&
    validPetId(payload.authorityPetId);
}

function validSceneCollider(collider) {
  if (collider === undefined) return true;
  if (!collider || typeof collider !== 'object' || Array.isArray(collider)) return false;
  if (collider.type === 'polygon') {
    return Array.isArray(collider.points) &&
      collider.points.length >= 3 && collider.points.length <= 16 &&
      collider.points.every((point) =>
        point && isFiniteNumeric(point.x) && isFiniteNumeric(point.y) &&
        Math.abs(Number(point.x)) <= 1000000 && Math.abs(Number(point.y)) <= 1000000
      );
  }
  return isFiniteNumeric(collider.radiusX) && Number(collider.radiusX) > 0 &&
    Number(collider.radiusX) <= 1000000 &&
    isFiniteNumeric(collider.radiusY) && Number(collider.radiusY) > 0 &&
    Number(collider.radiusY) <= 1000000 &&
    isFiniteNumericOrEmpty(collider.offsetX) &&
    Math.abs(Number(collider.offsetX || 0)) <= 1000000 &&
    isFiniteNumericOrEmpty(collider.offsetY) &&
    Math.abs(Number(collider.offsetY || 0)) <= 1000000;
}

function validAuthorityActor(actor) {
  const transform = actor?.pose?.transform;
  return actor && typeof actor === 'object' &&
    validPetId(actor.petId) &&
    (actor.ownerId === null || actor.ownerId === undefined ||
      validOwnerId(actor.ownerId)) &&
    isFiniteNumeric(actor.ackClientSeq) &&
    Number.isInteger(Number(actor.ackClientSeq)) && Number(actor.ackClientSeq) >= 0 &&
    actor.state && typeof actor.state === 'object' && !Array.isArray(actor.state) &&
    actor.pose && typeof actor.pose === 'object' && !Array.isArray(actor.pose) &&
    typeof actor.pose.scenePose === 'string' && actor.pose.scenePose.length <= 100 &&
    typeof actor.pose.basePose === 'string' && actor.pose.basePose.length <= 100 &&
    validSceneCollider(actor.pose.collider) &&
    transform && typeof transform === 'object' && !Array.isArray(transform) &&
    [transform.x, transform.y, transform.vx, transform.vy, transform.rotation,
      transform.width, transform.height, transform.scaleX, transform.scaleY,
      transform.opacity].every(isFiniteNumeric);
}

function validGameEventPayload(kind, payload) {
  if (kind === 'session.start') {
    return isFiniteNumeric(payload.seed) &&
      Number.isInteger(Number(payload.seed)) &&
      isFiniteNumeric(payload.fixedHz) &&
      Number.isInteger(Number(payload.fixedHz)) &&
      Number(payload.fixedHz) === SCENE_FIXED_HZ &&
      payload.rules && typeof payload.rules === 'object' && !Array.isArray(payload.rules);
  }
  if (kind === 'session.join') return Object.keys(payload).length === 0;
  if (kind === 'session.end') {
    return typeof payload.reason === 'string' && payload.reason.length <= 100;
  }
  if (kind === 'input') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.clientSeq) &&
      Number.isInteger(Number(payload.clientSeq)) && Number(payload.clientSeq) > 0 &&
      isFiniteNumeric(payload.targetTick) &&
      Number.isInteger(Number(payload.targetTick)) && Number(payload.targetTick) >= 0 &&
      typeof payload.control === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(payload.control) &&
      ['trigger', 'start', 'stop', 'change'].includes(payload.phase) &&
      (payload.targetPetId === undefined || (
        typeof payload.targetPetId === 'string' &&
        payload.targetPetId.length > 0 && payload.targetPetId.length <= 100
      ));
  }
  if (kind === 'authority.change') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      Array.isArray(payload.participants) && payload.participants.length <= 16 &&
      payload.participants.every(validPetId);
  }
  if (kind === 'authority.frame') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      Array.isArray(payload.actors) && payload.actors.length <= 16 &&
      payload.actors.every(validAuthorityActor);
  }
  if (kind === 'checkpoint') {
    return validAuthorityEnvelope(payload) &&
      Number(payload.checkpointVersion) === 1 &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      payload.world && typeof payload.world === 'object' && !Array.isArray(payload.world) &&
      Array.isArray(payload.actors) && payload.actors.length <= 16 &&
      payload.actors.every(validAuthorityActor);
  }
  if (kind === 'scene.event') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      typeof payload.eventType === 'string' &&
      /^[a-z][a-z0-9.-]{0,63}$/.test(payload.eventType);
  }
  return false;
}

class PetRelayServer {
  constructor({
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    stateFlushIntervalMs = RELAY_STATE_FLUSH_INTERVAL_MS,
    socketHighWaterMarkBytes = SOCKET_HIGH_WATER_MARK_BYTES,
    socketBackpressureTimeoutMs = SOCKET_BACKPRESSURE_TIMEOUT_MS,
    maxMembers = Infinity
  } = {}) {
    if (maxMembers !== Infinity && (!Number.isInteger(maxMembers) || maxMembers < 1)) {
      throw new Error('maxMembers must be a positive integer or Infinity');
    }
    this.server = null;
    this.port = null;
    this.error = null;
    this.clients = new Set();
    this.pets = new Map();
    this.poses = new Map();
    this.assets = new Map();
    this.activeGameSessions = new Map();
    this.activeSceneStates = new Map();
    this.gameAuthorities = new Map();
    this.gameSessionMembers = new Map();
    this.sceneEventLogs = new Map();
    this.gameSessionParticipants = new Map();
    this.gameSessionSequences = new Map();
    this.pendingSnapshots = new Map();
    this.pendingPoses = new Map();
    this.stateFrameSequence = 0;
    this.stateFlushTimer = null;
    this.onStatus = () => {};
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.stateFlushIntervalMs = stateFlushIntervalMs;
    this.socketHighWaterMarkBytes = socketHighWaterMarkBytes;
    this.socketBackpressureTimeoutMs = socketBackpressureTimeoutMs;
    this.maxMembers = maxMembers;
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

  dispose(reason = 'server-stop') {
    if (this.stateFlushTimer) clearInterval(this.stateFlushTimer);
    this.stateFlushTimer = null;
    for (const socket of this.clients) socket.close(1001, reason);
    this.clients.clear();
    this.pets.clear();
    this.poses.clear();
    this.assets.clear();
    this.activeGameSessions.clear();
    this.activeSceneStates.clear();
    this.gameAuthorities.clear();
    this.gameSessionMembers.clear();
    this.sceneEventLogs.clear();
    this.gameSessionParticipants.clear();
    this.gameSessionSequences.clear();
    this.pendingSnapshots.clear();
    this.pendingPoses.clear();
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
        maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
        perMessageDeflate: WEBSOCKET_COMPRESSION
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
    socket.on('message', (data, isBinary) => this.handleMessage(socket, data, { isBinary }));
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
          this.removeGameParticipant(petId);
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

  handleMessage(socket, raw, { isBinary = false } = {}) {
    this.performance.receivedMessages += 1;
    this.performance.receivedBytes += Buffer.isBuffer(raw)
      ? raw.length
      : Buffer.byteLength(String(raw));
    if (isBinary) {
      socket.close(1003, 'text-json-required');
      return;
    }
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
      this.broadcast({ type: 'pet.interaction', event: canonicalInteraction(event) }, socket);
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
        !validOwnerId(message.userId) ||
        !validPetId(message.petId)) {
      socket.close(1008, 'invalid-hello');
      return;
    }
    if (!this.hasMember(message.petId) && this.memberCount() >= this.maxMembers) {
      socket.close(1008, 'room-full');
      return;
    }
    socket.meta = {
      ...socket.meta,
      authenticated: true,
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName)
    };
    for (const client of this.clients) {
      if (client !== socket && isOpen(client) && client.meta?.authenticated &&
          client.meta.petId === message.petId) {
        client.close(1008, 'connection-replaced');
      }
    }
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
    for (const events of this.sceneEventLogs.values()) {
      for (const event of events) this.send(socket, { type: 'game.event', event });
    }
    this.onStatus();
  }

  acceptSnapshot(socket, pet) {
    if (!validPet(pet) ||
        serializedByteLength(stripAsset(pet)) > MAX_PERSISTED_PET_STATE_BYTES ||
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
      if (pendingPose) {
        pendingPose.message.pose = pendingPose.message.pose.asset
          ? this.withAsset({ ...pendingPose.message.pose, assetHash })
          : { ...pendingPose.message.pose, assetHash };
      }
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
        serializedByteLength(stripAsset(pose)) > MAX_PERSISTED_PET_STATE_BYTES ||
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
    const snapshots = [];
    const poses = [];
    for (const entry of pending) {
      const state = entry.message.pet || entry.message.pose;
      if (state?.asset) {
        this.broadcast(entry.message, entry.except);
      } else if (entry.message.pet) {
        snapshots.push(entry.message.pet);
      } else if (entry.message.pose) {
        poses.push(entry.message.pose);
      }
    }
    if (snapshots.length > 0 || poses.length > 0) {
      this.broadcast({
        type: 'room.frame',
        seq: ++this.stateFrameSequence,
        snapshots,
        poses
      }, null, { droppable: true });
    }
    return pending.length;
  }

  withAsset(value) {
    const asset = this.assets.get(value.petId);
    return asset ? { ...value, assetHash: asset.hash, asset } : value;
  }

  acceptGameEvent(socket, event) {
    if (!validGameEvent(event)) return false;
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
        if (conflictSocket) this.sendSceneRecovery(conflictSocket, event.gameId);
        return false;
      }
      const canonical = {
        ...event,
        payload: {
          ...event.payload,
          authorityPetId: event.actorPetId,
          authorityEpoch: 1
        }
      };
      this.activeGameSessions.set(event.gameId, canonical);
      this.activeSceneStates.delete(event.gameId);
      this.sceneEventLogs.set(event.gameId, []);
      this.gameSessionParticipants.set(event.gameId, new Set([event.actorPetId]));
      this.gameSessionMembers.set(event.gameId, new Map([[
        event.actorPetId,
        { ownerId: event.actorOwnerId, joinedAt: Date.now() }
      ]]));
      this.gameAuthorities.set(event.gameId, {
        petId: event.actorPetId,
        ownerId: event.actorOwnerId,
        epoch: 1,
        latestTick: 0,
        awaitingCheckpoint: false
      });
      this.gameSessionSequences.set(
        event.gameId,
        new Map([[event.actorPetId, Number(event.seq)]])
      );
      this.broadcast({ type: 'game.event', event: canonical }, except);
      return true;
    }

    if (!active || active.sessionId !== event.sessionId) {
      if (event.kind === 'session.join' && conflictSocket) {
        if (active) this.sendSceneRecovery(conflictSocket, event.gameId);
      }
      return false;
    }

    if (event.kind === 'session.join') {
      if (!this.acceptGameEventSequence(event)) return false;
      this.gameSessionParticipants.get(event.gameId)?.add(event.actorPetId);
      this.gameSessionMembers.get(event.gameId)?.set(event.actorPetId, {
        ownerId: event.actorOwnerId,
        joinedAt: Date.now()
      });
      this.broadcast({ type: 'game.event', event }, except);
      if (conflictSocket) this.sendSceneRecovery(conflictSocket, event.gameId, {
        includeSession: false
      });
      return true;
    }

    const participants = this.gameSessionParticipants.get(event.gameId);
    if (!participants?.has(event.actorPetId)) return false;

    if (event.kind === 'session.end') {
      if (!this.acceptGameEventSequence(event)) return false;
      participants.delete(event.actorPetId);
      this.gameSessionMembers.get(event.gameId)?.delete(event.actorPetId);
      this.gameSessionSequences.get(event.gameId)?.delete(event.actorPetId);
      this.clearScenePoses(event.gameId, event.sessionId, event.actorPetId);
      const outgoing = participants.size === 0
        ? {
            ...event,
            eventId: crypto.randomUUID(),
            payload: { ...event.payload, sessionClosed: true }
          }
        : event;
      this.broadcast({ type: 'game.event', event: outgoing }, except);
      if (participants.size === 0 && conflictSocket) {
        this.send(conflictSocket, { type: 'game.event', event: outgoing });
      }
      if (participants.size === 0) {
        this.clearGameSession(event.gameId);
      } else if (this.gameAuthorities.get(event.gameId)?.petId === event.actorPetId) {
        this.migrateGameAuthority(event.gameId, event.actorPetId);
      }
      return true;
    }

    if (event.kind === 'authority.change') return false;
    const authority = this.gameAuthorities.get(event.gameId);
    if (!authority ||
        Number(event.payload.authorityEpoch) !== authority.epoch ||
        event.payload.authorityPetId !== authority.petId) return false;

    if (event.kind === 'authority.frame' ||
        event.kind === 'checkpoint' ||
        event.kind === 'scene.event') {
      if (event.actorPetId !== authority.petId) return false;
      const sceneTick = Number(event.payload.sceneTick);
      if (authority.awaitingCheckpoint && event.kind !== 'checkpoint') return false;
      if (!authority.awaitingCheckpoint && sceneTick < authority.latestTick) return false;
      if (!this.acceptGameEventSequence(event)) return false;
      authority.latestTick = sceneTick;
      if (event.kind === 'checkpoint') authority.awaitingCheckpoint = false;
    } else if (!this.acceptGameEventSequence(event)) {
      return false;
    }
    if (event.kind === 'checkpoint') {
      this.activeSceneStates.set(event.gameId, event);
      const checkpointTick = Number(event.payload.sceneTick);
      const log = this.sceneEventLogs.get(event.gameId) || [];
      this.sceneEventLogs.set(event.gameId, log.filter((item) =>
        this.gameEventTick(item) > checkpointTick
      ));
    } else if (event.kind === 'input' || event.kind === 'scene.event') {
      this.appendSceneEvent(event.gameId, event);
    }
    this.broadcast({ type: 'game.event', event }, except);
    return true;
  }

  gameEventTick(event) {
    return Number(event?.payload?.sceneTick ?? event?.payload?.targetTick ?? -1);
  }

  appendSceneEvent(gameId, event) {
    const log = this.sceneEventLogs.get(gameId) || [];
    log.push(event);
    if (log.length > MAX_SCENE_EVENT_LOG) {
      log.splice(0, log.length - MAX_SCENE_EVENT_LOG);
    }
    this.sceneEventLogs.set(gameId, log);
  }

  sendSceneRecovery(socket, gameId, { includeSession = true } = {}) {
    const session = this.activeGameSessions.get(gameId);
    if (!session) return false;
    if (includeSession) this.send(socket, { type: 'game.event', event: session });
    const checkpoint = this.activeSceneStates.get(gameId);
    if (checkpoint?.sessionId === session.sessionId) {
      this.send(socket, { type: 'game.event', event: checkpoint });
    }
    for (const event of this.sceneEventLogs.get(gameId) || []) {
      if (event.sessionId === session.sessionId) {
        this.send(socket, { type: 'game.event', event });
      }
    }
    return true;
  }

  clearGameSession(gameId) {
    const sessionId = this.activeGameSessions.get(gameId)?.sessionId;
    this.activeGameSessions.delete(gameId);
    this.activeSceneStates.delete(gameId);
    this.gameAuthorities.delete(gameId);
    this.gameSessionParticipants.delete(gameId);
    this.gameSessionMembers.delete(gameId);
    this.gameSessionSequences.delete(gameId);
    this.sceneEventLogs.delete(gameId);
    if (sessionId) this.clearScenePoses(gameId, sessionId);
  }

  clearScenePoses(gameId, sessionId, petId = null) {
    for (const [candidatePetId, pose] of this.poses) {
      if (pose.sceneId !== gameId || pose.sessionId !== sessionId) continue;
      if (petId && candidatePetId !== petId) continue;
      this.poses.delete(candidatePetId);
      this.pendingPoses.delete(candidatePetId);
    }
  }

  migrateGameAuthority(gameId, previousAuthorityPetId) {
    const session = this.activeGameSessions.get(gameId);
    const participants = this.gameSessionParticipants.get(gameId);
    const members = this.gameSessionMembers.get(gameId);
    const previous = this.gameAuthorities.get(gameId);
    const nextPetId = participants?.values().next().value;
    const nextMember = nextPetId ? members?.get(nextPetId) : null;
    if (!session || !nextPetId || !nextMember || !previous) return false;
    const epoch = previous.epoch + 1;
    const authority = {
      petId: nextPetId,
      ownerId: nextMember.ownerId,
      epoch,
      latestTick: previous.latestTick,
      awaitingCheckpoint: true
    };
    this.gameAuthorities.set(gameId, authority);
    const canonicalSession = {
      ...session,
      payload: {
        ...session.payload,
        authorityPetId: nextPetId,
        authorityEpoch: epoch,
        participants: [...participants]
      }
    };
    this.activeGameSessions.set(gameId, canonicalSession);
    this.activeSceneStates.delete(gameId);
    this.sceneEventLogs.set(gameId, []);
    const event = {
      eventId: crypto.randomUUID(),
      gameId,
      sessionId: session.sessionId,
      actorPetId: nextPetId,
      actorOwnerId: nextMember.ownerId,
      seq: (this.gameSessionSequences.get(gameId)?.get(nextPetId) || 0) + 1,
      sentAt: Date.now(),
      kind: 'authority.change',
      payload: {
        authorityPetId: nextPetId,
        authorityEpoch: epoch,
        previousAuthorityPetId,
        sceneTick: authority.latestTick,
        participants: [...participants]
      }
    };
    this.broadcast({ type: 'game.event', event });
    return true;
  }

  hasMember(petId) {
    return [...this.clients].some((client) =>
      client.meta?.authenticated && client.meta.petId === petId
    );
  }

  memberCount() {
    return new Set(
      [...this.clients]
        .filter((client) => client.meta?.authenticated && client.meta.petId)
        .map((client) => client.meta.petId)
    ).size;
  }

  removeGameParticipant(petId) {
    for (const [gameId, participants] of this.gameSessionParticipants) {
      if (!participants.has(petId)) continue;
      participants.delete(petId);
      const member = this.gameSessionMembers.get(gameId)?.get(petId);
      this.gameSessionMembers.get(gameId)?.delete(petId);
      const previousSequence = this.gameSessionSequences.get(gameId)?.get(petId) || 0;
      this.gameSessionSequences.get(gameId)?.delete(petId);
      const session = this.activeGameSessions.get(gameId);
      if (session && member) {
        const sessionClosed = participants.size === 0;
        this.broadcast({
          type: 'game.event',
          event: {
            eventId: crypto.randomUUID(),
            gameId,
            sessionId: session.sessionId,
            actorPetId: petId,
            actorOwnerId: member.ownerId,
            seq: previousSequence + 1,
            sentAt: Date.now(),
            kind: 'session.end',
            payload: {
              reason: 'disconnected',
              ...(sessionClosed ? { sessionClosed: true } : {})
            }
          }
        });
      }
      if (participants.size === 0) {
        this.clearGameSession(gameId);
      } else if (this.gameAuthorities.get(gameId)?.petId === petId) {
        this.migrateGameAuthority(gameId, petId);
      }
    }
  }

  acceptGameEventSequence(event) {
    const sequences = this.gameSessionSequences.get(event.gameId);
    if (!sequences) return false;
    const sequence = Number(event.seq);
    const previous = sequences.get(event.actorPetId) || 0;
    if (sequence <= previous) return false;
    sequences.set(event.actorPetId, sequence);
    return true;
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

  disconnectAllExcept(userId, reason = 'user-disconnect') {
    let disconnected = 0;
    for (const socket of this.clients) {
      if (!isOpen(socket) ||
          !socket.meta.authenticated ||
          socket.meta.userId === userId) continue;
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
      if (socket === except || !socket.meta?.authenticated) continue;
      if (this.sendSerialized(socket, encoded, options)) sent += 1;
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
    reconnectBaseDelayMs = RECONNECT_BASE_DELAY_MS,
    reconnectMaxDelayMs = RECONNECT_MAX_DELAY_MS
  }) {
    super();
    this.identity = identity;
    this.asset = asset;
    this.petnetAsset = null;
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
    this.remoteSession = null;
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
    this.cancelRemoteReconnect(reason);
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
        !Number.isInteger(message.protocolVersion) ||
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
    const compatible = message.protocolVersion === PROTOCOL_VERSION;
    const previous = this.discoveredPeers.get(message.userId);
    this.discoveredPeers.set(message.userId, {
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName, '局域网设备'),
      address,
      port: Number(message.port),
      url,
      protocolVersion: message.protocolVersion,
      compatible,
      lastSeenAt: Date.now()
    });
    if (!previous ||
        previous.url !== url ||
        previous.displayName !== this.discoveredPeers.get(message.userId).displayName ||
        previous.protocolVersion !== message.protocolVersion ||
        previous.compatible !== compatible) {
      this.emitStatus();
    }
    if (message.requestReply !== false) this.replyToDiscovery(rinfo);
    return true;
  }

  connectDiscoveredPeer(userId) {
    const peer = this.discoveredPeers.get(userId);
    if (!peer) throw new Error('该设备已离开局域网，请等待重新发现');
    if (peer.compatible === false) {
      throw new Error(
        `${INCOMPATIBLE_PROTOCOL_ERROR}（本机协议 v${PROTOCOL_VERSION}，对方协议 v${peer.protocolVersion}）`
      );
    }
    const alreadyInbound = this.relayServer.hasUser(peer.userId);
    if (alreadyInbound) return peer.url;
    return this.connectRemoteServer(peer.url, {
      metadata: { peerUserId: peer.userId },
      refreshUrl: () => this.discoveredPeers.get(peer.userId)?.url || peer.url
    });
  }

  connectRemoteServer(value, {
    networkMode = 'lan',
    metadata = {},
    refreshUrl = null
  } = {}) {
    const url = normalizeUrl(value);
    this.cancelRemoteReconnect('server-switch');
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
    const session = {
      stopped: false,
      url,
      networkMode,
      peerUserId: metadata.peerUserId || null,
      refreshUrl: typeof refreshUrl === 'function' ? refreshUrl : null,
      attempt: 0,
      timer: null,
      reconnecting: false,
      lastError: null
    };
    this.remoteSession = session;
    return this.connect(url, {
      gameServer: true,
      manual: true,
      networkMode,
      remoteSession: session,
      ...metadata
    });
  }

  connectPetnetServer(value, { refreshUrl = null } = {}) {
    return this.connectRemoteServer(value, {
      networkMode: 'petnet',
      refreshUrl
    });
  }

  async connectPetnetServerAndWait(value, { refreshUrl = null, timeoutMs = 12_000 } = {}) {
    const url = this.connectPetnetServer(value, { refreshUrl });
    try {
      await this.waitForOutboundOpen(url, timeoutMs);
      return url;
    } catch (error) {
      this.disconnectPetnetServer();
      if (/Unexpected server response:\s*404/i.test(error?.message || '')) {
        throw new Error('房间不存在');
      }
      throw error;
    }
  }

  disconnectPetnetServer() {
    const session = this.remoteSession;
    let disconnected = Boolean(session?.networkMode === 'petnet' && !session.stopped);
    if (session?.networkMode === 'petnet') this.cancelRemoteReconnect('user-disconnect');
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.networkMode !== 'petnet') continue;
      socket.meta.intentionalClose = true;
      socket.lastError = null;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      this.outbound.delete(url);
      if (socket.readyState !== WebSocket.CLOSING && socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'user-disconnect');
      }
      disconnected = true;
    }
    this.emitStatus();
    return disconnected;
  }

  cancelRemoteReconnect(reason = 'user-disconnect') {
    const session = this.remoteSession;
    if (!session) return false;
    session.stopped = true;
    session.lastError = null;
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    session.reconnecting = false;
    if (this.remoteSession === session) this.remoteSession = null;
    return true;
  }

  scheduleRemoteReconnect(session, error) {
    if (!session || session.stopped || this.remoteSession !== session || session.timer) return false;
    session.reconnecting = true;
    session.lastError = error?.message || String(error || '连接已断开');
    const delay = Math.min(
      this.reconnectBaseDelayMs * (2 ** Math.min(session.attempt, 4)),
      this.reconnectMaxDelayMs
    );
    session.attempt += 1;
    session.timer = setTimeout(async () => {
      session.timer = null;
      if (session.stopped || this.remoteSession !== session) return;
      try {
        const refreshed = session.refreshUrl ? await session.refreshUrl() : session.url;
        if (session.stopped || this.remoteSession !== session) return;
        session.url = normalizeUrl(refreshed);
        this.gameServerUrl = session.url;
        this.connect(session.url, {
          gameServer: true,
          manual: true,
          networkMode: session.networkMode,
          peerUserId: session.peerUserId,
          remoteSession: session
        });
      } catch (reconnectError) {
        this.scheduleRemoteReconnect(session, reconnectError);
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
    const cancelledSession = this.remoteSession?.peerUserId === userId
      ? this.cancelRemoteReconnect('user-disconnect')
      : false;
    const outboundCount = this.closeOutboundPeer(userId, 'user-disconnect');
    const inboundCount = this.relayServer.disconnectUser(userId, 'user-disconnect');
    this.emitStatus();
    return cancelledSession || outboundCount + inboundCount > 0;
  }

  hasActiveRoomConnection() {
    if (this.remoteSession && !this.remoteSession.stopped) return true;
    if (this.relayServer.countClientsExcept(this.identity.userId) > 0) return true;
    return [...this.outbound.values()].some((socket) =>
      !socket.meta?.localRelay &&
      (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)
    );
  }

  disconnectActiveRoom() {
    let disconnected = this.disconnectPetnetServer();
    disconnected = this.cancelRemoteReconnect('user-disconnect') || disconnected;
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.localRelay) continue;
      socket.meta.intentionalClose = true;
      socket.lastError = null;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      this.outbound.delete(url);
      if (socket.readyState !== WebSocket.CLOSING && socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'user-disconnect');
      }
      disconnected = true;
    }
    if (this.relayServer.disconnectAllExcept(this.identity.userId, 'user-disconnect') > 0) {
      disconnected = true;
    }
    this.emitStatus();
    return disconnected;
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
    if (existing && (existing.readyState === WebSocket.CONNECTING ||
        existing.readyState === WebSocket.OPEN)) {
      if (metadata.peerUserId) existing.meta.peerUserId = metadata.peerUserId;
      if (metadata.networkMode) existing.meta.networkMode = metadata.networkMode;
      if (metadata.remoteSession) existing.meta.remoteSession = metadata.remoteSession;
      return url;
    }
    if (existing) this.outbound.delete(url);

    const socket = new WebSocket(url, {
      maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
      perMessageDeflate: WEBSOCKET_COMPRESSION
    });
    socket.meta = {
      url,
      peerUserId: metadata.peerUserId || null,
      localRelay: Boolean(metadata.localRelay),
      manual: Boolean(metadata.manual),
      networkMode: metadata.networkMode || 'lan',
      remoteSession: metadata.remoteSession || null,
      intentionalClose: false,
      heartbeat: null,
      lastRoomFrameSeq: 0
    };
    this.outbound.set(url, socket);
    socket.on('open', () => {
      this.startOutboundHeartbeat(socket);
      if (socket.meta.remoteSession) {
        socket.meta.remoteSession.attempt = 0;
        socket.meta.remoteSession.reconnecting = false;
        socket.meta.remoteSession.lastError = null;
        socket.meta.remoteSession.url = url;
      }
      const socketAsset = this.assetForSocket(socket);
      this.send(socket, {
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        userId: this.identity.userId,
        petId: this.identity.petId,
        displayName: this.identity.displayName,
        ...(socketAsset ? { asset: socketAsset } : {})
      });
      if (this.localSnapshot) {
        this.send(socket, this.messageForSocket(socket, {
          type: 'pet.snapshot',
          pet: {
            ...this.withLocalIdentity(this.localSnapshot),
            ...(this.asset ? { asset: this.asset } : {})
          }
        }));
      }
      if (this.localPose) {
        this.send(socket, this.messageForSocket(socket, {
          type: 'pet.pose',
          pose: this.localPose
        }));
      }
      if (socket === this.gameServerSocket()) {
        for (const event of this.activeGameSessions.values()) {
          this.send(socket, { type: 'game.event', event });
        }
      }
      this.emitStatus();
    });
    socket.on('message', (data, isBinary) => {
      if (!isBinary) this.handleOutboundMessage(socket, data);
    });
    socket.on('close', (code, reason) => {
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
      const session = socket.meta.remoteSession;
      if (session && !socket.meta.intentionalClose) {
        const closeReason = Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '');
        if (code === 1008 && closeReason === 'invalid-hello') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = INCOMPATIBLE_PROTOCOL_ERROR;
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else if (session.networkMode === 'petnet' && code === 1008 && closeReason === 'room-full') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = '房间已满（最多 16 人）';
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else if (code === 1008 && closeReason === 'connection-replaced') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = '此宠物已在另一条连接中上线';
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else {
          this.scheduleRemoteReconnect(session, new Error(socket.lastError || '连接意外断开'));
        }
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
    const cancelledSession = this.remoteSession?.url === url
      ? this.cancelRemoteReconnect('user-disconnect')
      : false;
    if (!socket) {
      if (cancelledSession) this.emitStatus();
      return cancelledSession;
    }
    socket.meta.intentionalClose = true;
    socket.close(1000, 'user-disconnect');
    return true;
  }

  closeOutboundPeer(userId, reason) {
    if (this.remoteSession?.peerUserId === userId) this.cancelRemoteReconnect(reason);
    let disconnected = 0;
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.localRelay || socket.meta?.peerUserId !== userId) continue;
      socket.meta.intentionalClose = true;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, reason);
      }
      disconnected += 1;
    }
    return disconnected;
  }

  handleOutboundMessage(socket, raw) {
    const message = this.parseMessage(raw);
    if (!message) return;
    if (message.type === 'room.frame') {
      if (!this.validRoomFrame(message) ||
          message.seq <= Number(socket.meta.lastRoomFrameSeq || 0)) return;
      socket.meta.lastRoomFrameSeq = message.seq;
      let remoteAdded = false;
      for (const pet of message.snapshots) {
        if (this.validPet(pet)) remoteAdded = this.acceptRemoteSnapshot(socket, pet) || remoteAdded;
      }
      for (const pose of message.poses) {
        if (this.validPose(pose)) remoteAdded = this.acceptRemotePose(socket, pose) || remoteAdded;
      }
      if (remoteAdded) this.emitStatus();
    } else if (message.type === 'pet.snapshot' && this.validPet(message.pet)) {
      if (this.acceptRemoteSnapshot(socket, message.pet)) this.emitStatus();
    } else if (message.type === 'pet.pose' && this.validPose(message.pose)) {
      if (this.acceptRemotePose(socket, message.pose)) this.emitStatus();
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

  validRoomFrame(message) {
    return message && Number.isSafeInteger(message.seq) && message.seq > 0 &&
      Array.isArray(message.snapshots) && message.snapshots.length <= 256 &&
      Array.isArray(message.poses) && message.poses.length <= 256;
  }

  acceptRemoteSnapshot(socket, pet) {
    if (pet.ownerId === this.identity.userId) return false;
    const isNewRemote = !this.remoteRoutes.has(pet.petId);
    this.remoteRoutes.set(pet.petId, {
      kind: 'outbound',
      socket,
      url: socket.meta.url
    });
    this.emit('remote-pet-snapshot', pet);
    return isNewRemote;
  }

  acceptRemotePose(socket, pose) {
    if (pose.ownerId === this.identity.userId) return false;
    const isNewRemote = !this.remoteRoutes.has(pose.petId);
    this.remoteRoutes.set(pose.petId, {
      kind: 'outbound',
      socket,
      url: socket.meta.url
    });
    this.emit('remote-pet-pose', pose);
    return isNewRemote;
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

  clearLocalPose() {
    if (!this.localPose) return false;
    this.localPose = null;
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

  setPetnetAsset(asset) {
    if (!validCdnAsset(asset) || asset.hash !== this.asset?.hash ||
        (asset.profile && !validProfile(asset.profile))) return false;
    this.petnetAsset = asset;
    if (!this.localSnapshot) return true;
    const message = {
      type: 'pet.snapshot',
      pet: { ...this.withLocalIdentity(this.localSnapshot), asset }
    };
    for (const socket of this.outbound.values()) {
      if (socket.meta?.networkMode === 'petnet') this.send(socket, message);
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

  sendInteraction(targetPetId, action, payload = {}) {
    if (!ALLOWED_INTERACTIONS.has(action) || typeof targetPetId !== 'string') return false;
    const event = {
      eventId: crypto.randomUUID(),
      action,
      targetPetId,
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now(),
      ...(action === 'grab' || action === 'slingshot'
        ? {
            grabId: payload?.grabId,
            phase: payload?.phase,
            space: payload?.space
          }
        : {})
    };
    if (!this.validInteraction(event)) return false;
    this.seenInteractions.add(event.eventId);
    for (const socket of this.outbound.values()) {
      this.send(socket, { type: 'pet.interaction', event });
    }
    this.emit('pet-interaction', event);
    this.trimSeenInteractions();
    return true;
  }

  sendGameEvent(gameEvent) {
    const payload = gameEvent?.payload && typeof gameEvent.payload === 'object'
      ? { ...gameEvent.payload }
      : gameEvent?.payload;
    if (payload?.authorityPetId === 'local') {
      payload.authorityPetId = this.identity.petId;
    }
    const event = {
      ...gameEvent,
      payload,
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
    } else if (event.kind === 'authority.change') {
      const active = this.activeGameSessions.get(event.gameId);
      if (active?.sessionId === event.sessionId) {
        this.activeGameSessions.set(event.gameId, {
          ...active,
          payload: {
            ...active.payload,
            authorityPetId: event.payload.authorityPetId,
            authorityEpoch: event.payload.authorityEpoch
          }
        });
      }
    } else if (event.kind === 'checkpoint') {
      const active = this.activeGameSessions.get(event.gameId);
      if (active?.sessionId === event.sessionId) {
        this.activeSceneStates.set(event.gameId, event);
      }
    } else if (event.kind === 'session.end' && event.payload?.sessionClosed) {
      this.activeGameSessions.delete(event.gameId);
      this.activeSceneStates.delete(event.gameId);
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
    let sent = 0;
    for (const socket of this.outbound.values()) {
      let encoded;
      try {
        encoded = JSON.stringify(this.messageForSocket(socket, message));
      } catch {
        continue;
      }
      if (this.sendSerialized(socket, encoded, options)) sent += 1;
    }
    return sent;
  }

  assetForSocket(socket) {
    return socket.meta?.networkMode === 'petnet' ? this.petnetAsset : this.asset;
  }

  messageForSocket(socket, message) {
    const valueKey = message?.type === 'pet.snapshot'
      ? 'pet'
      : message?.type === 'pet.pose'
        ? 'pose'
        : null;
    if (!valueKey || !message[valueKey]) return message;
    const value = { ...message[valueKey] };
    const isPetnet = socket.meta?.networkMode === 'petnet';
    const asset = this.assetForSocket(socket);

    if (isPetnet) {
      if (asset?.hash) value.assetHash = asset.hash;
      else delete value.assetHash;
    }
    if (valueKey === 'pet' && value.asset) {
      delete value.asset;
      if (asset) value.asset = asset;
    }
    return { ...message, [valueKey]: value };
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
        error: socket.lastError || socket.meta.remoteSession?.lastError || null,
        peerUserId: socket.meta?.peerUserId || null,
        manual: Boolean(socket.meta?.manual),
        networkMode: socket.meta?.networkMode || 'lan',
        reconnecting: Boolean(socket.meta?.remoteSession?.reconnecting)
      }));
    const reconnectSession = this.remoteSession;
    if (reconnectSession && (!reconnectSession.stopped || reconnectSession.lastError) &&
        !outbound.some((connection) => connection.networkMode === reconnectSession.networkMode)) {
      outbound.push({
        url: reconnectSession.url,
        state: reconnectSession.stopped ? 'CLOSED' : 'CONNECTING',
        error: reconnectSession.lastError,
        peerUserId: reconnectSession.peerUserId,
        manual: true,
        networkMode: reconnectSession.networkMode,
        reconnecting: !reconnectSession.stopped
      });
    }
    return {
      identity: { ...this.identity, protocolVersion: PROTOCOL_VERSION },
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
  MAX_WEBSOCKET_PAYLOAD_BYTES,
  NETWORK_PORT,
  DISCOVERY_PORT,
  DISCOVERY_TYPE,
  ALLOWED_GAME_EVENTS,
  BASE_POSES,
  MAX_GAME_EVENT_PAYLOAD_BYTES,
  MAX_GAME_EVENT_BYTES,
  MAX_INTERACTION_EVENT_BYTES,
  validInteraction,
  validGameEvent,
  normalizeUrl,
  isDisplayableLanAddress
};
