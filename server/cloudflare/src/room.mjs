import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto';
import { DurableObject } from 'cloudflare:workers';
import { RelayRoomCore, validManagedAsset } from './relay-room-core.mjs';
import {
  MAX_WEBSOCKET_PAYLOAD_BYTES,
  RELAY_STATE_FLUSH_INTERVAL_MS,
  parseWireMessage,
  validHelloIdentity,
  validPet,
  validPose,
  wireByteLength
} from './protocol.mjs';

const ROOM_ID_PATTERN = /^room_[A-Za-z0-9_-]{20,64}$/;
const MAX_PASSWORD_LENGTH = 128;
const EXTRA_CONNECTION_SLOTS = 4;
const HELLO_TIMEOUT_MS = 10_000;
const ASSET_CHECK_WINDOW_MS = 60_000;
const MAX_ASSET_CHECKS_PER_CONNECTION = 8;
const MAX_ASSET_CHECKS_PER_ROOM = 64;
const ASSET_EXISTENCE_CACHE_SIZE = 128;
const ASSET_EXISTS_CACHE_MS = 5 * 60_000;
const ASSET_MISSING_CACHE_MS = 30_000;
const STATE_CHECKPOINT_INTERVAL_MS = 2_000;
const SOCKET_HIGH_WATER_MARK_BYTES = 512 * 1024;
const SOCKET_HARD_LIMIT_BYTES = 2 * 1024 * 1024;

class SocketPolicyError extends Error {
  constructor(code, reason, cause = null) {
    super(reason, cause ? { cause } : undefined);
    this.code = code;
    this.reason = reason;
  }
}

function integerEnv(value, fallback, minimum = 0) {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum ? number : fallback;
}

function normalizePassword(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_PASSWORD_LENGTH) {
    return undefined;
  }
  return value;
}

function passwordRecord(password) {
  if (password === null) return null;
  const salt = randomBytes(16);
  return {
    salt: salt.toString('base64'),
    hash: scryptSync(password, salt, 32).toString('base64')
  };
}

function passwordMatches(password, record) {
  if (!record) return password === null;
  if (password === null) return false;
  const salt = Buffer.from(record.salt, 'base64');
  const expected = Buffer.from(record.hash, 'base64');
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function tokenHash(value) {
  return createHash('sha256').update(value).digest('base64');
}

function tokenMatches(value, expectedHash) {
  if (typeof value !== 'string') return false;
  const actual = Buffer.from(tokenHash(value));
  const expected = Buffer.from(String(expectedHash || ''));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function signValue(secret, value) {
  return createHmac('sha256', String(secret)).update(value).digest('base64url');
}

function issueConnectionTicket(secret, roomId, ttlMs, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    roomId,
    expiresAt: now + ttlMs,
    nonce: randomBytes(12).toString('base64url')
  })).toString('base64url');
  return `${payload}.${signValue(secret, payload)}`;
}

function validRoomToken(secret, roomId, candidate, now = Date.now()) {
  if (!ROOM_ID_PATTERN.test(roomId) || typeof candidate !== 'string') return false;
  const parts = candidate.split('.');
  if (parts.length !== 2) return false;
  const expected = Buffer.from(signValue(secret, parts[0]));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return payload.v === 1 &&
      payload.roomId === roomId &&
      Number.isFinite(payload.expiresAt) &&
      payload.expiresAt >= now;
  } catch {
    return false;
  }
}

function websocketPath(roomId, ticket = null) {
  const path = `/v1/rooms/${roomId}`;
  return ticket ? `${path}?ticket=${encodeURIComponent(ticket)}` : path;
}

function failed(status, error) {
  return { ok: false, status, error };
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.room = null;
    this.core = new RelayRoomCore();
    this.flushTimer = null;
    this.checkpointTimer = null;
    this.runtimeGeneration = 0;
    this.persistedRuntimeGeneration = 0;
    this.assetGeneration = 0;
    this.persistedAssetGeneration = 0;
    this.persistenceChain = Promise.resolve();
    this.messageChains = new Map();
    this.helloTimers = new Map();
    this.assetCheckWindows = new Map();
    this.roomAssetCheckWindow = { startedAt: Date.now(), count: 0 };
    this.assetExistenceCache = new Map();
    this.ready = Promise.resolve(ctx.blockConcurrencyWhile(async () => {
      const [room, runtime, assets] = await Promise.all([
        ctx.storage.get('room'),
        ctx.storage.get('runtime'),
        ctx.storage.get('assets')
      ]);
      this.room = room || null;
      const saved = runtime
        ? { ...runtime, ...(assets === undefined ? {} : { assets }) }
        : assets === undefined
          ? null
          : { v: 1, assets };
      this.core = new RelayRoomCore(saved);
      const assetsNeedMigration = assets === undefined &&
        Array.isArray(runtime?.assets) && runtime.assets.length > 0;
      if (this.room && assetsNeedMigration) {
        this.markRuntimeDirty({ assets: true });
        this.scheduleCheckpoint();
      }
      if (this.room && this.core.hasPendingState()) this.scheduleFlush();
      for (const socket of this.ctx.getWebSockets()) {
        this.scheduleHelloTimeout(socket, this.connection(socket).meta);
      }
    }));
  }

  settings() {
    return {
      connectionTicketTtlMs: integerEnv(this.env.CONNECTION_TICKET_TTL_MS, 300000, 1000),
      pendingRoomTtlMs: integerEnv(this.env.PENDING_ROOM_TTL_MS, 300000, 1),
      emptyRoomTtlMs: integerEnv(this.env.EMPTY_ROOM_TTL_MS, 180000, 0),
      maxMembers: integerEnv(this.env.MAX_ROOM_MEMBERS, 16, 1)
    };
  }

  async create(roomId, passwordValue) {
    await this.ready;
    if (this.room) return failed(409, 'room-exists');
    if (!ROOM_ID_PATTERN.test(roomId)) return failed(400, 'invalid-room-id');
    const password = normalizePassword(passwordValue);
    if (password === undefined) return failed(400, 'invalid-password');
    const now = Date.now();
    const ownerToken = randomBytes(32).toString('base64url');
    this.room = {
      v: 1,
      roomId,
      ownerTokenHash: tokenHash(ownerToken),
      password: passwordRecord(password),
      active: false,
      expiryKind: 'pending',
      expiresAt: now + this.settings().pendingRoomTtlMs
    };
    this.core = new RelayRoomCore();
    await this.persistAll();
    await this.ctx.storage.setAlarm(this.room.expiresAt);
    return {
      ok: true,
      value: {
        roomId,
        ownerToken,
        hasPassword: password !== null,
        ...this.core.roomStatus(this.connections(), this.settings().maxMembers),
        ...this.connectionDetails()
      }
    };
  }

  async describe() {
    await this.ready;
    if (!await this.ensureLive()) return failed(404, 'room-not-found');
    return {
      ok: true,
      value: {
        roomId: this.room.roomId,
        hasPassword: Boolean(this.room.password),
        ...this.core.roomStatus(this.connections(), this.settings().maxMembers)
      }
    };
  }

  async issueTicket(passwordValue) {
    await this.ready;
    if (!await this.ensureLive()) return failed(404, 'room-not-found');
    const password = normalizePassword(passwordValue);
    if (password === undefined) return failed(400, 'invalid-password');
    if (this.room.password && !passwordMatches(password, this.room.password)) {
      return failed(403, 'invalid-room-password');
    }
    return {
      ok: true,
      value: {
        roomId: this.room.roomId,
        hasPassword: Boolean(this.room.password),
        ...this.core.roomStatus(this.connections(), this.settings().maxMembers),
        ...this.connectionDetails()
      }
    };
  }

  async removePassword(ownerToken) {
    await this.ready;
    if (!await this.ensureLive()) return failed(404, 'room-not-found');
    if (!tokenMatches(ownerToken, this.room.ownerTokenHash)) {
      return failed(401, 'invalid-owner-token');
    }
    this.room.password = null;
    await this.persistRoom();
    return {
      ok: true,
      value: { ok: true, roomId: this.room.roomId, hasPassword: false }
    };
  }

  connectionDetails() {
    if (!this.room.password) {
      return { websocketPath: websocketPath(this.room.roomId) };
    }
    const ticket = issueConnectionTicket(
      this.env.ROOM_SECRET,
      this.room.roomId,
      this.settings().connectionTicketTtlMs
    );
    return {
      connectionTicket: ticket,
      websocketPath: websocketPath(this.room.roomId, ticket)
    };
  }

  async fetch(request) {
    await this.ready;
    if (!await this.ensureLive()) {
      return new Response(JSON.stringify({ error: 'room-not-found' }), {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      });
    }
    const url = new URL(request.url);
    const match = /^\/v1\/rooms\/([^/]+)$/.exec(url.pathname);
    const roomId = match ? decodeURIComponent(match[1]) : '';
    if (roomId !== this.room.roomId) return new Response('Not Found', { status: 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected websocket', { status: 426 });
    }
    if (this.room.password &&
        !validRoomToken(this.env.ROOM_SECRET, roomId, url.searchParams.get('ticket'))) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (this.connections().length >= this.settings().maxMembers + EXTRA_CONNECTION_SLOTS) {
      return new Response(JSON.stringify({ error: 'room-connection-limit' }), {
        status: 429,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const meta = {
      v: 1,
      connectionId: crypto.randomUUID(),
      connectedAt: Date.now(),
      authenticated: false,
      userId: null,
      petId: null,
      displayName: null
    };
    server.serializeAttachment(meta);
    this.ctx.acceptWebSocket(server);
    this.scheduleHelloTimeout(server, meta);
    this.room.active = true;
    this.room.expiryKind = null;
    this.room.expiresAt = null;
    await this.persistRoom();
    await this.ctx.storage.deleteAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, raw) {
    await this.ready;
    const connectionId = this.connection(socket).meta.connectionId;
    const previous = this.messageChains.get(connectionId) || Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(() => this.processWebSocketMessage(socket, raw));
    this.messageChains.set(connectionId, current);
    try {
      await current;
    } finally {
      if (this.messageChains.get(connectionId) === current) {
        this.messageChains.delete(connectionId);
      }
    }
  }

  async processWebSocketMessage(socket, raw) {
    if (typeof raw !== 'string') {
      socket.close(1003, 'text-json-required');
      return;
    }
    if (wireByteLength(raw) > MAX_WEBSOCKET_PAYLOAD_BYTES) {
      socket.close(1009, 'message-too-large');
      return;
    }
    const connection = this.connection(socket);
    let message;
    try {
      message = await this.withVerifiedAsset(raw, connection);
    } catch (error) {
      const policy = error instanceof SocketPolicyError
        ? error
        : new SocketPolicyError(1013, 'asset-verification-unavailable', error);
      console.warn('pethop-websocket-message-rejected', {
        connectionId: connection.meta.connectionId,
        reason: policy.reason,
        error: policy.cause instanceof Error ? policy.cause.message : undefined
      });
      socket.close(policy.code, policy.reason);
      return;
    }
    const result = this.core.handleMessage(connection, raw, this.io(), message);
    if (connection.meta.authenticated) {
      this.clearHelloTimeout(connection.meta.connectionId);
    }
    if (result.dirty) {
      this.markRuntimeDirty({ assets: Boolean(result.assetsDirty) });
    }
    if (result.persistNow || result.assetsDirty) {
      try {
        await this.persistRuntime(Boolean(result.assetsDirty));
      } catch (error) {
        this.scheduleCheckpoint();
        throw error;
      }
    }
    if (result.needsFlush) this.scheduleFlush();
    if (this.runtimeIsDirty()) this.scheduleCheckpoint();
  }

  async webSocketClose(socket) {
    await this.waitForSocketMessages(socket);
    await this.cleanupSocket(socket);
  }

  async webSocketError(socket) {
    await this.waitForSocketMessages(socket);
    await this.cleanupSocket(socket);
  }

  async waitForSocketMessages(socket) {
    const connectionId = this.connection(socket).meta.connectionId;
    await this.messageChains.get(connectionId)?.catch(() => {});
  }

  async cleanupSocket(socket) {
    await this.ready;
    const connection = this.connection(socket);
    this.clearHelloTimeout(connection.meta.connectionId);
    this.assetCheckWindows.delete(connection.meta.connectionId);
    const removedAsset = connection.meta.petId
      ? this.core.assets.has(connection.meta.petId)
      : false;
    const changed = this.core.removeConnection(connection, this.io(socket));
    if (changed) this.markRuntimeDirty({ assets: removedAsset });
    const openConnections = this.connections(socket);
    if (openConnections.length === 0 && this.room) {
      const ttl = this.settings().emptyRoomTtlMs;
      this.room.expiryKind = 'empty';
      this.room.expiresAt = Date.now() + ttl;
      if (changed) {
        await this.persistAll();
      } else {
        await this.persistRoom();
      }
      await this.ctx.storage.setAlarm(this.room.expiresAt);
    } else if (changed) {
      await this.persistRuntime(removedAsset);
    }
  }

  async alarm() {
    await this.ready;
    if (!this.room) return;
    const open = this.connections();
    if (open.length > 0) {
      this.room.active = true;
      this.room.expiryKind = null;
      this.room.expiresAt = null;
      await this.persistRoom();
      return;
    }
    if (Number(this.room.expiresAt) > Date.now()) {
      await this.ctx.storage.setAlarm(this.room.expiresAt);
      return;
    }
    this.clearStateTimers();
    await this.persistenceChain.catch(() => {});
    await this.ctx.storage.deleteAll();
    this.room = null;
    this.core = new RelayRoomCore();
    this.resetPersistenceGenerations();
  }

  async ensureLive() {
    if (!this.room) return false;
    if (this.room.expiresAt !== null &&
        Number(this.room.expiresAt) <= Date.now() &&
        this.connections().length === 0) {
      this.clearStateTimers();
      await this.persistenceChain.catch(() => {});
      await this.ctx.storage.deleteAll();
      this.room = null;
      this.core = new RelayRoomCore();
      this.resetPersistenceGenerations();
      return false;
    }
    return true;
  }

  connection(socket) {
    const stored = socket.deserializeAttachment();
    const meta = stored && typeof stored === 'object'
      ? stored
      : {
          v: 1,
          connectionId: crypto.randomUUID(),
          authenticated: false,
           userId: null,
           petId: null,
           displayName: null,
           connectedAt: Date.now()
         };
    return { socket, meta };
  }

  connections(exceptSocket = null) {
    return this.ctx.getWebSockets()
      .filter((socket) => socket !== exceptSocket && socket.readyState === 1)
      .map((socket) => this.connection(socket));
  }

  io(exceptSocket = null) {
    return {
      maxMembers: this.settings().maxMembers,
      now: () => Date.now(),
      randomUUID: () => crypto.randomUUID(),
      connections: () => this.connections(exceptSocket),
      persistMeta: (connection) => {
        connection.socket.serializeAttachment(connection.meta);
      },
      close: (connection, code, reason) => connection.socket.close(code, reason),
      send: (connection, message) => this.send(connection, message),
      broadcast: (message, exceptConnectionId = null, options = {}) =>
        this.broadcast(message, exceptConnectionId, options)
    };
  }

  scheduleHelloTimeout(socket, meta) {
    if (meta.authenticated || !meta.connectionId) return;
    this.clearHelloTimeout(meta.connectionId);
    const connectedAt = Number.isFinite(Number(meta.connectedAt))
      ? Number(meta.connectedAt)
      : Date.now();
    const delay = Math.max(0, connectedAt + HELLO_TIMEOUT_MS - Date.now());
    const timer = setTimeout(() => {
      this.helloTimers.delete(meta.connectionId);
      const current = socket.deserializeAttachment();
      if (!current?.authenticated && socket.readyState === 1) {
        socket.close(1008, 'hello-timeout');
      }
    }, delay);
    this.helloTimers.set(meta.connectionId, timer);
  }

  clearHelloTimeout(connectionId) {
    const timer = this.helloTimers.get(connectionId);
    if (timer) clearTimeout(timer);
    this.helloTimers.delete(connectionId);
  }

  consumeAssetCheck(connectionId) {
    const now = Date.now();
    let connectionWindow = this.assetCheckWindows.get(connectionId);
    if (!connectionWindow || now - connectionWindow.startedAt >= ASSET_CHECK_WINDOW_MS) {
      connectionWindow = { startedAt: now, count: 0 };
    }
    if (now - this.roomAssetCheckWindow.startedAt >= ASSET_CHECK_WINDOW_MS) {
      this.roomAssetCheckWindow = { startedAt: now, count: 0 };
    }
    if (connectionWindow.count >= MAX_ASSET_CHECKS_PER_CONNECTION ||
        this.roomAssetCheckWindow.count >= MAX_ASSET_CHECKS_PER_ROOM) return false;
    connectionWindow.count += 1;
    this.roomAssetCheckWindow.count += 1;
    this.assetCheckWindows.set(connectionId, connectionWindow);
    return true;
  }

  cachedAssetExistence(assetId) {
    const cached = this.assetExistenceCache.get(assetId);
    if (!cached || cached.expiresAt <= Date.now()) {
      this.assetExistenceCache.delete(assetId);
      return undefined;
    }
    return cached.exists;
  }

  cacheAssetExistence(assetId, exists) {
    if (!this.assetExistenceCache.has(assetId) &&
        this.assetExistenceCache.size >= ASSET_EXISTENCE_CACHE_SIZE) {
      this.assetExistenceCache.delete(this.assetExistenceCache.keys().next().value);
    }
    this.assetExistenceCache.set(assetId, {
      exists,
      expiresAt: Date.now() + (exists ? ASSET_EXISTS_CACHE_MS : ASSET_MISSING_CACHE_MS)
    });
  }

  async withVerifiedAsset(raw, connection) {
    const message = parseWireMessage(raw);
    if (!message) return null;
    if (message.type === 'hello' &&
        (connection.meta.authenticated || !validHelloIdentity(message))) return message;
    if (message.type === 'pet.snapshot' &&
        (!connection.meta.authenticated ||
          !validPet(message.pet) ||
          message.pet.ownerId !== connection.meta.userId ||
          message.pet.petId !== connection.meta.petId)) return message;
    if (message.type === 'pet.pose' &&
        (!connection.meta.authenticated ||
          !validPose(message.pose) ||
          message.pose.ownerId !== connection.meta.userId ||
          message.pose.petId !== connection.meta.petId)) return message;
    const asset = message.type === 'hello'
      ? message.asset
      : message.type === 'pet.snapshot'
        ? message.pet?.asset
        : message.type === 'pet.pose'
          ? message.pose?.asset
          : null;
    if (!validManagedAsset(asset)) return message;

    const petId = message.petId || message.pet?.petId || message.pose?.petId;
    const cached = this.core.assets.get(petId);
    let exists = cached?.hash === asset.hash && cached?.assetId === asset.assetId;
    if (!exists) exists = this.cachedAssetExistence(asset.assetId);
    if (exists === undefined) {
      if (!this.consumeAssetCheck(connection.meta.connectionId)) {
        throw new SocketPolicyError(1008, 'asset-check-rate-limit');
      }
      if (!this.env.PET_ASSETS) {
        throw new SocketPolicyError(1013, 'asset-verification-unavailable');
      }
      try {
        exists = Boolean(await this.env.PET_ASSETS.head(asset.assetId));
      } catch (error) {
        throw new SocketPolicyError(1013, 'asset-verification-unavailable', error);
      }
      this.cacheAssetExistence(asset.assetId, exists);
    }
    if (exists) return message;

    if (message.type === 'hello') {
      const { asset: _asset, ...withoutAsset } = message;
      return withoutAsset;
    }
    if (message.type === 'pet.snapshot') {
      const { asset: _asset, ...pet } = message.pet;
      return { ...message, pet };
    }
    const { asset: _asset, ...pose } = message.pose;
    return { ...message, pose };
  }

  send(connection, message) {
    try {
      const encoded = JSON.stringify(message);
      return this.sendEncoded(
        connection,
        encoded,
        new TextEncoder().encode(encoded).byteLength
      );
    } catch {
      return false;
    }
  }

  sendEncoded(connection, encoded, encodedBytes, { droppable = false } = {}) {
    if (connection.socket.readyState !== 1) return false;
    const bufferedAmount = Number(connection.socket.bufferedAmount);
    const projectedBufferedAmount = bufferedAmount + encodedBytes;
    if (Number.isFinite(bufferedAmount) &&
        projectedBufferedAmount >= SOCKET_HARD_LIMIT_BYTES) {
      this.core.noteBackpressureDrop();
      try {
        connection.socket.close(1013, 'slow-client');
      } catch {
        // The socket may already be closing.
      }
      return false;
    }
    if (droppable && Number.isFinite(bufferedAmount) &&
        projectedBufferedAmount >= SOCKET_HIGH_WATER_MARK_BYTES) {
      this.core.noteBackpressureDrop();
      return false;
    }
    try {
      connection.socket.send(encoded);
      this.core.noteSent(encodedBytes);
      return true;
    } catch {
      return false;
    }
  }

  broadcast(message, exceptConnectionId = null, options = {}) {
    let encoded;
    try {
      encoded = JSON.stringify(message);
    } catch {
      return 0;
    }
    const encodedBytes = new TextEncoder().encode(encoded).byteLength;
    let sent = 0;
    for (const connection of this.connections()) {
      if (connection.meta.authenticated &&
          connection.meta.connectionId !== exceptConnectionId &&
          this.sendEncoded(connection, encoded, encodedBytes, options)) sent += 1;
    }
    return sent;
  }

  scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.ctx.waitUntil(this.flushStateFrame());
    }, RELAY_STATE_FLUSH_INTERVAL_MS);
  }

  async flushStateFrame() {
    if (this.assetsAreDirty()) {
      try {
        await this.persistRuntime(true);
      } catch (error) {
        this.scheduleCheckpoint();
        this.scheduleFlush();
        throw error;
      }
    }
    const count = this.core.flushPendingState(this.io());
    if (count > 0) this.markRuntimeDirty();
    if (this.room && this.core.hasPendingState()) this.scheduleFlush();
    if (this.room && this.runtimeIsDirty()) this.scheduleCheckpoint();
  }

  scheduleCheckpoint() {
    if (this.checkpointTimer || !this.room || !this.runtimeIsDirty()) return;
    this.checkpointTimer = setTimeout(() => {
      this.checkpointTimer = null;
      this.ctx.waitUntil(this.checkpointState());
    }, STATE_CHECKPOINT_INTERVAL_MS);
  }

  async checkpointState() {
    if (!this.room || !this.runtimeIsDirty()) return;
    try {
      await this.persistRuntime(this.assetsAreDirty());
    } catch (error) {
      this.scheduleCheckpoint();
      throw error;
    }
    if (this.core.hasPendingState()) this.scheduleFlush();
    if (this.runtimeIsDirty()) this.scheduleCheckpoint();
  }

  markRuntimeDirty({ assets = false } = {}) {
    this.runtimeGeneration += 1;
    if (assets) this.assetGeneration += 1;
  }

  runtimeIsDirty() {
    return this.runtimeGeneration > this.persistedRuntimeGeneration;
  }

  assetsAreDirty() {
    return this.assetGeneration > this.persistedAssetGeneration;
  }

  resetPersistenceGenerations() {
    this.runtimeGeneration = 0;
    this.persistedRuntimeGeneration = 0;
    this.assetGeneration = 0;
    this.persistedAssetGeneration = 0;
    this.persistenceChain = Promise.resolve();
  }

  clearStateTimers() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.checkpointTimer) clearTimeout(this.checkpointTimer);
    this.flushTimer = null;
    this.checkpointTimer = null;
  }

  queuePersistence(operation) {
    const pending = this.persistenceChain
      .catch(() => {})
      .then(operation);
    this.persistenceChain = pending;
    return pending;
  }

  async persistRoom() {
    if (!this.room) return;
    return this.queuePersistence(async () => {
      if (!this.room) return;
      await this.ctx.storage.put('room', this.room);
    });
  }

  async persistRuntime(includeAssets = false) {
    if (!this.room) return;
    return this.queuePersistence(async () => {
      if (!this.room) return;
      const runtimeGeneration = this.runtimeGeneration;
      const assetGeneration = this.assetGeneration;
      const shouldPersistAssets = includeAssets || this.assetsAreDirty();
      const values = { runtime: this.core.serialize() };
      if (shouldPersistAssets) values.assets = this.core.serializeAssets();
      await this.ctx.storage.put(values);
      this.persistedRuntimeGeneration = Math.max(
        this.persistedRuntimeGeneration,
        runtimeGeneration
      );
      if (shouldPersistAssets) {
        this.persistedAssetGeneration = Math.max(
          this.persistedAssetGeneration,
          assetGeneration
        );
      }
      this.clearCheckpointIfClean();
    });
  }

  async persistAll() {
    if (!this.room) return;
    return this.queuePersistence(async () => {
      if (!this.room) return;
      const runtimeGeneration = this.runtimeGeneration;
      const assetGeneration = this.assetGeneration;
      await this.ctx.storage.put({
        room: this.room,
        runtime: this.core.serialize(),
        assets: this.core.serializeAssets()
      });
      this.persistedRuntimeGeneration = Math.max(
        this.persistedRuntimeGeneration,
        runtimeGeneration
      );
      this.persistedAssetGeneration = Math.max(
        this.persistedAssetGeneration,
        assetGeneration
      );
      this.clearCheckpointIfClean();
    });
  }

  clearCheckpointIfClean() {
    if (this.runtimeIsDirty() || !this.checkpointTimer) return;
    clearTimeout(this.checkpointTimer);
    this.checkpointTimer = null;
  }
}

export { issueConnectionTicket, validRoomToken };
