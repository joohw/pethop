import { createHash, randomUUID } from 'node:crypto';
import { PROTOCOL_VERSION } from '../src/protocol.mjs';

const baseUrl = new URL(process.argv[2] || 'https://api.pet-hop.online');
if (baseUrl.protocol !== 'https:' || baseUrl.pathname !== '/') {
  throw new Error('Smoke target must be an HTTPS origin');
}

const FETCH_TIMEOUT_MS = 10000;
const PUBLIC_ASSET_ATTEMPTS = 10;
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XOtWAAAAAElFTkSuQmCC',
  'base64'
);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function fetchWithTimeout(input, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(input, { ...options, signal: controller.signal });
    const body = await response.arrayBuffer();
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`HTTP request timed out after ${FETCH_TIMEOUT_MS} ms`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function jsonRequest(path, options = {}) {
  const response = await fetchWithTimeout(new URL(path, baseUrl), options);
  let value = null;
  try {
    value = await response.json();
  } catch {
    // Preserve the status in the error below when a proxy returns non-JSON.
  }
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${path} returned ${response.status}: ${JSON.stringify(value)}`);
  }
  return value;
}

async function expectJsonStatus(path, expectedStatus, options = {}) {
  const response = await fetchWithTimeout(new URL(path, baseUrl), options);
  let value = null;
  try {
    value = await response.json();
  } catch {
    // The status assertion below remains useful for a non-JSON edge response.
  }
  if (response.status !== expectedStatus) {
    throw new Error(
      `${options.method || 'GET'} ${path} returned ${response.status}, expected ${expectedStatus}: ${JSON.stringify(value)}`
    );
  }
  return value;
}

async function waitForReady() {
  let lastError;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const health = await jsonRequest('/healthz');
      if (health.ok === true && health.checks && Object.values(health.checks).every(Boolean)) {
        return health;
      }
      lastError = new Error(`health check is not ready: ${JSON.stringify(health)}`);
    } catch (error) {
      lastError = error;
    }
    await delay(2000);
  }
  throw lastError || new Error('Worker did not become ready');
}

async function uploadAndVerifyPublicAsset(authorization) {
  const hash = createHash('sha256').update(TINY_PNG).digest('hex');
  const expectedAssetId = `pet-assets/sha256/${hash.slice(0, 2)}/${hash}.png`;
  const uploaded = await jsonRequest(`/v1/assets/${hash}`, {
    method: 'PUT',
    headers: {
      authorization,
      'content-type': 'image/png',
      'content-length': String(TINY_PNG.byteLength)
    },
    body: TINY_PNG
  });

  if (uploaded?.hash !== hash || uploaded?.mimeType !== 'image/png' ||
      uploaded?.assetId !== expectedAssetId || typeof uploaded?.publicBaseUrl !== 'string') {
    throw new Error(`Asset upload returned an invalid reference: ${JSON.stringify(uploaded)}`);
  }

  const publicBaseUrl = new URL(`${uploaded.publicBaseUrl.replace(/\/+$/, '')}/`);
  if (publicBaseUrl.protocol !== 'https:' || publicBaseUrl.username || publicBaseUrl.password) {
    throw new Error('Asset upload returned an invalid public HTTPS base URL');
  }
  const publicAssetUrl = new URL(expectedAssetId, publicBaseUrl);

  let lastError;
  for (let attempt = 0; attempt < PUBLIC_ASSET_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchWithTimeout(publicAssetUrl, { redirect: 'error' });
      if (!response.ok) {
        throw new Error(`Public asset returned ${response.status}`);
      }
      const contentType = String(response.headers.get('content-type') || '').split(';')[0];
      if (contentType !== 'image/png') {
        throw new Error(`Public asset returned unexpected content type: ${contentType || '(missing)'}`);
      }
      const downloaded = Buffer.from(await response.arrayBuffer());
      const downloadedHash = createHash('sha256').update(downloaded).digest('hex');
      if (downloadedHash !== hash) {
        throw new Error(`Public asset hash mismatch: expected ${hash}, received ${downloadedHash}`);
      }
      return {
        publicAssetUrl: publicAssetUrl.href,
        asset: {
          hash,
          mimeType: uploaded.mimeType,
          assetId: uploaded.assetId
        }
      };
    } catch (error) {
      lastError = error;
      if (attempt + 1 < PUBLIC_ASSET_ATTEMPTS) await delay(1000);
    }
  }

  throw new Error(`Uploaded asset was not readable from the public URL: ${lastError?.message || 'unknown error'}`);
}

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error('WebSocket open timed out'));
    }, 10000);
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve(socket);
    }, { once: true });
    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('WebSocket connection failed'));
    }, { once: true });
  });
}

function nextJsonMessage(socket, predicate, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', onMessage);
      reject(new Error('Timed out waiting for the expected WebSocket message'));
    }, timeoutMs);
    const onMessage = (event) => {
      let value;
      try {
        value = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!predicate(value)) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', onMessage);
      resolve(value);
    };
    socket.addEventListener('message', onMessage);
  });
}

await waitForReady();
const suffix = randomUUID();
const login = await jsonRequest('/v1/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ userId: `smoke-${suffix}`, displayName: 'Deployment smoke test' })
});
const authorization = `Bearer ${login.accessToken}`;
const { publicAssetUrl, asset } = await uploadAndVerifyPublicAsset(authorization);
const roomPassword = `smoke-${suffix}`;
const room = await jsonRequest('/v1/rooms', {
  method: 'POST',
  headers: { authorization, 'content-type': 'application/json' },
  body: JSON.stringify({ password: roomPassword })
});
const deniedTicket = await expectJsonStatus(`/v1/rooms/${room.roomId}/connection-ticket`, 403, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: `${roomPassword}-wrong` })
});
if (deniedTicket?.error !== 'invalid-room-password') {
  throw new Error('Wrong room password did not return invalid-room-password');
}
const connection = await jsonRequest(`/v1/rooms/${room.roomId}/connection-ticket`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: roomPassword })
});
if (typeof connection.websocketUrl !== 'string' ||
    !new URL(connection.websocketUrl).searchParams.has('ticket')) {
  throw new Error('Password room did not return a ticketed WebSocket URL');
}

const socket = await openSocket(connection.websocketUrl);
let peer = null;
try {
  socket.send(JSON.stringify({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    userId: `smoke-${suffix}`,
    petId: `smoke-${suffix}`,
    displayName: 'Deployment smoke test',
    asset
  }));

  let joined = false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await jsonRequest(`/v1/rooms/${room.roomId}`, {
      headers: { authorization }
    });
    if (status.memberCount === 1 &&
        Array.isArray(status.assets) &&
        status.assets.some((candidate) => candidate.hash === asset.hash &&
          candidate.assetId === asset.assetId)) {
      joined = true;
      break;
    }
    await delay(250);
  }
  if (!joined) {
    throw new Error('WebSocket hello did not register the member and verified R2 asset');
  }

  peer = await openSocket(connection.websocketUrl);
  peer.send(JSON.stringify({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    userId: `smoke-peer-${suffix}`,
    petId: `smoke-peer-${suffix}`,
    displayName: 'Deployment smoke peer'
  }));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await jsonRequest(`/v1/rooms/${room.roomId}`, {
      headers: { authorization }
    });
    if (status.memberCount === 2) break;
    if (attempt === 19) throw new Error('Second WebSocket hello did not register');
    await delay(250);
  }

  const replicatedSnapshot = nextJsonMessage(peer, (message) =>
    message.type === 'pet.snapshot' && message.pet?.petId === `smoke-${suffix}`
  );
  socket.send(JSON.stringify({
    type: 'pet.snapshot',
    pet: {
      ownerId: `smoke-${suffix}`,
      petId: `smoke-${suffix}`,
      displayName: 'Deployment smoke test',
      seq: 1,
      state: 'idle',
      space: { u: 0.25, v: 0.5 },
      assetHash: asset.hash,
      asset
    }
  }));
  const replicated = await replicatedSnapshot;
  if (replicated.pet?.asset?.hash !== asset.hash ||
      replicated.pet?.asset?.assetId !== asset.assetId) {
    throw new Error('Verified R2 asset was not replicated to the second socket');
  }
} finally {
  peer?.close(1000, 'smoke-complete');
  socket.close(1000, 'smoke-complete');
}

console.log(JSON.stringify({
  ok: true,
  origin: baseUrl.origin,
  roomId: room.roomId,
  publicAssetUrl
}));
