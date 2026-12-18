const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { WebSocket } = require('ws');
const { PetNetworkClient } = require('../src/network-client');
const { PROTOCOL_VERSION } = require('../src/network-protocol');
const { assetObjectKey } = require('../src/pet-asset-reference');
const {
  DEFAULT_EMPTY_ROOM_TTL_MS,
  DEFAULT_MAX_ROOM_MEMBERS,
  DEFAULT_PORT,
  createEphemeralRoomServer
} = require('../server/room-server/room-server');

test('petnet room node uses its independent port by default', () => {
  assert.equal(DEFAULT_PORT, 17001);
  assert.equal(DEFAULT_EMPTY_ROOM_TTL_MS, 3 * 60 * 1000);
  assert.equal(DEFAULT_MAX_ROOM_MEMBERS, 16);
});

function waitUntil(predicate, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const check = () => {
      if (predicate()) return resolve();
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error('condition timed out'));
        return;
      }
      setTimeout(check, 10);
    };
    check();
  });
}

function openWebSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function rejectedWebSocketStatus(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode));
    socket.once('open', () => reject(new Error('WebSocket connection was unexpectedly accepted')));
    socket.once('error', () => {});
  });
}

function closeWebSocket(socket) {
  if (!socket || socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    socket.once('close', resolve);
    socket.close(1000, 'test-complete');
  });
}

function waitForClose(socket) {
  return new Promise((resolve) => {
    socket.once('close', (code, reason) => resolve({ code, reason: reason.toString('utf8') }));
  });
}

function sendHello(socket, suffix, asset = null) {
  socket.send(JSON.stringify({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    userId: `owner-${suffix}`,
    petId: `pet-${suffix}`,
    displayName: suffix,
    ...(asset ? { asset } : {})
  }));
}

async function issueRoom(baseUrl, password) {
  const response = await fetch(`${baseUrl}/v1/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(password === undefined ? {} : { password })
  });
  assert.equal(response.status, 201);
  return response.json();
}

test('ephemeral room server isolates rooms and deletes them when empty', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'test-secret-that-is-at-least-thirty-two-bytes',
    emptyRoomTtlMs: 0
  });
  const sockets = [];
  try {
    const address = await roomServer.listen();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const wsBaseUrl = `ws://127.0.0.1:${address.port}`;
    const health = await fetch(`${baseUrl}/healthz`).then((response) => response.json());
    assert.equal(typeof health.performance.receivedMessagesPerSecond, 'number');
    assert.equal(typeof health.performance.eventLoopLagMs, 'number');
    assert.equal(typeof health.performance.rssBytes, 'number');
    const roomA = await issueRoom(baseUrl);
    const roomB = await issueRoom(baseUrl);
    assert.equal(roomA.connectionTicket, undefined);
    assert.equal(roomA.websocketPath, `/v1/rooms/${roomA.roomId}`);

    assert.equal(roomServer.registry.status().roomCount, 0);

    const alpha = await openWebSocket(`${wsBaseUrl}${roomA.websocketPath}`);
    const beta = await openWebSocket(`${wsBaseUrl}${roomA.websocketPath}`);
    const gamma = await openWebSocket(`${wsBaseUrl}${roomB.websocketPath}`);
    sockets.push(alpha, beta, gamma);
    const alphaHash = 'a'.repeat(64);
    const alphaAsset = {
      hash: alphaHash,
      mimeType: 'image/webp',
      assetId: assetObjectKey(alphaHash, 'image/webp')
    };
    sendHello(alpha, 'alpha', alphaAsset);
    sendHello(beta, 'beta');
    sendHello(gamma, 'gamma');
    await waitUntil(() => roomServer.registry.status().roomCount === 2);
    const roomStatus = await fetch(`${baseUrl}/v1/rooms/${roomA.roomId}`)
      .then((response) => response.json());
    assert.deepEqual(roomStatus.assets, [alphaAsset]);

    const betaMessages = [];
    const gammaMessages = [];
    beta.on('message', (data) => betaMessages.push(JSON.parse(data.toString('utf8'))));
    gamma.on('message', (data) => gammaMessages.push(JSON.parse(data.toString('utf8'))));
    alpha.send(JSON.stringify({
      type: 'pet.snapshot',
      pet: {
        ownerId: 'owner-alpha',
        petId: 'pet-alpha',
        seq: 1,
        state: 'idle',
        space: { u: 0.25, v: 0.5 }
      }
    }));

    await waitUntil(() => betaMessages.some((message) =>
      (message.type === 'pet.snapshot' && message.pet.petId === 'pet-alpha') ||
      (message.type === 'room.frame' &&
        message.snapshots.some((pet) => pet.petId === 'pet-alpha'))
    ));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(gammaMessages.some((message) => message.pet?.petId === 'pet-alpha'), false);

    await closeWebSocket(gamma);
    await waitUntil(() => roomServer.registry.status().roomCount === 1);
    assert.equal(roomServer.registry.rooms.has(roomB.roomId), false);

    await Promise.all([closeWebSocket(alpha), closeWebSocket(beta)]);
    await waitUntil(() => roomServer.registry.status().roomCount === 0);
    assert.equal(roomServer.registry.status().connectionCount, 0);
    assert.equal(roomServer.access.rooms.has(roomA.roomId), false);
  } finally {
    await Promise.all(sockets.map(closeWebSocket));
    await roomServer.close();
  }
});

test('empty public room grace period allows a disconnected client to reconnect without a ticket', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'reconnect-test-secret-at-least-thirty-two-bytes',
    emptyRoomTtlMs: 100
  });
  try {
    const address = await roomServer.listen();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const room = await issueRoom(baseUrl);
    const first = await openWebSocket(`ws://127.0.0.1:${address.port}${room.websocketPath}`);
    sendHello(first, 'reconnect-first');
    await closeWebSocket(first);

    assert.equal(roomServer.registry.status().roomCount, 1);
    const ticketResponse = await fetch(
      `${baseUrl}/v1/rooms/${room.roomId}/connection-ticket`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      }
    );
    assert.equal(ticketResponse.status, 200);
    const connection = await ticketResponse.json();
    assert.equal(connection.connectionTicket, undefined);
    assert.equal(connection.websocketPath, `/v1/rooms/${room.roomId}`);
    const second = await openWebSocket(
      `ws://127.0.0.1:${address.port}${connection.websocketPath}`
    );
    sendHello(second, 'reconnect-second');
    await closeWebSocket(second);
    await waitUntil(() => roomServer.registry.status().roomCount === 0);
  } finally {
    await roomServer.close();
  }
});

test('ephemeral rooms expose and enforce a 16-member limit by unique petId', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'member-limit-test-secret-at-least-thirty-two-bytes',
    emptyRoomTtlMs: 0
  });
  const sockets = [];
  try {
    const address = await roomServer.listen();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const wsBaseUrl = `ws://127.0.0.1:${address.port}`;
    const room = await issueRoom(baseUrl);
    assert.deepEqual(
      { memberCount: room.memberCount, maxMembers: room.maxMembers, full: room.full },
      { memberCount: 0, maxMembers: 16, full: false }
    );

    for (let index = 0; index < 16; index += 1) {
      const socket = await openWebSocket(`${wsBaseUrl}${room.websocketPath}`);
      sockets.push(socket);
      sendHello(socket, `member-${index}`);
    }
    await waitUntil(() => roomServer.registry.roomStatus(room.roomId).memberCount === 16);

    const statusResponse = await fetch(`${baseUrl}/v1/rooms/${room.roomId}`);
    assert.equal(statusResponse.status, 200);
    assert.deepEqual(await statusResponse.json(), {
      roomId: room.roomId,
      hasPassword: false,
      memberCount: 16,
      maxMembers: 16,
      full: true,
      assets: []
    });

    const rejected = await openWebSocket(`${wsBaseUrl}${room.websocketPath}`);
    sockets.push(rejected);
    const rejectedClose = waitForClose(rejected);
    sendHello(rejected, 'member-overflow');
    assert.deepEqual(await rejectedClose, { code: 1008, reason: 'room-full' });

    const replacement = await openWebSocket(`${wsBaseUrl}${room.websocketPath}`);
    sockets.push(replacement);
    sendHello(replacement, 'member-0');
    await waitUntil(() => roomServer.registry.roomStatus(room.roomId).memberCount === 16);
    assert.equal(replacement.readyState, WebSocket.OPEN);

    const network = new PetNetworkClient({
      identity: {
        userId: 'owner-managed-overflow',
        petId: 'pet-managed-overflow',
        displayName: 'Managed overflow'
      }
    });
    network.connectPetnetServer(`${wsBaseUrl}${room.websocketPath}`);
    await waitUntil(() => network.remoteSession?.stopped === true);
    assert.equal(network.remoteSession.lastError, '房间已满（最多 16 人）');
    assert.equal(network.remoteSession.reconnecting, false);
    assert.deepEqual(
      network.status().outbound.map(({ state, error, reconnecting }) => ({
        state,
        error,
        reconnecting
      })),
      [{ state: 'CLOSED', error: '房间已满（最多 16 人）', reconnecting: false }]
    );
    network.disconnectPetnetServer();
  } finally {
    await Promise.all(sockets.map(closeWebSocket));
    await roomServer.close();
  }
});

test('password rooms require the password and owners can remove it', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'password-test-secret-that-is-at-least-32-bytes'
  });
  try {
    const address = await roomServer.listen();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const room = await issueRoom(baseUrl, 'owl-secret');
    assert.equal(room.hasPassword, true);
    assert.equal(typeof room.ownerToken, 'string');
    assert.equal(typeof room.connectionTicket, 'string');
    assert.match(room.websocketPath, /\?ticket=/);
    const wsBaseUrl = `ws://127.0.0.1:${address.port}`;
    assert.equal(
      await rejectedWebSocketStatus(`${wsBaseUrl}/v1/rooms/${room.roomId}`),
      401
    );
    assert.equal(
      await rejectedWebSocketStatus(`${wsBaseUrl}/v1/rooms/${room.roomId}?ticket=invalid`),
      401
    );

    const wrongPassword = await fetch(
      `${baseUrl}/v1/rooms/${room.roomId}/connection-ticket`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-secret' })
      }
    );
    assert.equal(wrongPassword.status, 403);

    const correctPassword = await fetch(
      `${baseUrl}/v1/rooms/${room.roomId}/connection-ticket`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'owl-secret' })
      }
    );
    assert.equal(correctPassword.status, 200);
    assert.match((await correctPassword.json()).websocketPath, /\?ticket=/);

    const invalidOwner = await fetch(
      `${baseUrl}/v1/rooms/${room.roomId}/password`,
      { method: 'DELETE', headers: { authorization: 'Bearer invalid' } }
    );
    assert.equal(invalidOwner.status, 401);

    const removed = await fetch(`${baseUrl}/v1/rooms/${room.roomId}/password`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${room.ownerToken}` }
    });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).hasPassword, false);

    const publicSocket = await openWebSocket(`${wsBaseUrl}/v1/rooms/${room.roomId}`);
    await closeWebSocket(publicSocket);

    const passwordlessTicket = await fetch(
      `${baseUrl}/v1/rooms/${room.roomId}/connection-ticket`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      }
    );
    assert.equal(passwordlessTicket.status, 200);
    const publicConnection = await passwordlessTicket.json();
    assert.equal(publicConnection.connectionTicket, undefined);
    assert.equal(publicConnection.websocketPath, `/v1/rooms/${room.roomId}`);
  } finally {
    await roomServer.close();
  }
});

test('ephemeral room server rejects an unknown room even when a token is present', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'another-test-secret-that-is-at-least-32-bytes'
  });
  try {
    const address = await roomServer.listen();
    const roomId = `room_${randomUUID().replaceAll('-', '')}`;
    const statusCode = await new Promise((resolve, reject) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${address.port}/v1/rooms/${roomId}?token=invalid`
      );
      socket.once('unexpected-response', (_request, response) => resolve(response.statusCode));
      socket.once('open', () => reject(new Error('invalid token was accepted')));
      socket.once('error', () => {});
    });
    assert.equal(statusCode, 404);
    assert.equal(roomServer.registry.status().roomCount, 0);
  } finally {
    await roomServer.close();
  }
});
