const crypto = require('node:crypto');
const http = require('node:http');
const {
  maxAssetBytes,
  normalizeAssetHash,
  normalizeAssetMimeType
} = require('../../src/pet-asset-reference');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 17000;
const DEFAULT_ROOM_SERVER_URLS = ['http://127.0.0.1:17001'];
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_NODE_POLL_INTERVAL_MS = 5_000;
const NODE_HEALTH_TIMEOUT_MS = 2_000;
const MAX_HTTP_BODY_BYTES = 4096;

class HttpError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function normalizeServerUrl(value) {
  const url = new URL(String(value || '').trim());
  if (!['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash ||
      (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('room server URL must be an HTTP server origin');
  }
  return url.toString().replace(/\/$/, '');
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
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('not an object');
    }
    return value;
  } catch {
    throw new HttpError(400, 'invalid-json');
  }
}

async function readAssetBody(request, maximumBytes) {
  const declaredLength = Number(request.headers['content-length'] || 0);
  if (!Number.isFinite(declaredLength) || declaredLength < 1 ||
      declaredLength > maximumBytes) {
    throw new HttpError(413, 'asset-too-large');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maximumBytes) throw new HttpError(413, 'asset-too-large');
    chunks.push(chunk);
  }
  if (length === 0) throw new HttpError(400, 'empty-asset');
  return Buffer.concat(chunks);
}

function sign(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function issueSession(secret, identity, ttlMs = DEFAULT_SESSION_TTL_MS) {
  const expiresAt = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    userId: identity.userId,
    displayName: identity.displayName,
    expiresAt,
    nonce: crypto.randomBytes(12).toString('base64url')
  })).toString('base64url');
  return { accessToken: `${payload}.${sign(secret, payload)}`, expiresAt };
}

function verifySession(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = Buffer.from(sign(secret, parts[0]));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return payload.v === 1 &&
      typeof payload.userId === 'string' &&
      payload.userId.length > 0 &&
      typeof payload.displayName === 'string' &&
      Number.isFinite(payload.expiresAt) &&
      payload.expiresAt >= now
      ? payload
      : null;
  } catch {
    return null;
  }
}

function bearerToken(request) {
  const match = /^Bearer (\S+)$/.exec(String(request.headers.authorization || ''));
  return match ? match[1] : null;
}

function requireSession(request, secret) {
  const session = verifySession(secret, bearerToken(request));
  if (!session) throw new HttpError(401, 'login-required');
  return session;
}

function absoluteWebSocketUrl(roomServerUrl, websocketPath) {
  if (typeof websocketPath !== 'string' || !websocketPath.startsWith('/v1/rooms/')) {
    throw new HttpError(502, 'invalid-room-server-response');
  }
  const url = new URL(websocketPath, `${roomServerUrl}/`);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

async function roomServerRequest(roomServerUrl, pathname, {
  method = 'GET',
  body,
  ownerToken
} = {}) {
  let response;
  try {
    response = await fetch(`${roomServerUrl}${pathname}`, {
      method,
      redirect: 'error',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(ownerToken ? { authorization: `Bearer ${ownerToken}` } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  } catch {
    throw new HttpError(503, 'room-server-unavailable');
  }
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new HttpError(response.status, value.error || 'room-server-error');
  return value;
}

class RoomDirectory {
  constructor(roomServerUrls = DEFAULT_ROOM_SERVER_URLS, { fetchImpl = fetch } = {}) {
    if (!Array.isArray(roomServerUrls) || roomServerUrls.length === 0) {
      throw new Error('at least one room server URL is required');
    }
    this.roomServerUrls = roomServerUrls.map(normalizeServerUrl);
    this.fetchImpl = fetchImpl;
    this.rooms = new Map();
    this.nodes = new Map(this.roomServerUrls.map((url) => [url, {
      url,
      healthy: false,
      roomCount: 0,
      connectionCount: 0,
      pendingRoomCount: 0,
      performance: null,
      reservationCount: 0,
      lastReportedAt: null,
      error: 'not-polled'
    }]));
    this.refreshPromise = null;
  }

  allocate() {
    const candidates = [...this.nodes.values()]
      .filter((node) => node.healthy)
      .sort((left, right) => this.loadScore(left) - this.loadScore(right) ||
        left.url.localeCompare(right.url));
    const node = candidates[0];
    if (!node) throw new HttpError(503, 'room-server-unavailable');
    node.reservationCount += 1;
    return node.url;
  }

  release(roomServerUrl) {
    const node = this.nodes.get(roomServerUrl);
    if (node && node.reservationCount > 0) node.reservationCount -= 1;
  }

  loadScore(node) {
    return node.connectionCount * 1000 +
      node.roomCount * 10 +
      node.pendingRoomCount +
      node.reservationCount;
  }

  async refreshLoads() {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = Promise.all([...this.nodes.values()].map(async (node) => {
      try {
        const response = await this.fetchImpl(`${node.url}/healthz`, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(NODE_HEALTH_TIMEOUT_MS)
        });
        const value = await response.json();
        const fields = ['roomCount', 'connectionCount', 'pendingRoomCount'];
        if (!response.ok || value.ok !== true ||
            fields.some((field) => !Number.isInteger(value[field]) || value[field] < 0)) {
          throw new Error('invalid-health-response');
        }
        node.healthy = true;
        node.roomCount = value.roomCount;
        node.connectionCount = value.connectionCount;
        node.pendingRoomCount = value.pendingRoomCount;
        node.performance = value.performance && typeof value.performance === 'object'
          ? value.performance
          : null;
        node.lastReportedAt = Date.now();
        node.error = null;
      } catch (error) {
        node.healthy = false;
        node.error = error instanceof Error ? error.message : 'health-check-failed';
      }
    })).finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  status() {
    return [...this.nodes.values()].map((node) => ({
      url: node.url,
      healthy: node.healthy,
      roomCount: node.roomCount,
      connectionCount: node.connectionCount,
      pendingRoomCount: node.pendingRoomCount,
      performance: node.performance,
      reservationCount: node.reservationCount,
      loadScore: this.loadScore(node),
      lastReportedAt: node.lastReportedAt,
      error: node.error
    }));
  }

  register(roomId, roomServerUrl) {
    this.rooms.set(roomId, roomServerUrl);
  }

  resolve(roomId) {
    const roomServerUrl = this.rooms.get(roomId);
    if (!roomServerUrl) throw new HttpError(404, 'room-not-found');
    return roomServerUrl;
  }

  remove(roomId) {
    this.rooms.delete(roomId);
  }
}

function createPetnetControlServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  secret = crypto.randomBytes(32),
  sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  roomServerUrls = DEFAULT_ROOM_SERVER_URLS,
  nodePollIntervalMs = DEFAULT_NODE_POLL_INTERVAL_MS,
  assetStore = null,
  fetchImpl = fetch
} = {}) {
  const secretBuffer = Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret));
  if (secretBuffer.length < 32) throw new Error('control secret must be at least 32 bytes');
  if (!Number.isInteger(sessionTtlMs) || sessionTtlMs < 60_000) {
    throw new Error('sessionTtlMs must be at least 60000');
  }
  if (!Number.isInteger(nodePollIntervalMs) || nodePollIntervalMs < 250) {
    throw new Error('nodePollIntervalMs must be at least 250');
  }
  const directory = new RoomDirectory(roomServerUrls, { fetchImpl });
  let nodePollTimer = null;
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/healthz') {
        jsonResponse(response, 200, {
          ok: true,
          roomServerCount: directory.roomServerUrls.length,
          healthyRoomServerCount: directory.status().filter((node) => node.healthy).length,
          directoryRoomCount: directory.rooms.size,
          assetStorageConfigured: Boolean(assetStore),
          roomServers: directory.status()
        });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/v1/auth/login') {
        const body = await readJsonBody(request);
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        if (!userId || userId.length > 100 || !displayName || displayName.length > 40) {
          throw new HttpError(400, 'invalid-login');
        }
        const session = issueSession(secretBuffer, { userId, displayName }, sessionTtlMs);
        jsonResponse(response, 200, {
          ...session,
          user: { userId, displayName },
          ...(assetStore?.publicBaseUrl
            ? { assetPublicBaseUrl: assetStore.publicBaseUrl }
            : {})
        });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/v1/rooms') {
        requireSession(request, secretBuffer);
        const body = await readJsonBody(request);
        await directory.refreshLoads();
        const roomServerUrl = directory.allocate();
        try {
          const room = await roomServerRequest(roomServerUrl, '/v1/rooms', {
            method: 'POST',
            body
          });
          directory.register(room.roomId, roomServerUrl);
          jsonResponse(response, 201, {
            ...room,
            roomServerUrl,
            websocketUrl: absoluteWebSocketUrl(roomServerUrl, room.websocketPath)
          });
        } finally {
          directory.release(roomServerUrl);
        }
        return;
      }
      const ticketMatch = /^\/v1\/rooms\/([^/]+)\/connection-ticket$/.exec(url.pathname);
      if (request.method === 'POST' && ticketMatch) {
        requireSession(request, secretBuffer);
        const roomId = decodeURIComponent(ticketMatch[1]);
        const roomServerUrl = directory.resolve(roomId);
        const room = await roomServerRequest(
          roomServerUrl,
          `/v1/rooms/${encodeURIComponent(roomId)}/connection-ticket`,
          { method: 'POST', body: await readJsonBody(request) }
        );
        jsonResponse(response, 200, {
          ...room,
          roomServerUrl,
          websocketUrl: absoluteWebSocketUrl(roomServerUrl, room.websocketPath)
        });
        return;
      }
      const passwordMatch = /^\/v1\/rooms\/([^/]+)\/password$/.exec(url.pathname);
      if (request.method === 'DELETE' && passwordMatch) {
        requireSession(request, secretBuffer);
        const roomId = decodeURIComponent(passwordMatch[1]);
        const roomServerUrl = directory.resolve(roomId);
        const body = await readJsonBody(request);
        if (typeof body.ownerToken !== 'string' || !body.ownerToken) {
          throw new HttpError(400, 'invalid-owner-token');
        }
        const value = await roomServerRequest(
          roomServerUrl,
          `/v1/rooms/${encodeURIComponent(roomId)}/password`,
          { method: 'DELETE', ownerToken: body.ownerToken }
        );
        jsonResponse(response, 200, value);
        return;
      }
      const assetMatch = /^\/v1\/assets\/([a-fA-F0-9]{64})$/.exec(url.pathname);
      if (request.method === 'GET' && assetMatch) {
        requireSession(request, secretBuffer);
        if (!assetStore || typeof assetStore.find !== 'function') {
          throw new HttpError(503, 'asset-storage-unavailable');
        }
        let hash;
        let mimeType;
        try {
          hash = normalizeAssetHash(assetMatch[1]);
          mimeType = normalizeAssetMimeType(url.searchParams.get('mimeType'));
        } catch (error) {
          throw new HttpError(400, error.message);
        }
        let stored;
        try {
          stored = await assetStore.find({ hash, mimeType });
        } catch {
          throw new HttpError(503, 'asset-storage-unavailable');
        }
        jsonResponse(response, 200, stored
          ? {
              exists: true,
              hash,
              mimeType,
              assetId: stored.assetId,
              publicBaseUrl: stored.publicBaseUrl
            }
          : { exists: false, hash, mimeType });
        return;
      }
      if (request.method === 'PUT' && assetMatch) {
        requireSession(request, secretBuffer);
        if (!assetStore) throw new HttpError(503, 'asset-storage-unavailable');
        let hash;
        let mimeType;
        try {
          hash = normalizeAssetHash(assetMatch[1]);
          mimeType = normalizeAssetMimeType(String(request.headers['content-type'] || '').split(';')[0]);
        } catch (error) {
          throw new HttpError(400, error.message);
        }
        const data = await readAssetBody(request, maxAssetBytes(mimeType));
        const actualHash = crypto.createHash('sha256').update(data).digest('hex');
        if (actualHash !== hash) throw new HttpError(400, 'asset-hash-mismatch');
        let stored;
        try {
          stored = await assetStore.put({ hash, mimeType, data });
        } catch {
          throw new HttpError(503, 'asset-storage-unavailable');
        }
        jsonResponse(response, 200, {
          hash,
          mimeType,
          assetId: stored.assetId,
          publicBaseUrl: stored.publicBaseUrl
        });
        return;
      }
      const roomMatch = /^\/v1\/rooms\/([^/]+)$/.exec(url.pathname);
      if (request.method === 'GET' && roomMatch) {
        requireSession(request, secretBuffer);
        const roomId = decodeURIComponent(roomMatch[1]);
        const roomServerUrl = directory.resolve(roomId);
        const room = await roomServerRequest(
          roomServerUrl,
          `/v1/rooms/${encodeURIComponent(roomId)}`
        );
        jsonResponse(response, 200, { ...room, roomServerUrl });
        return;
      }
      jsonResponse(response, 404, { error: 'not-found' });
    } catch (error) {
      const statusCode = error instanceof HttpError ? error.statusCode : 500;
      const code = error instanceof HttpError ? error.code : 'internal-error';
      jsonResponse(response, statusCode, { error: code });
    }
  });

  return {
    assetStorageConfigured: Boolean(assetStore),
    directory,
    server,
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
      await directory.refreshLoads();
      nodePollTimer = setInterval(() => {
        directory.refreshLoads().catch(() => {});
      }, nodePollIntervalMs);
      nodePollTimer.unref();
      return server.address();
    },
    async close() {
      if (nodePollTimer) clearInterval(nodePollTimer);
      nodePollTimer = null;
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_NODE_POLL_INTERVAL_MS,
  NODE_HEALTH_TIMEOUT_MS,
  DEFAULT_PORT,
  DEFAULT_ROOM_SERVER_URLS,
  DEFAULT_SESSION_TTL_MS,
  RoomDirectory,
  createPetnetControlServer,
  issueSession,
  verifySession
};
