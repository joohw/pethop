import { createHash } from 'node:crypto';
import { env, exports } from 'cloudflare:workers';
import {
  evictDurableObject,
  reset,
  runDurableObjectAlarm,
  runInDurableObject
} from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import worker from '../src/index.mjs';
import { RelayRoomCore } from '../src/relay-room-core.mjs';

const sockets = new Set();

afterEach(async () => {
  for (const socket of sockets) {
    try {
      socket.close(1000, 'test-finished');
    } catch {
      // The peer may already have closed.
    }
  }
  sockets.clear();
  await reset();
});

async function call(path, {
  method = 'GET',
  token,
  body,
  headers = {},
  envOverrides = null
} = {}) {
  const request = new Request(`https://api.pet-hop.online${path}`, {
    method,
    headers: {
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const response = envOverrides
    ? await worker.fetch(request, { ...env, ...envOverrides })
    : await exports.default.fetch(request);
  const value = await response.json();
  return { response, value };
}

async function login() {
  const { response, value } = await call('/v1/auth/login', {
    method: 'POST',
    body: { userId: 'user-a', displayName: 'Alice' }
  });
  expect(response.status).toBe(200);
  return value.accessToken;
}

async function createRoom({ password } = {}) {
  const token = await login();
  const { response, value } = await call('/v1/rooms', {
    method: 'POST',
    token,
    body: password ? { password } : {}
  });
  expect(response.status).toBe(201);
  return { token, room: value };
}

async function connect(websocketUrl) {
  const url = new URL(websocketUrl);
  url.protocol = 'https:';
  const response = await exports.default.fetch(new Request(url, {
    headers: { Upgrade: 'websocket' }
  }));
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  socket.accept();
  sockets.add(socket);
  return socket;
}

function nextMessage(socket, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', onMessage);
      reject(new Error('timed out waiting for websocket message'));
    }, 3000);
    const onMessage = (event) => {
      const value = JSON.parse(String(event.data));
      if (!predicate(value)) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', onMessage);
      resolve(value);
    };
    socket.addEventListener('message', onMessage);
  });
}

function nextClose(socket) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('timed out waiting for websocket close')), 3000);
    socket.addEventListener('close', (event) => {
      clearTimeout(timeout);
      resolve(event);
    }, { once: true });
  });
}

function hello(socket, userId, petId) {
  socket.send(JSON.stringify({
    type: 'hello',
    protocolVersion: 21,
    userId,
    petId,
    displayName: userId
  }));
}

function snapshot(ownerId, petId, seq, extra = {}) {
  return {
    type: 'pet.snapshot',
    pet: {
      ownerId,
      petId,
      seq,
      state: 'idle',
      space: { u: 0.25, v: 0.5 },
      ...extra
    }
  };
}

describe('PetHop Cloudflare backend', () => {
  it('reports configuration readiness instead of a false-positive health check', async () => {
    const ready = await call('/healthz');
    expect(ready.response.status).toBe(200);
    expect(ready.value).toMatchObject({
      ok: true,
      checks: {
        controlSecret: true,
        roomSecret: true,
        roomBinding: true,
        assetBinding: true,
        assetPublicBaseUrl: true
      }
    });

    const response = await worker.fetch(new Request('https://api.pet-hop.online/healthz'), {
      ...env,
      CONTROL_SECRET: ''
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: 'server-not-configured',
      checks: { controlSecret: false }
    });

    const missingGuard = await worker.fetch(
      new Request('https://api.pet-hop.online/healthz'),
      { ...env, ABUSE_GUARDS: null }
    );
    expect(missingGuard.status).toBe(503);
    expect(await missingGuard.json()).toMatchObject({
      ok: false,
      checks: { abuseGuardBinding: false }
    });

    const deniedWithoutGuard = await worker.fetch(new Request(
      'https://api.pet-hop.online/v1/auth/login',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '203.0.113.199'
        },
        body: JSON.stringify({ userId: 'user-a', displayName: 'Alice' })
      }
    ), { ...env, ABUSE_GUARDS: null });
    expect(deniedWithoutGuard.status).toBe(503);
    expect(await deniedWithoutGuard.json()).toEqual({
      error: 'abuse-protection-unavailable'
    });
  });

  it('keeps exact abuse counters across isolates and removes expired guard state', async () => {
    const guardId = env.ABUSE_GUARDS.idFromName('test-abuse-guard-persistence');
    const guard = env.ABUSE_GUARDS.get(guardId);
    const rules = [{ name: 'test.minute', limit: 2, windowMs: 60_000 }];

    expect(await guard.consume(rules)).toMatchObject({ allowed: true, remaining: 1 });
    expect(await guard.consume(rules)).toMatchObject({ allowed: true, remaining: 0 });
    await evictDurableObject(guard);

    const restored = env.ABUSE_GUARDS.get(guardId);
    expect(await restored.consume(rules)).toMatchObject({
      allowed: false,
      counter: 'test.minute',
      remaining: 0
    });
    await runInDurableObject(restored, (instance) => {
      instance.ctx.storage.sql.exec(
        'UPDATE guard_state SET counters = ?, expires_at = 0 WHERE id = 1',
        JSON.stringify({
          'test.minute': { windowStartedAt: 0, expiresAt: 0, used: 2 }
        })
      );
    });
    expect(await runDurableObjectAlarm(restored)).toBe(true);
    expect(await restored.consume(rules)).toMatchObject({ allowed: true, remaining: 1 });
  });

  it('rate limits login attempts globally and returns Retry-After', async () => {
    const options = {
      method: 'POST',
      headers: { 'cf-connecting-ip': '203.0.113.201' },
      body: { userId: 'limited-login', displayName: 'Limited' },
      envOverrides: {
        LOGIN_MINUTE_LIMIT: '2',
        LOGIN_IP_DAILY_LIMIT: '10'
      }
    };
    expect((await call('/v1/auth/login', options)).response.status).toBe(200);
    expect((await call('/v1/auth/login', options)).response.status).toBe(200);
    const denied = await call('/v1/auth/login', options);
    expect(denied.response.status).toBe(429);
    expect(denied.value.error).toBe('rate-limit-exceeded');
    expect(Number(denied.response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('applies room creation quota to a session user across source IPs', async () => {
    const token = await login();
    const envOverrides = { ROOM_CREATE_USER_DAILY_LIMIT: '1' };
    const first = await call('/v1/rooms', {
      method: 'POST',
      token,
      body: {},
      headers: { 'cf-connecting-ip': '203.0.113.211' },
      envOverrides
    });
    expect(first.response.status).toBe(201);
    const denied = await call('/v1/rooms', {
      method: 'POST',
      token,
      body: {},
      headers: { 'cf-connecting-ip': '203.0.113.212' },
      envOverrides
    });
    expect(denied.response.status).toBe(429);
    expect(denied.value.error).toBe('rate-limit-exceeded');
  });

  it('limits password ticket attempts per room before repeated scrypt work', async () => {
    const { room } = await createRoom({ password: 'owl-secret' });
    const envOverrides = { ROOM_TICKET_ROOM_DAILY_LIMIT: '1' };
    const first = await call(`/v1/rooms/${room.roomId}/connection-ticket`, {
      method: 'POST',
      body: { password: 'wrong' },
      headers: { 'cf-connecting-ip': '203.0.113.221' },
      envOverrides
    });
    expect(first.response.status).toBe(403);
    const denied = await call(`/v1/rooms/${room.roomId}/connection-ticket`, {
      method: 'POST',
      body: { password: 'wrong-again' },
      headers: { 'cf-connecting-ip': '203.0.113.222' },
      envOverrides
    });
    expect(denied.response.status).toBe(429);
    expect(denied.value.error).toBe('rate-limit-exceeded');
  });

  it('enforces a user upload byte quota across source IPs before writing R2', async () => {
    const token = await login();
    const upload = async (data, ip) => {
      const hash = createHash('sha256').update(data).digest('hex');
      const response = await worker.fetch(new Request(
        `https://api.pet-hop.online/v1/assets/${hash}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${token}`,
            'cf-connecting-ip': ip,
            'content-type': 'image/png',
            'content-length': String(data.byteLength)
          },
          body: data
        }
      ), {
        ...env,
        ASSET_UPLOAD_USER_DAILY_BYTES: '6'
      });
      return { response, value: await response.json(), hash };
    };

    const first = await upload(new Uint8Array([1, 2, 3, 4]), '203.0.113.231');
    expect(first.response.status).toBe(200);
    const second = await upload(new Uint8Array([5, 6, 7, 8]), '203.0.113.232');
    expect(second.response.status).toBe(429);
    expect(second.value.error).toBe('daily-upload-quota-exceeded');
    expect(Number(second.response.headers.get('retry-after'))).toBeGreaterThan(0);
    const secondKey = `pet-assets/sha256/${second.hash.slice(0, 2)}/${second.hash}.png`;
    expect(await env.PET_ASSETS.head(secondKey)).toBeNull();
  });

  it('rate limits authenticated reads, password changes and websocket upgrades', async () => {
    const { token, room } = await createRoom({ password: 'entry-limit-secret' });
    const hash = '0'.repeat(64);

    const firstLookup = await call(`/v1/assets/${hash}?mimeType=image%2Fpng`, {
      token,
      headers: { 'cf-connecting-ip': '203.0.113.241' },
      envOverrides: { ENTRY_USER_DAILY_LIMIT: '1' }
    });
    expect(firstLookup.response.status).toBe(200);
    const blockedLookup = await call(`/v1/assets/${hash}?mimeType=image%2Fpng`, {
      token,
      headers: { 'cf-connecting-ip': '203.0.113.242' },
      envOverrides: { ENTRY_USER_DAILY_LIMIT: '1' }
    });
    expect(blockedLookup.response.status).toBe(429);

    const firstStatus = await call(`/v1/rooms/${room.roomId}`, {
      token,
      headers: { 'cf-connecting-ip': '203.0.113.243' },
      envOverrides: { ENTRY_USER_DAILY_LIMIT: '1' }
    });
    expect(firstStatus.response.status).toBe(200);
    const blockedStatus = await call(`/v1/rooms/${room.roomId}`, {
      token,
      headers: { 'cf-connecting-ip': '203.0.113.244' },
      envOverrides: { ENTRY_USER_DAILY_LIMIT: '1' }
    });
    expect(blockedStatus.response.status).toBe(429);

    const firstDelete = await call(`/v1/rooms/${room.roomId}/password`, {
      method: 'DELETE',
      token,
      body: { ownerToken: 'invalid-owner-token' },
      headers: { 'cf-connecting-ip': '203.0.113.245' },
      envOverrides: { ENTRY_ROOM_DAILY_LIMIT: '1' }
    });
    expect(firstDelete.response.status).toBe(401);
    const blockedDelete = await call(`/v1/rooms/${room.roomId}/password`, {
      method: 'DELETE',
      token,
      body: { ownerToken: room.ownerToken },
      headers: { 'cf-connecting-ip': '203.0.113.246' },
      envOverrides: { ENTRY_ROOM_DAILY_LIMIT: '1' }
    });
    expect(blockedDelete.response.status).toBe(429);

    const upgradeUrl = room.websocketUrl.replace(/^wss:/, 'https:');
    const firstUpgrade = await worker.fetch(new Request(upgradeUrl, {
      headers: {
        Upgrade: 'websocket',
        'cf-connecting-ip': '203.0.113.247'
      }
    }), { ...env, ENTRY_ROOM_DAILY_LIMIT: '1' });
    expect(firstUpgrade.status).toBe(101);
    firstUpgrade.webSocket.accept();
    sockets.add(firstUpgrade.webSocket);

    const blockedUpgrade = await worker.fetch(new Request(upgradeUrl, {
      headers: {
        Upgrade: 'websocket',
        'cf-connecting-ip': '203.0.113.248'
      }
    }), { ...env, ENTRY_ROOM_DAILY_LIMIT: '1' });
    expect(blockedUpgrade.status).toBe(429);
    expect(await blockedUpgrade.json()).toEqual({ error: 'rate-limit-exceeded' });
  });

  it('keeps the HTTP contract and stores content-addressed assets in R2', async () => {
    const { token, room } = await createRoom({ password: 'owl-secret' });
    expect(room.roomServerUrl).toBe('https://api.pet-hop.online');
    expect(room.websocketUrl).toMatch(/^wss:\/\/api\.pet-hop\.online\/v1\/rooms\/room_/);
    expect(room.websocketUrl).toContain('?ticket=');

    const wrong = await call(`/v1/rooms/${room.roomId}/connection-ticket`, {
      method: 'POST',
      body: { password: 'wrong' }
    });
    expect(wrong.response.status).toBe(403);
    expect(wrong.value.error).toBe('invalid-room-password');

    const joined = await call(`/v1/rooms/${room.roomId}/connection-ticket`, {
      method: 'POST',
      body: { password: 'owl-secret' }
    });
    expect(joined.response.status).toBe(200);
    expect(joined.value.websocketUrl).toContain('?ticket=');

    const data = new TextEncoder().encode('pethop-r2-test');
    const hash = createHash('sha256').update(data).digest('hex');
    const uploadResponse = await exports.default.fetch(new Request(
      `https://api.pet-hop.online/v1/assets/${hash}`,
      {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'image/png',
          'content-length': String(data.byteLength)
        },
        body: data
      }
    ));
    expect(uploadResponse.status).toBe(200);
    const uploaded = await uploadResponse.json();
    expect(uploaded.assetId).toMatch(new RegExp(`${hash}\\.png$`));
    expect(await env.PET_ASSETS.head(uploaded.assetId)).not.toBeNull();

    const lookup = await call(`/v1/assets/${hash}?mimeType=image%2Fpng`, { token });
    expect(lookup.value).toMatchObject({ exists: true, hash, mimeType: 'image/png' });
  });

  it('restores websocket identity, frame sequence and game recovery after eviction', async () => {
    const { room } = await createRoom();
    const first = await connect(room.websocketUrl);
    const second = await connect(room.websocketUrl);
    hello(first, 'owner-a', 'pet-a');
    hello(second, 'owner-b', 'pet-b');

    const firstFramePromise = nextMessage(second, (message) => message.type === 'room.frame');
    first.send(JSON.stringify(snapshot('owner-a', 'pet-a', 1)));
    const firstFrame = await firstFramePromise;
    expect(firstFrame.seq).toBe(1);
    expect(firstFrame.snapshots[0].seq).toBe(1);

    const gameStart = {
      eventId: 'event-start',
      gameId: 'runner',
      sessionId: 'session-one',
      actorPetId: 'pet-a',
      actorOwnerId: 'owner-a',
      seq: 1,
      sentAt: Date.now(),
      kind: 'session.start',
      payload: { seed: 7, fixedHz: 120, rules: {} }
    };
    const gamePromise = nextMessage(second, (message) =>
      message.type === 'game.event' && message.event.kind === 'session.start'
    );
    first.send(JSON.stringify({ type: 'game.event', event: gameStart }));
    expect((await gamePromise).event.payload).toMatchObject({
      authorityPetId: 'pet-a',
      authorityEpoch: 1
    });

    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    await evictDurableObject(stub, { webSockets: 'hibernate' });

    const secondFramePromise = nextMessage(second, (message) => message.type === 'room.frame');
    first.send(JSON.stringify(snapshot('owner-a', 'pet-a', 2)));
    const secondFrame = await secondFramePromise;
    expect(secondFrame.seq).toBe(2);
    expect(secondFrame.snapshots[0].seq).toBe(2);

    const newcomer = await connect(room.websocketUrl);
    const recoveredGame = nextMessage(newcomer, (message) =>
      message.type === 'game.event' && message.event.kind === 'session.start'
    );
    hello(newcomer, 'owner-c', 'pet-c');
    expect((await recoveredGame).event.sessionId).toBe('session-one');
  });

  it('rejects invalid hello identities without consuming room capacity', async () => {
    const { token, room } = await createRoom();
    const emptyPet = await connect(room.websocketUrl);
    const emptyClosed = nextClose(emptyPet);
    hello(emptyPet, 'owner-a', '');
    expect((await emptyClosed).code).toBe(1008);

    const oversizedUser = await connect(room.websocketUrl);
    const oversizedClosed = nextClose(oversizedUser);
    hello(oversizedUser, 'x'.repeat(101), 'pet-b');
    expect((await oversizedClosed).code).toBe(1008);

    const binaryClient = await connect(room.websocketUrl);
    const binaryClosed = nextClose(binaryClient);
    binaryClient.send(new Uint8Array([123, 125]));
    expect((await binaryClosed).code).toBe(1003);

    const status = await call(`/v1/rooms/${room.roomId}`, { token });
    expect(status.response.status).toBe(200);
    expect(status.value.memberCount).toBe(0);
  });

  it('broadcasts snapshots at frame cadence but checkpoints them at most once per window', async () => {
    const { token, room } = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    const socket = await connect(room.websocketUrl);
    hello(socket, 'owner-a', 'pet-a');

    await runInDurableObject(stub, (instance) => {
      instance.persistRuntimeCalls = 0;
      const persistRuntime = instance.persistRuntime.bind(instance);
      instance.persistRuntime = async (...args) => {
        instance.persistRuntimeCalls += 1;
        return persistRuntime(...args);
      };
    });
    for (let seq = 1; seq <= 10; seq += 1) {
      socket.send(JSON.stringify(snapshot('owner-a', 'pet-a', seq)));
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await runInDurableObject(stub, (instance) => instance.persistRuntimeCalls)).toBe(0);

    socket.send('{not-json');
    socket.send(JSON.stringify({ type: 'pet.snapshot', pet: null }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await runInDurableObject(stub, (instance) => instance.persistRuntimeCalls)).toBe(0);

    const hash = 'b'.repeat(64);
    socket.send(JSON.stringify(snapshot('owner-a', 'pet-a', 11, {
      asset: {
        hash,
        mimeType: 'image/webp',
        assetId: `pet-assets/sha256/bb/${hash}.webp`
      }
    })));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await call(`/v1/rooms/${room.roomId}`, { token });
    expect(status.value.assets).toEqual([]);

    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(await runInDurableObject(stub, (instance) => instance.persistRuntimeCalls)).toBe(1);
  });

  it('persists managed assets immediately in a separate record with recovery markers', async () => {
    const { room } = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    const socket = await connect(room.websocketUrl);
    hello(socket, 'owner-a', 'pet-a');

    const assetHash = 'c'.repeat(64);
    const assetId = `pet-assets/sha256/cc/${assetHash}.webp`;
    await env.PET_ASSETS.put(assetId, new Uint8Array([1]), {
      httpMetadata: { contentType: 'image/webp' },
      customMetadata: { sha256: assetHash }
    });
    socket.send(JSON.stringify(snapshot('owner-a', 'pet-a', 1, {
      asset: {
        hash: assetHash,
        mimeType: 'image/webp',
        assetId,
        ignoredPadding: 'not-persisted'
      }
    })));
    await new Promise((resolve) => setTimeout(resolve, 150));

    const stored = await runInDurableObject(stub, async (instance) => {
      const runtime = await instance.ctx.storage.get('runtime');
      const assets = await instance.ctx.storage.get('assets');
      return {
        runtimeHasEmbeddedAssets: Object.hasOwn(runtime, 'assets'),
        pendingPetIds: runtime.pendingSnapshots.map(([petId]) => petId),
        assets,
        runtimeDirty: instance.runtimeIsDirty(),
        assetsDirty: instance.assetsAreDirty()
      };
    });
    expect(stored.runtimeHasEmbeddedAssets).toBe(false);
    expect(stored.pendingPetIds).toEqual(['pet-a']);
    expect(stored.assets).toEqual([[
      'pet-a',
      { hash: assetHash, mimeType: 'image/webp', assetId }
    ]]);
    expect(stored.runtimeDirty).toBe(true);
    expect(stored.assetsDirty).toBe(false);

    socket.close(1000, 'done');
    sockets.delete(socket);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const afterDisconnect = await runInDurableObject(stub, async (instance) => ({
      runtime: await instance.ctx.storage.get('runtime'),
      assets: await instance.ctx.storage.get('assets'),
      dirty: instance.runtimeIsDirty()
    }));
    expect(afterDisconnect.runtime.pets).toEqual([]);
    expect(afterDisconnect.runtime.pendingSnapshots).toEqual([]);
    expect(afterDisconnect.assets).toEqual([]);
    expect(afterDisconnect.dirty).toBe(false);
  });

  it('persists lifecycle and checkpoint events immediately but coalesces game frames', () => {
    const core = new RelayRoomCore();
    const connection = {
      meta: {
        authenticated: true,
        connectionId: 'connection-a',
        userId: 'owner-a',
        petId: 'pet-a',
        displayName: 'Alice'
      }
    };
    const io = {
      maxMembers: 16,
      now: () => 1,
      randomUUID: () => 'server-event',
      connections: () => [connection],
      persistMeta: () => {},
      close: () => {},
      send: () => true,
      broadcast: () => 1
    };
    const send = (event) => core.handleMessage(
      connection,
      JSON.stringify({ type: 'game.event', event }),
      io
    );
    const base = {
      gameId: 'runner',
      sessionId: 'session-one',
      actorPetId: 'pet-a',
      actorOwnerId: 'owner-a',
      sentAt: 1
    };

    expect(send({
      ...base,
      eventId: 'start',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 7, fixedHz: 120, rules: {} }
    })).toMatchObject({ accepted: true, dirty: true, persistNow: true });
    expect(send({
      ...base,
      eventId: 'frame',
      seq: 2,
      kind: 'authority.frame',
      payload: {
        authorityPetId: 'pet-a',
        authorityEpoch: 1,
        sceneTick: 1,
        actors: []
      }
    })).toMatchObject({ accepted: true, dirty: true, persistNow: false });
    expect(send({
      ...base,
      eventId: 'checkpoint',
      seq: 3,
      kind: 'checkpoint',
      payload: {
        authorityPetId: 'pet-a',
        authorityEpoch: 1,
        checkpointVersion: 1,
        sceneTick: 2,
        world: {},
        actors: []
      }
    })).toMatchObject({ accepted: true, dirty: true, persistNow: true });
  });

  it('keeps a newer generation dirty when state changes during a storage write', async () => {
    const { room } = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    const state = await runInDurableObject(stub, async (instance) => {
      instance.markRuntimeDirty({ assets: true });
      const previousQueuePersistence = instance.queuePersistence;
      let injectedMutation = false;
      instance.queuePersistence = async (operation) => {
        const pending = operation();
        if (!injectedMutation) {
          injectedMutation = true;
          instance.markRuntimeDirty({ assets: true });
        }
        return pending;
      };
      try {
        await instance.persistRuntime(true);
      } finally {
        instance.queuePersistence = previousQueuePersistence;
      }
      return {
        runtimeGeneration: instance.runtimeGeneration,
        persistedRuntimeGeneration: instance.persistedRuntimeGeneration,
        assetGeneration: instance.assetGeneration,
        persistedAssetGeneration: instance.persistedAssetGeneration,
        runtimeDirty: instance.runtimeIsDirty(),
        assetsDirty: instance.assetsAreDirty()
      };
    });
    expect(state).toEqual({
      runtimeGeneration: 2,
      persistedRuntimeGeneration: 1,
      assetGeneration: 2,
      persistedAssetGeneration: 1,
      runtimeDirty: true,
      assetsDirty: true
    });
  });

  it('drops droppable frames for slow clients and serializes broadcasts once', async () => {
    const { room } = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    const result = await runInDurableObject(stub, (instance) => {
      const sent = [];
      const closed = [];
      const connection = (connectionId, bufferedAmount) => ({
        meta: { authenticated: true, connectionId },
        socket: {
          readyState: 1,
          bufferedAmount,
          send: (value) => sent.push([connectionId, value]),
          close: (code, reason) => closed.push([connectionId, code, reason])
        }
      });
      const previousConnections = instance.connections;
      const previousStringify = JSON.stringify;
      let serializations = 0;
      instance.connections = () => [
        connection('fast', 0),
        connection('slow', 512 * 1024),
        connection('stalled', 2 * 1024 * 1024)
      ];
      JSON.stringify = (...args) => {
        serializations += 1;
        return previousStringify(...args);
      };
      try {
        const beforeDrops = instance.core.performance.backpressureDrops;
        const sentCount = instance.broadcast({
          type: 'room.frame',
          seq: 1,
          snapshots: [],
          poses: []
        }, null, { droppable: true });
        return {
          sentCount,
          serializations,
          sentConnections: sent.map(([connectionId]) => connectionId),
          closed,
          dropped: instance.core.performance.backpressureDrops - beforeDrops
        };
      } finally {
        instance.connections = previousConnections;
        JSON.stringify = previousStringify;
      }
    });
    expect(result).toEqual({
      sentCount: 1,
      serializations: 1,
      sentConnections: ['fast'],
      closed: [['stalled', 1013, 'slow-client']],
      dropped: 2
    });
  });

  it('expires pending rooms by alarm and rejects oversized persisted snapshots', async () => {
    const { room } = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.roomId));
    const socket = await connect(room.websocketUrl);
    hello(socket, 'owner-a', 'pet-a');
    socket.send(JSON.stringify(snapshot('owner-a', 'pet-a', 1, {
      ignoredPadding: 'x'.repeat(12 * 1024)
    })));

    await new Promise((resolve) => setTimeout(resolve, 100));
    const hasPet = await runInDurableObject(stub, (instance) =>
      instance.core.pets.has('pet-a')
    );
    expect(hasPet).toBe(false);

    const assetHash = 'a'.repeat(64);
    const assetId = `pet-assets/sha256/aa/${assetHash}.webp`;
    await env.PET_ASSETS.put(assetId, new Uint8Array([1]), {
      httpMetadata: { contentType: 'image/webp' },
      customMetadata: { sha256: assetHash }
    });
    socket.send(JSON.stringify(snapshot('owner-a', 'pet-a', 2, {
      asset: {
        hash: assetHash,
        mimeType: 'image/webp',
        assetId,
        padding: 'x'.repeat(12 * 1024)
      }
    })));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const acceptedManagedAsset = await runInDurableObject(stub, (instance) => ({
      petSeq: instance.core.pets.get('pet-a')?.seq,
      assetHash: instance.core.assets.get('pet-a')?.hash
    }));
    expect(acceptedManagedAsset).toEqual({ petSeq: 2, assetHash });

    socket.close(1000, 'done');
    sockets.delete(socket);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await runInDurableObject(stub, async (instance) => {
      instance.room.expiresAt = 0;
      await instance.persistRoom();
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await stub.describe()).error).toBe('room-not-found');
  });
});
