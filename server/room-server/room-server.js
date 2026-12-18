const crypto = require('node:crypto');
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { MAX_WEBSOCKET_PAYLOAD_BYTES } = require('../../src/network-protocol');
const { PetRelayServer } = require('../../src/network-relay');
const { validCdnAsset } = require('../../src/pet-asset-reference');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 17001;
const DEFAULT_EMPTY_ROOM_TTL_MS = 3 * 60 * 1000;
const DEFAULT_PENDING_ROOM_TTL_MS = 5 * 60 * 1000;
const DEFAULT_CONNECTION_TICKET_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ROOM_MEMBERS = 16;
const MAX_HTTP_BODY_BYTES = 2048;
const MAX_PASSWORD_LENGTH = 128;
const ROOM_ID_PATTERN = /^room_[A-Za-z0-9_-]{20,64}$/;
const PERFORMANCE_SAMPLE_INTERVAL_MS = 1000;
const PERFORMANCE_KEYS = Object.freeze([
  'receivedMessages',
  'receivedBytes',
  'sentMessages',
  'sentBytes',
  'coalescedStateUpdates',
  'backpressureDrops',
  'stateFlushes'
]);

function emptyPerformanceTotals() {
  return Object.fromEntries(PERFORMANCE_KEYS.map((key) => [key, 0]));
}

function addPerformanceTotals(target, source) {
  for (const key of PERFORMANCE_KEYS) target[key] += Number(source?.[key]) || 0;
  return target;
}

class RuntimePerformanceMonitor {
  constructor(readTotals, intervalMs = PERFORMANCE_SAMPLE_INTERVAL_MS) {
    this.readTotals = readTotals;
    this.intervalMs = intervalMs;
    this.lastSampleAt = Date.now();
    this.lastTotals = readTotals();
    this.lastCpuUsage = process.cpuUsage();
    this.rates = {
      receivedMessagesPerSecond: 0,
      sentMessagesPerSecond: 0,
      receivedBytesPerSecond: 0,
      sentBytesPerSecond: 0
    };
    this.cpuPercent = 0;
    this.eventLoopLagMs = 0;
    this.maxEventLoopLagMs = 0;
    this.timer = setInterval(() => this.sample(), intervalMs);
    this.timer.unref?.();
  }

  sample(now = Date.now()) {
    const elapsedMs = Math.max(1, now - this.lastSampleAt);
    const totals = this.readTotals();
    const perSecond = 1000 / elapsedMs;
    this.rates = {
      receivedMessagesPerSecond: Math.max(0,
        (totals.receivedMessages - this.lastTotals.receivedMessages) * perSecond),
      sentMessagesPerSecond: Math.max(0,
        (totals.sentMessages - this.lastTotals.sentMessages) * perSecond),
      receivedBytesPerSecond: Math.max(0,
        (totals.receivedBytes - this.lastTotals.receivedBytes) * perSecond),
      sentBytesPerSecond: Math.max(0,
        (totals.sentBytes - this.lastTotals.sentBytes) * perSecond)
    };
    const cpu = process.cpuUsage(this.lastCpuUsage);
    this.cpuPercent = Math.max(0, (cpu.user + cpu.system) / (elapsedMs * 1000) * 100);
    this.eventLoopLagMs = Math.max(0, elapsedMs - this.intervalMs);
    this.maxEventLoopLagMs = Math.max(this.maxEventLoopLagMs, this.eventLoopLagMs);
    this.lastSampleAt = now;
    this.lastTotals = totals;
    this.lastCpuUsage = process.cpuUsage();
  }

  snapshot() {
    const memory = process.memoryUsage();
    return {
      ...this.readTotals(),
      ...this.rates,
      cpuPercent: this.cpuPercent,
      eventLoopLagMs: this.eventLoopLagMs,
      maxEventLoopLagMs: this.maxEventLoopLagMs,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed
    };
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

class HttpError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function jsonResponse(response, statusCode, value) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store'
  });
  response.end(body);
}

function rejectUpgrade(socket, statusCode, statusText) {
  socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

async function readJsonBody(request) {
  const declaredLength = Number(request.headers['content-length'] || 0);
  if (!Number.isFinite(declaredLength) || declaredLength > MAX_HTTP_BODY_BYTES) {
    throw new HttpError(413, 'request-too-large');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_HTTP_BODY_BYTES) throw new HttpError(413, 'request-too-large');
    chunks.push(chunk);
  }
  if (length === 0) return {};
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid-json');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid-json-object');
  }
  return value;
}

function issueRoomId() {
  return `room_${crypto.randomBytes(18).toString('base64url')}`;
}

function normalizePassword(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_PASSWORD_LENGTH) {
    throw new HttpError(400, 'invalid-password');
  }
  return value;
}

function passwordRecord(password) {
  if (password === null) return null;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return { salt, hash };
}

function passwordMatches(password, record) {
  if (!record) return password === null;
  if (password === null) return false;
  const actual = crypto.scryptSync(password, record.salt, record.hash.length);
  return crypto.timingSafeEqual(record.hash, actual);
}

function tokenHash(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function tokenMatches(value, expectedHash) {
  if (typeof value !== 'string') return false;
  const actual = tokenHash(value);
  return actual.length === expectedHash.length && crypto.timingSafeEqual(actual, expectedHash);
}

function signValue(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function issueConnectionTicket(secret, roomId, ttlMs = DEFAULT_CONNECTION_TICKET_TTL_MS) {
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    roomId,
    expiresAt: Date.now() + ttlMs,
    nonce: crypto.randomBytes(12).toString('base64url')
  })).toString('base64url');
  return `${payload}.${signValue(secret, payload)}`;
}

function validRoomToken(secret, roomId, candidate, now = Date.now()) {
  if (!ROOM_ID_PATTERN.test(roomId) || typeof candidate !== 'string') return false;
  const parts = candidate.split('.');
  if (parts.length !== 2) return false;
  const expectedSignature = Buffer.from(signValue(secret, parts[0]));
  const actualSignature = Buffer.from(parts[1]);
  if (expectedSignature.length !== actualSignature.length ||
      !crypto.timingSafeEqual(expectedSignature, actualSignature)) return false;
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

class RoomAccessRegistry {
  constructor({ pendingRoomTtlMs = DEFAULT_PENDING_ROOM_TTL_MS } = {}) {
    if (!Number.isInteger(pendingRoomTtlMs) || pendingRoomTtlMs < 1) {
      throw new Error('pendingRoomTtlMs must be a positive integer');
    }
    this.pendingRoomTtlMs = pendingRoomTtlMs;
    this.rooms = new Map();
  }

  create(roomId, password) {
    const ownerToken = crypto.randomBytes(32).toString('base64url');
    const room = {
      roomId,
      ownerTokenHash: tokenHash(ownerToken),
      password: passwordRecord(password),
      active: false,
      expiryTimer: null
    };
    room.expiryTimer = setTimeout(() => this.delete(roomId), this.pendingRoomTtlMs);
    this.rooms.set(roomId, room);
    return { room, ownerToken };
  }

  activate(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.expiryTimer) clearTimeout(room.expiryTimer);
    room.expiryTimer = null;
    room.active = true;
    return true;
  }

  verifyPassword(roomId, password) {
    const room = this.rooms.get(roomId);
    return Boolean(room && passwordMatches(password, room.password));
  }

  removePassword(roomId, ownerToken) {
    const room = this.rooms.get(roomId);
    if (!room) throw new HttpError(404, 'room-not-found');
    if (!tokenMatches(ownerToken, room.ownerTokenHash)) {
      throw new HttpError(401, 'invalid-owner-token');
    }
    room.password = null;
    return room;
  }

  delete(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.expiryTimer) clearTimeout(room.expiryTimer);
    this.rooms.delete(roomId);
    return true;
  }

  close() {
    for (const roomId of [...this.rooms.keys()]) this.delete(roomId);
  }
}

class EphemeralRoomRegistry {
  constructor({
    emptyRoomTtlMs = 0,
    maxMembers = DEFAULT_MAX_ROOM_MEMBERS,
    createRelay = null,
    onRoomDeleted = () => {}
  } = {}) {
    if (!Number.isInteger(emptyRoomTtlMs) || emptyRoomTtlMs < 0) {
      throw new Error('emptyRoomTtlMs must be a non-negative integer');
    }
    if (!Number.isInteger(maxMembers) || maxMembers < 1) {
      throw new Error('maxMembers must be a positive integer');
    }
    this.emptyRoomTtlMs = emptyRoomTtlMs;
    this.maxMembers = maxMembers;
    this.createRelay = createRelay || (() => new PetRelayServer({ maxMembers }));
    this.onRoomDeleted = onRoomDeleted;
    this.rooms = new Map();
    this.retiredPerformance = emptyPerformanceTotals();
  }

  accept(roomId, socket) {
    let room = this.rooms.get(roomId);
    if (!room) {
      const relay = this.createRelay(roomId);
      relay.startRuntime();
      room = { roomId, relay, deleteTimer: null };
      this.rooms.set(roomId, room);
    }
    if (room.deleteTimer) clearTimeout(room.deleteTimer);
    room.deleteTimer = null;
    room.relay.accept(socket);
    socket.once('close', () => setImmediate(() => this.releaseIfEmpty(roomId)));
    return room;
  }

  releaseIfEmpty(roomId) {
    const room = this.rooms.get(roomId);
    if (!room || room.relay.clients.size > 0 || room.deleteTimer) return false;
    if (this.emptyRoomTtlMs === 0) return this.delete(roomId);
    room.deleteTimer = setTimeout(() => {
      room.deleteTimer = null;
      if (room.relay.clients.size === 0) this.delete(roomId);
    }, this.emptyRoomTtlMs);
    return true;
  }

  delete(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.deleteTimer) clearTimeout(room.deleteTimer);
    addPerformanceTotals(this.retiredPerformance, room.relay.performanceSnapshot());
    room.relay.dispose('room-empty');
    this.rooms.delete(roomId);
    this.onRoomDeleted(roomId);
    return true;
  }

  close() {
    for (const roomId of [...this.rooms.keys()]) this.delete(roomId);
  }

  status() {
    return {
      roomCount: this.rooms.size,
      connectionCount: [...this.rooms.values()].reduce(
        (total, room) => total + room.relay.clients.size,
        0
      ),
      performance: this.performanceTotals()
    };
  }

  roomStatus(roomId) {
    const room = this.rooms.get(roomId);
    const memberCount = room ? room.relay.memberCount() : 0;
    const assetsByHash = new Map();
    if (room) {
      for (const asset of room.relay.assets.values()) {
        if (validCdnAsset(asset)) assetsByHash.set(asset.hash, asset);
      }
    }
    return {
      memberCount,
      maxMembers: this.maxMembers,
      full: memberCount >= this.maxMembers,
      assets: [...assetsByHash.values()]
    };
  }

  performanceTotals() {
    const totals = { ...this.retiredPerformance };
    for (const room of this.rooms.values()) {
      addPerformanceTotals(totals, room.relay.performanceSnapshot());
    }
    return totals;
  }
}

function bearerToken(request) {
  const value = request.headers.authorization;
  const match = typeof value === 'string' ? /^Bearer (\S+)$/.exec(value) : null;
  return match ? match[1] : null;
}

function websocketPath(roomId, ticket = null) {
  const path = `/v1/rooms/${roomId}`;
  return ticket ? `${path}?ticket=${encodeURIComponent(ticket)}` : path;
}

function roomConnectionDetails(secret, room, ttlMs) {
  if (!room.password) {
    return { websocketPath: websocketPath(room.roomId) };
  }
  const connectionTicket = issueConnectionTicket(secret, room.roomId, ttlMs);
  return {
    connectionTicket,
    websocketPath: websocketPath(room.roomId, connectionTicket)
  };
}

function roomCapacityDetails(registry, roomId) {
  return registry.roomStatus(roomId);
}

function createEphemeralRoomServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  secret = crypto.randomBytes(32),
  emptyRoomTtlMs = DEFAULT_EMPTY_ROOM_TTL_MS,
  pendingRoomTtlMs = DEFAULT_PENDING_ROOM_TTL_MS,
  connectionTicketTtlMs = DEFAULT_CONNECTION_TICKET_TTL_MS,
  maxMembers = DEFAULT_MAX_ROOM_MEMBERS
} = {}) {
  const secretBuffer = Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret));
  if (secretBuffer.length < 32) throw new Error('room secret must be at least 32 bytes');
  if (!Number.isInteger(connectionTicketTtlMs) || connectionTicketTtlMs < 1000) {
    throw new Error('connectionTicketTtlMs must be at least 1000');
  }

  const access = new RoomAccessRegistry({ pendingRoomTtlMs });
  const registry = new EphemeralRoomRegistry({
    emptyRoomTtlMs,
    maxMembers,
    onRoomDeleted: (roomId) => access.delete(roomId)
  });
  const performanceMonitor = new RuntimePerformanceMonitor(
    () => registry.performanceTotals()
  );
  const webSockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
    perMessageDeflate: {
      threshold: 1024,
      clientNoContextTakeover: true,
      serverNoContextTakeover: true
    }
  });

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/healthz') {
        const status = registry.status();
        jsonResponse(response, 200, {
          ok: true,
          roomCount: status.roomCount,
          connectionCount: status.connectionCount,
          pendingRoomCount: [...access.rooms.values()].filter((room) => !room.active).length,
          performance: performanceMonitor.snapshot()
        });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/v1/rooms') {
        const body = await readJsonBody(request);
        const password = normalizePassword(body.password);
        const roomId = issueRoomId();
        const { room, ownerToken } = access.create(roomId, password);
        jsonResponse(response, 201, {
          roomId,
          ownerToken,
          hasPassword: password !== null,
          ...roomCapacityDetails(registry, roomId),
          ...roomConnectionDetails(secretBuffer, room, connectionTicketTtlMs)
        });
        return;
      }

      const ticketMatch = /^\/v1\/rooms\/([^/]+)\/connection-ticket$/.exec(url.pathname);
      if (request.method === 'POST' && ticketMatch) {
        const roomId = decodeURIComponent(ticketMatch[1]);
        const room = access.rooms.get(roomId);
        if (!room) throw new HttpError(404, 'room-not-found');
        const body = await readJsonBody(request);
        const password = normalizePassword(body.password);
        if (room.password && !access.verifyPassword(roomId, password)) {
          throw new HttpError(403, 'invalid-room-password');
        }
        jsonResponse(response, 200, {
          roomId,
          hasPassword: Boolean(room.password),
          ...roomCapacityDetails(registry, roomId),
          ...roomConnectionDetails(secretBuffer, room, connectionTicketTtlMs)
        });
        return;
      }

      const passwordMatch = /^\/v1\/rooms\/([^/]+)\/password$/.exec(url.pathname);
      if (request.method === 'DELETE' && passwordMatch) {
        const roomId = decodeURIComponent(passwordMatch[1]);
        access.removePassword(roomId, bearerToken(request));
        jsonResponse(response, 200, { ok: true, roomId, hasPassword: false });
        return;
      }
      const roomMatch = /^\/v1\/rooms\/([^/]+)$/.exec(url.pathname);
      if (request.method === 'GET' && roomMatch) {
        const roomId = decodeURIComponent(roomMatch[1]);
        const room = access.rooms.get(roomId);
        if (!room) throw new HttpError(404, 'room-not-found');
        jsonResponse(response, 200, {
          roomId,
          hasPassword: Boolean(room.password),
          ...roomCapacityDetails(registry, roomId)
        });
        return;
      }
      jsonResponse(response, 404, { error: 'not-found' });
    } catch (error) {
      const statusCode = error instanceof HttpError ? error.statusCode : 500;
      const code = error instanceof HttpError ? error.code : 'internal-error';
      jsonResponse(response, statusCode, { error: code });
    }
  });

  server.on('upgrade', (request, socket, head) => {
    let url;
    let roomId = '';
    try {
      url = new URL(request.url || '/', 'http://localhost');
      const match = /^\/v1\/rooms\/([^/]+)$/.exec(url.pathname);
      roomId = match ? decodeURIComponent(match[1]) : '';
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    const room = access.rooms.get(roomId);
    if (!room) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    if (room.password &&
        !validRoomToken(secretBuffer, roomId, url.searchParams.get('ticket'))) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      access.activate(roomId);
      registry.accept(roomId, webSocket);
    });
  });

  return {
    access,
    registry,
    server,
    webSockets,
    async listen() {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });
      return server.address();
    },
    async close() {
      performanceMonitor.close();
      registry.close();
      access.close();
      await Promise.all([
        new Promise((resolve) => webSockets.close(() => resolve())),
        new Promise((resolve) => server.close(() => resolve()))
      ]);
    }
  };
}

module.exports = {
  DEFAULT_CONNECTION_TICKET_TTL_MS,
  DEFAULT_EMPTY_ROOM_TTL_MS,
  DEFAULT_HOST,
  DEFAULT_MAX_ROOM_MEMBERS,
  DEFAULT_PENDING_ROOM_TTL_MS,
  DEFAULT_PORT,
  EphemeralRoomRegistry,
  RoomAccessRegistry,
  createEphemeralRoomServer,
  issueConnectionTicket,
  issueRoomId,
  validRoomToken
};
