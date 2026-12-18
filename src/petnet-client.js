const crypto = require('node:crypto');
const {
  assetObjectKey,
  maxAssetBytes,
  normalizeAssetMimeType,
  normalizeAssetPublicBaseUrl
} = require('./pet-asset-reference');

const REQUEST_TIMEOUT_MS = 8000;

const ERROR_MESSAGES = new Map([
  ['invalid-room-password', '房间密码错误'],
  ['invalid-owner-token', '房主凭据无效'],
  ['room-not-found', '房间不存在'],
  ['invalid-password', '房间密码无效'],
  ['request-too-large', '请求内容过大'],
  ['login-required', '请先登录宠联网'],
  ['invalid-login', '宠联网登录身份无效'],
  ['room-server-unavailable', '房间服务器暂时不可用'],
  ['rate-limit-exceeded', '操作过于频繁，请稍后再试'],
  ['daily-upload-quota-exceeded', '今日宠物素材上传额度已用完'],
  ['abuse-protection-unavailable', '宠联网保护服务暂时不可用']
]);

function responseError(response, value, fallback) {
  const error = new Error(ERROR_MESSAGES.get(value?.error) || fallback);
  error.statusCode = response.status;
  error.code = value?.error;
  const retryAfterSeconds = Number(response.headers.get('retry-after'));
  if (Number.isSafeInteger(retryAfterSeconds) && retryAfterSeconds > 0) {
    error.retryAfterSeconds = retryAfterSeconds;
  }
  return error;
}

function normalizePetnetServerUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('请输入宠联网服务器地址');
  const withProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(withProtocol);
  if (!['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash ||
      (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('宠联网服务器地址必须是 http:// 或 https:// 的服务器根地址');
  }
  return url.toString().replace(/\/$/, '');
}

function normalizeRoomId(value) {
  const roomId = String(value || '').trim();
  if (!/^room_[A-Za-z0-9_-]{20,64}$/.test(roomId)) {
    throw new Error('房间 ID 无效');
  }
  return roomId;
}

function normalizeOptionalSecret(value, name, maximum = 256) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > maximum) {
    throw new Error(`${name}无效`);
  }
  return value;
}

function websocketUrl(serverUrl, path) {
  if (typeof path !== 'string' || !path.startsWith('/v1/rooms/')) {
    throw new Error('服务器返回了无效的房间连接地址');
  }
  const url = new URL(path, `${serverUrl}/`);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

function normalizeReturnedWebSocketUrl(value) {
  const url = new URL(String(value || ''));
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('服务器返回了无效的房间连接地址');
  }
  return url.toString();
}

function roomConnectionFromWebSocketUrl(value) {
  const websocket = new URL(String(value || ''));
  if (!['ws:', 'wss:'].includes(websocket.protocol) || websocket.username || websocket.password) {
    throw new Error('宠联网房间 WebSocket 地址无效');
  }
  const match = /^\/v1\/rooms\/(room_[A-Za-z0-9_-]{20,64})$/.exec(websocket.pathname);
  if (!match) throw new Error('房间不存在');
  const roomServerUrl = new URL(websocket.toString());
  roomServerUrl.protocol = websocket.protocol === 'wss:' ? 'https:' : 'http:';
  roomServerUrl.pathname = '/';
  roomServerUrl.search = '';
  roomServerUrl.hash = '';
  return {
    roomId: normalizeRoomId(match[1]),
    roomServerUrl: roomServerUrl.toString().replace(/\/$/, ''),
    websocketUrl: websocket.toString(),
    hasTicket: Boolean(websocket.searchParams.get('ticket'))
  };
}

async function requestJson(serverUrl, pathname, { method = 'GET', body, accessToken } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${serverUrl}${pathname}`, {
      method,
      redirect: 'error',
      signal: controller.signal,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw responseError(
        response,
        value,
        `宠联网请求失败（${response.status}）`
      );
    }
    return value;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('宠联网服务器响应超时');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function loginPetnet({ serverUrl: value, userId, displayName } = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  const session = await requestJson(serverUrl, '/v1/auth/login', {
    method: 'POST',
    body: { userId, displayName }
  });
  if (typeof session.accessToken !== 'string' || !session.accessToken) {
    throw new Error('宠联网登录响应无效');
  }
  return {
    ...session,
    serverUrl,
    ...(session.assetPublicBaseUrl
      ? { assetPublicBaseUrl: normalizeAssetPublicBaseUrl(session.assetPublicBaseUrl) }
      : {})
  };
}

async function lookupPetnetAsset({
  serverUrl: value,
  accessToken,
  asset
} = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  if (!accessToken) throw new Error('请先登录宠联网');
  const expectedAssetId = assetObjectKey(asset?.hash, asset?.mimeType);
  let result;
  try {
    result = await requestJson(
      serverUrl,
      `/v1/assets/${asset.hash}?mimeType=${encodeURIComponent(asset.mimeType)}`,
      { accessToken }
    );
  } catch (error) {
    // Control planes released before the hash lookup endpoint return 404.
    // Treat that as a cache miss so a newer dev client can still use the old PUT API.
    if (error.statusCode === 404) return null;
    throw error;
  }
  if (result.exists === false && result.hash === asset.hash && result.mimeType === asset.mimeType) {
    return null;
  }
  const publicBaseUrl = normalizeAssetPublicBaseUrl(result.publicBaseUrl);
  if (result.exists !== true || result.hash !== asset.hash || result.mimeType !== asset.mimeType ||
      result.assetId !== expectedAssetId) {
    throw new Error('宠物素材查询响应无效');
  }
  return {
    asset: {
      hash: asset.hash,
      mimeType: asset.mimeType,
      assetId: result.assetId,
      ...(asset.profile ? { profile: asset.profile } : {})
    },
    publicBaseUrl
  };
}

async function uploadPetnetAsset({
  serverUrl: value,
  accessToken,
  asset,
  fetchImpl = fetch
} = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  if (!accessToken) throw new Error('请先登录宠联网');
  const match = /^data:(image\/(?:png|jpeg|webp)|application\/zip);base64,([A-Za-z0-9+/=]+)$/i.exec(
    String(asset?.dataUrl || '')
  );
  if (!match) throw new Error('宠物素材格式无效');
  const mimeType = normalizeAssetMimeType(match[1]);
  const data = Buffer.from(match[2], 'base64');
  if (data.length < 1 || data.length > maxAssetBytes(mimeType)) {
    throw new Error('宠物素材超过格式大小限制');
  }
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  if (hash !== asset.hash) throw new Error('宠物素材校验失败');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${serverUrl}/v1/assets/${hash}`, {
      method: 'PUT',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': mimeType,
        'content-length': String(data.length)
      },
      body: data
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw responseError(response, result, `宠物素材上传失败（${response.status}）`);
    }
    const publicBaseUrl = normalizeAssetPublicBaseUrl(result.publicBaseUrl);
    if (result.hash !== hash || result.mimeType !== mimeType ||
        result.assetId !== assetObjectKey(hash, mimeType)) {
      throw new Error('宠物素材上传响应无效');
    }
    return {
      asset: {
        hash,
        mimeType,
        assetId: result.assetId,
        ...(asset.profile ? { profile: asset.profile } : {})
      },
      publicBaseUrl
    };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('宠物素材上传超时');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function createPetnetRoom({ serverUrl: value, password, accessToken } = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  const normalizedPassword = normalizeOptionalSecret(password, '房间密码', 128);
  const room = await requestJson(serverUrl, '/v1/rooms', {
    method: 'POST',
    body: normalizedPassword ? { password: normalizedPassword } : {},
    accessToken
  });
  return {
    ...room,
    serverUrl,
    websocketUrl: room.websocketUrl
      ? normalizeReturnedWebSocketUrl(room.websocketUrl)
      : websocketUrl(serverUrl, room.websocketPath)
  };
}

async function joinPetnetRoom({
  serverUrl: value,
  roomId: valueRoomId,
  password,
  accessToken
} = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  const roomId = normalizeRoomId(valueRoomId);
  const normalizedPassword = normalizeOptionalSecret(password, '房间密码', 128);
  const room = await requestJson(serverUrl, `/v1/rooms/${encodeURIComponent(roomId)}/connection-ticket`, {
    method: 'POST',
    body: normalizedPassword ? { password: normalizedPassword } : {},
    accessToken
  });
  return {
    ...room,
    serverUrl,
    websocketUrl: room.websocketUrl
      ? normalizeReturnedWebSocketUrl(room.websocketUrl)
      : websocketUrl(serverUrl, room.websocketPath)
  };
}

async function getPetnetRoom({
  serverUrl: value,
  roomId: valueRoomId,
  accessToken
} = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  const roomId = normalizeRoomId(valueRoomId);
  const room = await requestJson(
    serverUrl,
    `/v1/rooms/${encodeURIComponent(roomId)}`,
    { accessToken }
  );
  return { ...room, serverUrl };
}

async function issuePetnetRoomTicket({
  roomServerUrl: value,
  roomId: valueRoomId,
  password
} = {}) {
  const roomServerUrl = normalizePetnetServerUrl(value);
  const roomId = normalizeRoomId(valueRoomId);
  const normalizedPassword = normalizeOptionalSecret(password, '房间密码', 128);
  const room = await requestJson(
    roomServerUrl,
    `/v1/rooms/${encodeURIComponent(roomId)}/connection-ticket`,
    {
      method: 'POST',
      body: normalizedPassword ? { password: normalizedPassword } : {}
    }
  );
  return {
    ...room,
    roomId,
    roomServerUrl,
    websocketUrl: websocketUrl(roomServerUrl, room.websocketPath)
  };
}

async function removePetnetRoomPassword({
  serverUrl: value,
  roomId: valueRoomId,
  ownerToken: valueOwnerToken,
  accessToken
} = {}) {
  const serverUrl = normalizePetnetServerUrl(value);
  const roomId = normalizeRoomId(valueRoomId);
  const ownerToken = normalizeOptionalSecret(valueOwnerToken, '房主凭据', 512);
  if (!ownerToken) throw new Error('缺少房主凭据');
  return requestJson(serverUrl, `/v1/rooms/${encodeURIComponent(roomId)}/password`, {
    method: 'DELETE',
    accessToken,
    body: { ownerToken }
  });
}

module.exports = {
  createPetnetRoom,
  getPetnetRoom,
  issuePetnetRoomTicket,
  joinPetnetRoom,
  loginPetnet,
  lookupPetnetAsset,
  normalizeRoomId,
  normalizePetnetServerUrl,
  removePetnetRoomPassword,
  roomConnectionFromWebSocketUrl,
  uploadPetnetAsset,
  websocketUrl
};
