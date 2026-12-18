import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from 'node:crypto';
import assetReference from '../../../src/pet-asset-reference.js';
import { AbuseGuard } from './abuse-guard.mjs';
import { Room } from './room.mjs';

const {
  assetObjectKey,
  maxAssetBytes,
  normalizeAssetHash,
  normalizeAssetMimeType,
  normalizeAssetPublicBaseUrl
} = assetReference;

const MAX_JSON_BODY_BYTES = 4096;
const ROOM_ID_PATTERN = /^room_[A-Za-z0-9_-]{20,64}$/;
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_ABUSE_LIMITS = Object.freeze({
  login: { minute: 30, ipDay: 500 },
  roomCreate: { minute: 10, ipDay: 100, userDay: 30 },
  roomTicket: { minute: 30, ipDay: 500, roomDay: 500 },
  entry: { minute: 120, ipDay: 10_000, userDay: 5_000, roomDay: 5_000 },
  assetUpload: {
    minute: 20,
    ipDay: 100,
    userDay: 40,
    ipDayBytes: 512 * 1024 * 1024,
    userDayBytes: 128 * 1024 * 1024
  }
});

class HttpError extends Error {
  constructor(status, code, retryAfterSeconds = null) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds
      : null;
  }
}

function integerEnv(value, fallback, minimum = 0) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum ? number : fallback;
}

function abuseLimits(env) {
  return {
    login: {
      minute: integerEnv(env.LOGIN_MINUTE_LIMIT, DEFAULT_ABUSE_LIMITS.login.minute, 1),
      ipDay: integerEnv(env.LOGIN_IP_DAILY_LIMIT, DEFAULT_ABUSE_LIMITS.login.ipDay, 1)
    },
    roomCreate: {
      minute: integerEnv(
        env.ROOM_CREATE_MINUTE_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomCreate.minute,
        1
      ),
      ipDay: integerEnv(
        env.ROOM_CREATE_IP_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomCreate.ipDay,
        1
      ),
      userDay: integerEnv(
        env.ROOM_CREATE_USER_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomCreate.userDay,
        1
      )
    },
    roomTicket: {
      minute: integerEnv(
        env.ROOM_TICKET_MINUTE_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomTicket.minute,
        1
      ),
      ipDay: integerEnv(
        env.ROOM_TICKET_IP_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomTicket.ipDay,
        1
      ),
      roomDay: integerEnv(
        env.ROOM_TICKET_ROOM_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.roomTicket.roomDay,
        1
      )
    },
    entry: {
      minute: integerEnv(env.ENTRY_MINUTE_LIMIT, DEFAULT_ABUSE_LIMITS.entry.minute, 1),
      ipDay: integerEnv(env.ENTRY_IP_DAILY_LIMIT, DEFAULT_ABUSE_LIMITS.entry.ipDay, 1),
      userDay: integerEnv(env.ENTRY_USER_DAILY_LIMIT, DEFAULT_ABUSE_LIMITS.entry.userDay, 1),
      roomDay: integerEnv(env.ENTRY_ROOM_DAILY_LIMIT, DEFAULT_ABUSE_LIMITS.entry.roomDay, 1)
    },
    assetUpload: {
      minute: integerEnv(
        env.ASSET_UPLOAD_MINUTE_LIMIT,
        DEFAULT_ABUSE_LIMITS.assetUpload.minute,
        1
      ),
      ipDay: integerEnv(
        env.ASSET_UPLOAD_IP_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.assetUpload.ipDay,
        1
      ),
      userDay: integerEnv(
        env.ASSET_UPLOAD_USER_DAILY_LIMIT,
        DEFAULT_ABUSE_LIMITS.assetUpload.userDay,
        1
      ),
      ipDayBytes: integerEnv(
        env.ASSET_UPLOAD_IP_DAILY_BYTES,
        DEFAULT_ABUSE_LIMITS.assetUpload.ipDayBytes,
        1
      ),
      userDayBytes: integerEnv(
        env.ASSET_UPLOAD_USER_DAILY_BYTES,
        DEFAULT_ABUSE_LIMITS.assetUpload.userDayBytes,
        1
      )
    }
  };
}

function requiredSecret(env, name) {
  const value = String(env[name] || '');
  if (Buffer.byteLength(value) < 32) throw new HttpError(503, 'server-not-configured');
  return value;
}

function sign(secret, value) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function issueSession(secret, identity, ttlMs) {
  const expiresAt = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    userId: identity.userId,
    displayName: identity.displayName,
    expiresAt,
    nonce: randomBytes(12).toString('base64url')
  })).toString('base64url');
  return { accessToken: `${payload}.${sign(secret, payload)}`, expiresAt };
}

function verifySession(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = Buffer.from(sign(secret, parts[0]));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return payload.v === 1 &&
      typeof payload.userId === 'string' && payload.userId.length > 0 &&
      typeof payload.displayName === 'string' &&
      Number.isFinite(payload.expiresAt) && payload.expiresAt >= now
      ? payload
      : null;
  } catch {
    return null;
  }
}

function bearerToken(request) {
  const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') || '');
  return match ? match[1] : null;
}

function requireSession(request, env) {
  const session = verifySession(requiredSecret(env, 'CONTROL_SECRET'), bearerToken(request));
  if (!session) throw new HttpError(401, 'login-required');
  return session;
}

function json(value, status = 200, headers = {}) {
  return Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store', ...headers }
  });
}

function clientIp(request) {
  const value = String(request.headers.get('cf-connecting-ip') || '').trim().toLowerCase();
  return value && value.length <= 128 ? value : 'unknown';
}

function guardName(secret, kind, value) {
  return createHmac('sha256', secret)
    .update(`${kind}\0${value}`)
    .digest('base64url');
}

function guardStub(env, name) {
  if (!env.ABUSE_GUARDS) throw new HttpError(503, 'abuse-protection-unavailable');
  return env.ABUSE_GUARDS.get(env.ABUSE_GUARDS.idFromName(name));
}

async function fastLimit(env, bindingName, keys, action) {
  const limiter = env[bindingName];
  if (!limiter || typeof limiter.limit !== 'function') {
    throw new HttpError(503, 'abuse-protection-unavailable');
  }
  try {
    const results = await Promise.all(keys.map((key) => limiter.limit({ key })));
    if (results.some((result) => !result?.success)) {
      throw new HttpError(429, 'rate-limit-exceeded', 60);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // The strongly consistent Durable Object below remains authoritative.
    console.warn(JSON.stringify({
      message: 'pethop-fast-rate-limit-unavailable',
      action,
      error: error instanceof Error ? error.message : String(error)
    }));
  }
}

async function enforceAbuseLimits(env, bindingName, action, scopes) {
  const secret = requiredSecret(env, 'CONTROL_SECRET');
  const prepared = scopes.map((scope) => ({
    ...scope,
    key: guardName(secret, scope.kind, scope.value),
    fastKey: guardName(secret, `${action}:${scope.kind}`, scope.value)
  }));
  await fastLimit(env, bindingName, prepared.map((scope) => scope.fastKey), action);
  let denied = null;
  try {
    // Charge the source IP first and stop at the first rejected authority scope.
    // Separate Durable Objects cannot commit atomically, but ordered admission
    // prevents an already-blocked IP from consuming user or room allowances.
    for (const scope of prepared) {
      const result = await guardStub(env, scope.key).consume(scope.rules);
      if (!result?.allowed) {
        denied = result;
        break;
      }
    }
  } catch (error) {
    console.error(JSON.stringify({
      message: 'pethop-abuse-guard-failed',
      action,
      error: error instanceof Error ? error.message : String(error)
    }));
    throw new HttpError(503, 'abuse-protection-unavailable');
  }
  if (denied) {
    const code = String(denied.counter || '').endsWith('.bytes')
      ? 'daily-upload-quota-exceeded'
      : 'rate-limit-exceeded';
    throw new HttpError(429, code, denied.retryAfterSeconds);
  }
}

function requestRules(prefix, minuteLimit, dayLimit) {
  return [
    { name: `${prefix}.minute`, amount: 1, limit: minuteLimit, windowMs: MINUTE_MS },
    { name: `${prefix}.day`, amount: 1, limit: dayLimit, windowMs: DAY_MS }
  ];
}

function uploadRules(prefix, minuteLimit, dayLimit, dailyBytes, uploadBytes) {
  return [
    ...requestRules(prefix, minuteLimit, dayLimit),
    {
      name: `${prefix}.bytes`,
      amount: uploadBytes,
      limit: dailyBytes,
      windowMs: DAY_MS
    }
  ];
}

function entryScopes(request, limits, action, { userId = null, roomId = null } = {}) {
  return [
    {
      kind: 'ip',
      value: clientIp(request),
      rules: requestRules(action, limits.minute, limits.ipDay)
    },
    ...(userId ? [{
      kind: 'user',
      value: userId,
      rules: requestRules(action, limits.minute, limits.userDay)
    }] : []),
    ...(roomId ? [{
      kind: 'room',
      value: roomId,
      rules: requestRules(action, limits.minute, limits.roomDay)
    }] : [])
  ];
}

async function readBody(request, maximumBytes = MAX_JSON_BODY_BYTES) {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length < 0 || length > maximumBytes) {
      throw new HttpError(413, 'request-too-large');
    }
  }
  const data = await request.arrayBuffer();
  if (data.byteLength > maximumBytes) throw new HttpError(413, 'request-too-large');
  if (data.byteLength === 0) return {};
  try {
    const value = JSON.parse(new TextDecoder().decode(data));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new HttpError(400, 'invalid-json-object');
    }
    return value;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'invalid-json');
  }
}

function roomStub(env, roomId) {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

function unwrap(result) {
  if (!result?.ok) throw new HttpError(result?.status || 500, result?.error || 'internal-error');
  return result.value;
}

function roomIdFromPath(pathname, suffix = '') {
  const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^/v1/rooms/([^/]+)${escaped}$`).exec(pathname);
  if (!match) return null;
  let roomId;
  try {
    roomId = decodeURIComponent(match[1]);
  } catch {
    throw new HttpError(400, 'invalid-room-id');
  }
  if (!ROOM_ID_PATTERN.test(roomId)) throw new HttpError(404, 'room-not-found');
  return roomId;
}

function originDetails(request, room) {
  const origin = new URL(request.url).origin;
  const websocket = new URL(room.websocketPath, `${origin}/`);
  websocket.protocol = websocket.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    ...room,
    roomServerUrl: origin,
    websocketUrl: websocket.toString()
  };
}

function issueRoomId() {
  return `room_${randomBytes(18).toString('base64url')}`;
}

function assetBaseUrl(env) {
  try {
    return normalizeAssetPublicBaseUrl(env.ASSET_PUBLIC_BASE_URL);
  } catch {
    throw new HttpError(503, 'asset-storage-unavailable');
  }
}

function readiness(env) {
  let assetPublicBaseUrl = false;
  try {
    assetPublicBaseUrl = Boolean(normalizeAssetPublicBaseUrl(env.ASSET_PUBLIC_BASE_URL));
  } catch {
    // Report the invalid binding without echoing its value.
  }
  const checks = {
    controlSecret: Buffer.byteLength(String(env.CONTROL_SECRET || '')) >= 32,
    roomSecret: Buffer.byteLength(String(env.ROOM_SECRET || '')) >= 32,
    roomBinding: Boolean(env.ROOMS),
    abuseGuardBinding: Boolean(env.ABUSE_GUARDS),
    loginRateLimiterBinding: Boolean(env.LOGIN_RATE_LIMITER),
    roomCreateRateLimiterBinding: Boolean(env.ROOM_CREATE_RATE_LIMITER),
    roomTicketRateLimiterBinding: Boolean(env.ROOM_TICKET_RATE_LIMITER),
    entryRateLimiterBinding: Boolean(env.ENTRY_RATE_LIMITER),
    assetUploadRateLimiterBinding: Boolean(env.ASSET_UPLOAD_RATE_LIMITER),
    assetBinding: Boolean(env.PET_ASSETS),
    assetPublicBaseUrl
  };
  return { ok: Object.values(checks).every(Boolean), checks };
}

async function assetLookup(request, env, hashValue) {
  const session = requireSession(request, env);
  if (!env.PET_ASSETS) throw new HttpError(503, 'asset-storage-unavailable');
  let hash;
  let mimeType;
  try {
    hash = normalizeAssetHash(hashValue);
    mimeType = normalizeAssetMimeType(new URL(request.url).searchParams.get('mimeType'));
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  const limits = abuseLimits(env).entry;
  await enforceAbuseLimits(
    env,
    'ENTRY_RATE_LIMITER',
    'asset-lookup',
    entryScopes(request, limits, 'asset-lookup', { userId: session.userId })
  );
  const key = assetObjectKey(hash, mimeType);
  const found = await env.PET_ASSETS.head(key);
  return json(found
    ? { exists: true, hash, mimeType, assetId: key, publicBaseUrl: assetBaseUrl(env) }
    : { exists: false, hash, mimeType });
}

async function assetUpload(request, env, hashValue) {
  const session = requireSession(request, env);
  if (!env.PET_ASSETS) throw new HttpError(503, 'asset-storage-unavailable');
  let hash;
  let mimeType;
  try {
    hash = normalizeAssetHash(hashValue);
    mimeType = normalizeAssetMimeType(
      String(request.headers.get('content-type') || '').split(';')[0]
    );
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  const maximum = maxAssetBytes(mimeType);
  const declared = Number(request.headers.get('content-length') || 0);
  if (!Number.isSafeInteger(declared) || declared < 1 || declared > maximum) {
    throw new HttpError(413, 'asset-too-large');
  }
  const limits = abuseLimits(env).assetUpload;
  await enforceAbuseLimits(env, 'ASSET_UPLOAD_RATE_LIMITER', 'asset-upload', [
    {
      kind: 'ip',
      value: clientIp(request),
      rules: uploadRules(
        'asset-upload',
        limits.minute,
        limits.ipDay,
        limits.ipDayBytes,
        declared
      )
    },
    {
      kind: 'user',
      value: session.userId,
      rules: uploadRules(
        'asset-upload',
        limits.minute,
        limits.userDay,
        limits.userDayBytes,
        declared
      )
    }
  ]);
  const data = await request.arrayBuffer();
  if (data.byteLength < 1) throw new HttpError(400, 'empty-asset');
  if (data.byteLength > maximum) throw new HttpError(413, 'asset-too-large');
  if (data.byteLength !== declared) throw new HttpError(400, 'asset-length-mismatch');
  const actualHash = createHash('sha256').update(Buffer.from(data)).digest('hex');
  if (actualHash !== hash) throw new HttpError(400, 'asset-hash-mismatch');
  const key = assetObjectKey(hash, mimeType);
  if (!await env.PET_ASSETS.head(key)) {
    await env.PET_ASSETS.put(key, data, {
      httpMetadata: {
        contentType: mimeType,
        cacheControl: IMMUTABLE_CACHE_CONTROL
      },
      customMetadata: { sha256: hash }
    });
  }
  return json({ hash, mimeType, assetId: key, publicBaseUrl: assetBaseUrl(env) });
}

const worker = {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

      const websocketRoomId = roomIdFromPath(url.pathname);
      if (websocketRoomId && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        requiredSecret(env, 'ROOM_SECRET');
        const limits = abuseLimits(env).entry;
        await enforceAbuseLimits(
          env,
          'ENTRY_RATE_LIMITER',
          'websocket-upgrade',
          entryScopes(request, limits, 'websocket-upgrade', { roomId: websocketRoomId })
        );
        return roomStub(env, websocketRoomId).fetch(request);
      }

      if (method === 'GET' && url.pathname === '/healthz') {
        const origin = url.origin;
        const status = readiness(env);
        return json({
          ok: status.ok,
          ...(status.ok ? {} : { error: 'server-not-configured' }),
          checks: status.checks,
          roomServerCount: 1,
          healthyRoomServerCount: status.ok ? 1 : 0,
          directoryRoomCount: 0,
          assetStorageConfigured: status.checks.assetBinding && status.checks.assetPublicBaseUrl,
          roomCount: 0,
          connectionCount: 0,
          pendingRoomCount: 0,
          aggregateUnavailable: true,
          roomServers: [{ url: origin, healthy: status.ok }]
        }, status.ok ? 200 : 503);
      }

      if (method === 'POST' && url.pathname === '/v1/auth/login') {
        const limits = abuseLimits(env).login;
        await enforceAbuseLimits(env, 'LOGIN_RATE_LIMITER', 'login', [{
          kind: 'ip',
          value: clientIp(request),
          rules: requestRules('login', limits.minute, limits.ipDay)
        }]);
        const body = await readBody(request);
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        if (!userId || userId.length > 100 || !displayName || displayName.length > 40) {
          throw new HttpError(400, 'invalid-login');
        }
        const session = issueSession(
          requiredSecret(env, 'CONTROL_SECRET'),
          { userId, displayName },
          integerEnv(env.SESSION_TTL_MS, 86400000, 60000)
        );
        return json({
          ...session,
          user: { userId, displayName },
          ...(env.ASSET_PUBLIC_BASE_URL
            ? { assetPublicBaseUrl: assetBaseUrl(env) }
            : {})
        });
      }

      if (method === 'POST' && url.pathname === '/v1/rooms') {
        const session = requireSession(request, env);
        requiredSecret(env, 'ROOM_SECRET');
        const limits = abuseLimits(env).roomCreate;
        await enforceAbuseLimits(env, 'ROOM_CREATE_RATE_LIMITER', 'room-create', [
          {
            kind: 'ip',
            value: clientIp(request),
            rules: requestRules('room-create', limits.minute, limits.ipDay)
          },
          {
            kind: 'user',
            value: session.userId,
            rules: requestRules('room-create', limits.minute, limits.userDay)
          }
        ]);
        const body = await readBody(request);
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const roomId = issueRoomId();
          const result = await roomStub(env, roomId).create(roomId, body.password);
          if (result.ok) return json(originDetails(request, result.value), 201);
          if (result.error !== 'room-exists') unwrap(result);
        }
        throw new HttpError(503, 'room-server-unavailable');
      }

      const ticketRoomId = roomIdFromPath(url.pathname, '/connection-ticket');
      if (method === 'POST' && ticketRoomId) {
        requiredSecret(env, 'ROOM_SECRET');
        const limits = abuseLimits(env).roomTicket;
        await enforceAbuseLimits(env, 'ROOM_TICKET_RATE_LIMITER', 'room-ticket', [
          {
            kind: 'ip',
            value: clientIp(request),
            rules: requestRules('room-ticket', limits.minute, limits.ipDay)
          },
          {
            kind: 'room',
            value: ticketRoomId,
            rules: requestRules('room-ticket', limits.minute, limits.roomDay)
          }
        ]);
        const body = await readBody(request);
        const value = unwrap(await roomStub(env, ticketRoomId).issueTicket(body.password));
        return json(originDetails(request, value));
      }

      const passwordRoomId = roomIdFromPath(url.pathname, '/password');
      if (method === 'DELETE' && passwordRoomId) {
        const session = requireSession(request, env);
        const limits = abuseLimits(env).entry;
        await enforceAbuseLimits(
          env,
          'ENTRY_RATE_LIMITER',
          'password-delete',
          entryScopes(request, limits, 'password-delete', {
            userId: session.userId,
            roomId: passwordRoomId
          })
        );
        const body = await readBody(request);
        if (typeof body.ownerToken !== 'string' || !body.ownerToken) {
          throw new HttpError(400, 'invalid-owner-token');
        }
        return json(unwrap(
          await roomStub(env, passwordRoomId).removePassword(body.ownerToken)
        ));
      }

      const assetMatch = /^\/v1\/assets\/([a-fA-F0-9]{64})$/.exec(url.pathname);
      if (assetMatch && method === 'GET') return await assetLookup(request, env, assetMatch[1]);
      if (assetMatch && method === 'PUT') return await assetUpload(request, env, assetMatch[1]);

      const statusRoomId = roomIdFromPath(url.pathname);
      if (method === 'GET' && statusRoomId) {
        const session = requireSession(request, env);
        const limits = abuseLimits(env).entry;
        await enforceAbuseLimits(
          env,
          'ENTRY_RATE_LIMITER',
          'room-status',
          entryScopes(request, limits, 'room-status', {
            userId: session.userId,
            roomId: statusRoomId
          })
        );
        const value = unwrap(await roomStub(env, statusRoomId).describe());
        return json({ ...value, roomServerUrl: url.origin });
      }

      return json({ error: 'not-found' }, 404);
    } catch (error) {
      if (error instanceof HttpError) {
        return json(
          { error: error.code },
          error.status,
          error.retryAfterSeconds === null
            ? {}
            : { 'retry-after': String(error.retryAfterSeconds) }
        );
      }
      console.error(JSON.stringify({
        message: 'pethop-worker-error',
        error: error instanceof Error ? error.message : String(error)
      }));
      return json({ error: 'internal-error' }, 500);
    }
  }
};

export { AbuseGuard, Room, abuseLimits, issueSession, readiness, verifySession };
export default worker;
