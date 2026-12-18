const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { WebSocket, WebSocketServer } = require('ws');
const { PetNetworkClient, DISCOVERY_TYPE, isDisplayableLanAddress } = require('../src/network-client');
const { PetRelayServer } = require('../src/network-relay');
const { PROTOCOL_VERSION } = require('../src/network-protocol');
const { NETWORK_PORT, normalizeUrl } = require('../src/network-transport');

function sceneTransform(overrides = {}) {
  return {
    x: 120,
    y: 240,
    vx: 0,
    vy: 0,
    rotation: 0,
    direction: 1,
    width: 62,
    height: 68,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    ...overrides
  };
}

function sceneStartPayload(seed = 42) {
  return { seed, fixedHz: 120, rules: {} };
}

function authorityActor(petId, ownerId, sceneTick = 0) {
  return {
    petId,
    ownerId,
    ackClientSeq: 0,
    state: { version: 1, sceneTick },
    pose: {
      scenePose: 'run',
      basePose: 'run',
      transform: sceneTransform(),
      collider: { radiusX: 24, radiusY: 28, offsetX: 0, offsetY: 2 }
    }
  };
}

test('scene poses require a complete bounded scene transform', () => {
  const network = new PetNetworkClient({
    relayServer: new PetRelayServer(),
    identity: { userId: 'owner-a', petId: 'pet-a', displayName: 'Alpha' }
  });
  const pose = {
    petId: 'pet-b',
    ownerId: 'owner-b',
    seq: 1,
    sceneId: 'ski-adventure',
    sessionId: 'ski-session',
    scenePose: 'ski-ground',
    basePose: 'run',
    transform: sceneTransform({ x: 230000 })
  };

  assert.equal(network.validPose(pose), true);
  assert.equal(network.validPose({
    ...pose,
    transform: { ...pose.transform, x: undefined }
  }), false);
  assert.equal(network.validPose({
    ...pose,
    transform: { ...pose.transform, scaleX: 100 }
  }), false);
  assert.equal(network.validPose({
    ...pose,
    space: { u: 0.2, v: 0.4 }
  }), false);
});

test('remote server addresses accept WebSocket URLs only', () => {
  assert.equal(normalizeUrl('192.168.1.20'), 'ws://192.168.1.20:17654');
  assert.equal(normalizeUrl('pets.local:19000'), 'ws://pets.local:19000');
  assert.equal(normalizeUrl('ws://pets.local'), 'ws://pets.local:17654');
  assert.equal(normalizeUrl('wss://pets.example.com/relay'), 'wss://pets.example.com/relay');
  assert.throws(() => normalizeUrl('https://pets.example.com'), /仅支持/);
});

test('LAN address display excludes the benchmarking network', () => {
  assert.equal(isDisplayableLanAddress('198.18.0.1'), false);
  assert.equal(isDisplayableLanAddress('198.19.255.254'), false);
  assert.equal(isDisplayableLanAddress('192.168.43.63'), true);
  assert.equal(isDisplayableLanAddress('172.22.176.1'), true);
});

test('relay server keeps pet assets separate from high-frequency state', () => {
  const relay = new PetRelayServer();
  const messages = [];
  relay.broadcast = (message) => messages.push(message);
  const socket = {
    meta: {
      authenticated: true,
      userId: 'owner-a',
      petId: 'pet-a',
      displayName: 'Alpha'
    }
  };
  const asset = {
    hash: 'asset-a',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo='
  };
  const space = { u: 0.2, v: 0.4 };

  relay.assets.set('pet-a', asset);
  relay.acceptSnapshot(socket, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 1,
    state: 'idle',
    space
  });
  relay.acceptSnapshot(socket, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 2,
    state: 'move-right',
    space
  });
  relay.acceptPose(socket, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    displayName: 'Beta',
    seq: 3,
    sceneId: 'runner',
    sessionId: 'shared-runner',
    scenePose: 'runner-ground',
    basePose: 'run',
    transform: sceneTransform()
  });
  const changedAsset = {
    hash: 'asset-b',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo='
  };
  relay.acceptSnapshot(socket, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 1,
    state: 'dizzy',
    space,
    assetHash: changedAsset.hash,
    asset: changedAsset
  });
  assert.equal(relay.flushPendingState(), 2);

  assert.equal('identity' in relay, false);
  assert.equal(relay.pets.get('pet-a').asset, undefined);
  assert.equal(relay.poses.get('pet-a').asset, undefined);
  assert.equal(relay.poses.get('pet-a').displayName, 'Beta');
  assert.equal(socket.meta.displayName, 'Beta');
  assert.equal(relay.pets.get('pet-a').seq, 2);
  assert.equal(relay.pets.get('pet-a').state, 'move-right');
  assert.equal(relay.pets.get('pet-a').assetHash, 'asset-b');
  assert.equal(messages.length, 2);
  assert.equal(messages[0].pet.seq, 2);
  assert.equal(messages[0].pet.state, 'move-right');
  assert.equal(messages[0].pet.assetHash, 'asset-b');
  assert.equal(messages[0].pet.asset.hash, 'asset-b');
  assert.equal(messages[1].type, 'room.frame');
  assert.deepEqual(messages[1].snapshots, []);
  assert.equal(messages[1].poses[0].asset, undefined);
  assert.equal(messages[1].poses[0].assetHash, 'asset-b');
  assert.equal(relay.performanceSnapshot().coalescedStateUpdates, 2);
});

test('relay server can disconnect every authenticated socket for one user', () => {
  const relay = new PetRelayServer();
  const closed = [];
  const socketFor = (userId, petId) => ({
    readyState: 1,
    meta: { authenticated: true, userId, petId },
    close: (code, reason) => closed.push({ userId, code, reason })
  });
  relay.clients.add(socketFor('owner-a', 'pet-a'));
  relay.clients.add(socketFor('owner-a', 'pet-a-copy'));
  relay.clients.add(socketFor('owner-b', 'pet-b'));

  assert.equal(relay.disconnectUser('owner-a'), 2);
  assert.deepEqual(closed, [
    { userId: 'owner-a', code: 1000, reason: 'user-disconnect' },
    { userId: 'owner-a', code: 1000, reason: 'user-disconnect' }
  ]);
});

test('relay keeps the first generic session for each game id', () => {
  const relay = new PetRelayServer();
  const broadcasts = [];
  const replies = [];
  relay.broadcast = (message, except) => broadcasts.push({ message, except });
  relay.send = (socket, message) => replies.push({ socket, message });
  const socketA = { meta: { userId: 'owner-a', petId: 'pet-a' } };
  const socketB = { meta: { userId: 'owner-b', petId: 'pet-b' } };
  const start = (sessionId, actorPetId, actorOwnerId) => ({
    eventId: `event-${sessionId}`,
    gameId: 'runner',
    sessionId,
    actorPetId,
    actorOwnerId,
    seq: 1,
    sentAt: 1,
    kind: 'session.start',
    payload: sceneStartPayload()
  });

  assert.equal(relay.acceptGameEvent(
    socketA,
    start('session-z', 'pet-a', 'owner-a')
  ), true);
  assert.equal(relay.acceptGameEvent(
    socketB,
    start('session-a', 'pet-b', 'owner-b')
  ), false);
  assert.equal(relay.activeGameSessions.get('runner').sessionId, 'session-z');
  assert.equal(broadcasts.length, 1);
  assert.equal(replies.at(-1).socket, socketB);
  assert.equal(replies.at(-1).message.event.sessionId, 'session-z');
});

test('relay can run one progress per different game id', () => {
  const relay = new PetRelayServer();
  const replies = [];
  relay.broadcast = () => {};
  relay.send = (socket, message) => replies.push({ socket, message });
  const runnerSocket = { meta: { userId: 'runner-owner', petId: 'runner-pet' } };
  const skiSocket = { meta: { userId: 'ski-owner', petId: 'ski-pet' } };
  const start = (gameId, sessionId, actorPetId, actorOwnerId) => ({
    eventId: `start-${sessionId}`,
    gameId,
    sessionId,
    actorPetId,
    actorOwnerId,
    seq: 1,
    sentAt: 1,
    kind: 'session.start',
    payload: sceneStartPayload()
  });

  assert.equal(relay.acceptGameEvent(
    runnerSocket,
    start('runner', 'session-a', 'runner-pet', 'runner-owner')
  ), true);
  assert.equal(relay.acceptGameEvent(
    skiSocket,
    start('ski-adventure', 'session-z', 'ski-pet', 'ski-owner')
  ), true);
  assert.equal(relay.activeGameSessions.size, 2);
  assert.equal(relay.activeGameSessions.get('runner').sessionId, 'session-a');
  assert.equal(
    relay.activeGameSessions.get('ski-adventure').sessionId,
    'session-z'
  );
  assert.equal(replies.length, 0);
});

test('relay validates authority and caches a scene checkpoint', () => {
  const relay = new PetRelayServer();
  const broadcasts = [];
  const replies = [];
  relay.broadcast = (message) => broadcasts.push(message);
  relay.send = (_socket, message) => replies.push(message);
  const socket = { meta: { userId: 'owner-a', petId: 'pet-a' } };
  const start = {
    eventId: 'start',
    gameId: 'future-minigame',
    sessionId: 'future-session',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    seq: 1,
    sentAt: 1,
    kind: 'session.start',
    payload: sceneStartPayload()
  };

  assert.equal(relay.acceptGameEvent(socket, start), true);
  const checkpoint = {
    ...start,
    eventId: 'client-checkpoint',
    seq: 2,
    kind: 'checkpoint',
    payload: {
      authorityPetId: 'pet-a',
      authorityEpoch: 1,
      checkpointVersion: 1,
      sceneTick: 40,
      world: { version: 1, sceneTick: 40, opaqueWorld: { x: 4 } },
      actors: [authorityActor('pet-a', 'owner-a', 40)]
    }
  };
  assert.equal(relay.acceptGameEvent(socket, checkpoint), true);
  assert.equal(relay.activeSceneStates.get('future-minigame'), checkpoint);
  assert.equal(broadcasts.at(-1).event, checkpoint);
  assert.equal(relay.acceptGameEvent(socket, {
    ...checkpoint,
    eventId: 'stale-client-checkpoint'
  }), false);

  const guestSocket = { meta: { userId: 'guest', petId: 'guest-pet' } };
  assert.equal(relay.acceptGameEvent(guestSocket, {
    ...start,
    eventId: 'join',
    actorPetId: 'guest-pet',
    actorOwnerId: 'guest',
    seq: 1,
    kind: 'session.join',
    payload: {}
  }), true);
  assert.equal(replies.at(-1).event, checkpoint);
});

test('relay broadcasts one common room frame for multiple pets in a flush window', () => {
  const relay = new PetRelayServer();
  const broadcasts = [];
  relay.broadcast = (message, except, options) => broadcasts.push({ message, except, options });
  const source = (suffix) => ({
    meta: {
      authenticated: true,
      userId: `owner-${suffix}`,
      petId: `pet-${suffix}`,
      displayName: suffix
    }
  });
  const space = { u: 0.2, v: 0.4 };

  relay.acceptSnapshot(source('a'), {
    petId: 'pet-a', ownerId: 'owner-a', seq: 1, state: 'idle', space
  });
  relay.acceptSnapshot(source('b'), {
    petId: 'pet-b', ownerId: 'owner-b', seq: 1, state: 'walk-left', space
  });

  assert.equal(relay.flushPendingState(), 2);
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].message.type, 'room.frame');
  assert.deepEqual(broadcasts[0].message.snapshots.map((pet) => pet.petId), ['pet-a', 'pet-b']);
  assert.deepEqual(broadcasts[0].message.poses, []);
  assert.equal(broadcasts[0].except, null);
  assert.deepEqual(broadcasts[0].options, { droppable: true });
});

test('relay tracks generic session participants without running a game loop', () => {
  const relay = new PetRelayServer();
  relay.broadcast = () => {};
  relay.send = () => {};
  const hostSocket = { meta: { userId: 'host-owner', petId: 'host-pet' } };
  const guestSocket = { meta: { userId: 'guest-owner', petId: 'guest-pet' } };
  const start = {
    eventId: 'start',
    gameId: 'runner',
    sessionId: 'shared-runner',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    seq: 1,
    sentAt: 1,
    kind: 'session.start',
    payload: sceneStartPayload()
  };
  const event = (kind, actorPetId, actorOwnerId, seq, payload) => ({
    eventId: `${kind}-${actorPetId}-${seq}`,
    gameId: 'runner',
    sessionId: 'shared-runner',
    actorPetId,
    actorOwnerId,
    seq,
    sentAt: seq,
    kind,
    payload
  });

  assert.equal(relay.acceptGameEvent(hostSocket, start), true);
  assert.equal(relay.acceptGameEvent(
    guestSocket,
    event('session.join', 'guest-pet', 'guest-owner', 1, {})
  ), true);
  assert.equal(relay.acceptGameEvent(
    hostSocket,
    event('input', 'host-pet', 'host-owner', 2, {
      control: 'jump',
      phase: 'trigger',
      clientSeq: 1,
      targetTick: 2,
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    })
  ), true);
  assert.equal(relay.acceptGameEvent(
    hostSocket,
    event('session.end', 'host-pet', 'host-owner', 3, {
      reason: 'creator-left'
    })
  ), true);
  assert.equal(relay.activeGameSessions.has('runner'), true);
  assert.deepEqual([...relay.gameSessionParticipants.get('runner')], ['guest-pet']);
  assert.deepEqual(relay.gameAuthorities.get('runner'), {
    petId: 'guest-pet',
    ownerId: 'guest-owner',
    epoch: 2,
    latestTick: 0,
    awaitingCheckpoint: true
  });
  assert.equal(relay.acceptGameEvent(
    guestSocket,
    event('authority.frame', 'guest-pet', 'guest-owner', 2, {
      authorityPetId: 'guest-pet',
      authorityEpoch: 2,
      sceneTick: 5,
      actors: [authorityActor('guest-pet', 'guest-owner', 5)]
    })
  ), false);
  assert.equal(relay.acceptGameEvent(
    guestSocket,
    event('checkpoint', 'guest-pet', 'guest-owner', 2, {
      authorityPetId: 'guest-pet',
      authorityEpoch: 2,
      checkpointVersion: 1,
      sceneTick: 5,
      world: { version: 1, sceneTick: 5 },
      actors: [authorityActor('guest-pet', 'guest-owner', 5)]
    })
  ), true);
  assert.equal(relay.acceptGameEvent(
    guestSocket,
    event('session.end', 'guest-pet', 'guest-owner', 3, {
      reason: 'guest-left'
    })
  ), true);
  assert.equal(relay.activeGameSessions.has('runner'), false);
  assert.equal(relay.activeSceneStates.has('runner'), false);
  assert.equal(relay.gameSessionParticipants.has('runner'), false);
});

test('relay accepts a departed participant joining the same session with a fresh runtime sequence', () => {
  const relay = new PetRelayServer();
  relay.broadcast = () => {};
  relay.send = () => {};
  const hostSocket = { meta: { userId: 'host-owner', petId: 'host-pet' } };
  const guestSocket = { meta: { userId: 'guest-owner', petId: 'guest-pet' } };
  let eventNumber = 0;
  const event = (kind, actorPetId, actorOwnerId, seq, payload) => ({
    eventId: `${kind}-${actorPetId}-${seq}-${++eventNumber}`,
    gameId: 'runner',
    sessionId: 'shared-runner',
    actorPetId,
    actorOwnerId,
    seq,
    sentAt: seq,
    kind,
    payload
  });

  assert.equal(relay.acceptGameEvent(hostSocket, event(
    'session.start', 'host-pet', 'host-owner', 1, sceneStartPayload()
  )), true);
  assert.equal(relay.acceptGameEvent(guestSocket, event(
    'session.join', 'guest-pet', 'guest-owner', 1, {}
  )), true);
  assert.equal(relay.acceptGameEvent(guestSocket, event(
    'session.end', 'guest-pet', 'guest-owner', 2, { reason: 'user-exit' }
  )), true);
  assert.equal(relay.gameSessionParticipants.get('runner').has('guest-pet'), false);

  assert.equal(relay.acceptGameEvent(guestSocket, event(
    'session.join', 'guest-pet', 'guest-owner', 1, {}
  )), true);
  assert.equal(relay.gameSessionParticipants.get('runner').has('guest-pet'), true);
});

function manager(userId = 'device-a') {
  return new PetNetworkClient({
    relayServer: new PetRelayServer(),
    identity: {
      userId,
      petId: `pet-${userId}`,
      displayName: userId
    },
    asset: null
  });
}

test('interactions are published to every connected server even with a known target route', () => {
  const network = manager('device-a');
  const roomMessages = [];
  const lanMessages = [];
  const roomSocket = {
    readyState: 1,
    send: (value) => roomMessages.push(JSON.parse(value))
  };
  const lanSocket = {
    readyState: 1,
    send: (value) => lanMessages.push(JSON.parse(value))
  };
  network.outbound.set('wss://room.example', roomSocket);
  network.outbound.set('ws://lan.example', lanSocket);
  network.remoteRoutes.set('pet-device-b', { kind: 'outbound', socket: roomSocket });

  assert.equal(network.sendInteraction('pet-device-b', 'grab', {
    grabId: 'broadcast-grab',
    phase: 'start',
    space: { u: 0.4, v: 0.6 }
  }), true);
  assert.equal(roomMessages.length, 1);
  assert.equal(lanMessages.length, 1);
  assert.equal(roomMessages[0].event.eventId, lanMessages[0].event.eventId);
  assert.equal(roomMessages[0].event.targetPetId, 'pet-device-b');
});

test('desktop coordinates use the sole travel-rectangle semantics without a version', () => {
  const network = manager();
  assert.equal(network.validInteraction({
    eventId: 'grab-without-version',
    action: 'grab',
    targetPetId: 'pet-device-b',
    actorPetId: 'pet-device-a',
    actorOwnerId: 'device-a',
    grabId: 'grab-a',
    phase: 'stop',
    space: { u: 0.4, v: 0.6 }
  }), true);
  assert.equal(network.validInteraction({
    eventId: 'slingshot-without-version',
    action: 'slingshot',
    targetPetId: 'pet-device-b',
    actorPetId: 'pet-device-a',
    actorOwnerId: 'device-a',
    grabId: 'sling-a',
    phase: 'change',
    space: { u: 0.3, v: 0.7 }
  }), true);
});

test('client accepts ordered room frames and ignores its own echoed state', () => {
  const network = manager('device-a');
  const socket = { meta: { url: 'ws://room.example', lastRoomFrameSeq: 0 } };
  const snapshots = [];
  const poses = [];
  network.on('remote-pet-snapshot', (pet) => snapshots.push(pet));
  network.on('remote-pet-pose', (pose) => poses.push(pose));
  const remotePet = {
    petId: 'pet-device-b',
    ownerId: 'device-b',
    seq: 1,
    state: 'walk-right',
    space: { u: 0.2, v: 0.4 }
  };
  const remotePose = {
    petId: 'pet-device-b',
    ownerId: 'device-b',
    seq: 2,
    sceneId: 'runner',
    sessionId: 'session-a',
    scenePose: 'runner-ground',
    basePose: 'run',
    transform: sceneTransform()
  };
  const frame = {
    type: 'room.frame',
    seq: 1,
    snapshots: [
      remotePet,
      {
        petId: 'pet-device-a',
        ownerId: 'device-a',
        seq: 3,
        state: 'idle',
        space: { u: 0.5, v: 0.5 }
      }
    ],
    poses: [remotePose]
  };

  network.handleOutboundMessage(socket, Buffer.from(JSON.stringify(frame)));
  network.handleOutboundMessage(socket, Buffer.from(JSON.stringify(frame)));

  assert.deepEqual(snapshots, [remotePet]);
  assert.deepEqual(poses, [remotePose]);
  assert.equal(socket.meta.lastRoomFrameSeq, 1);
  assert.equal(network.remoteRoutes.has('pet-device-a'), false);
  assert.equal(network.remoteRoutes.get('pet-device-b').socket, socket);
});

test('discovery announcement exposes the fixed server port', () => {
  const network = manager();
  network.serverPort = NETWORK_PORT;
  assert.deepEqual(network.discoveryAnnouncement(), {
    type: DISCOVERY_TYPE,
    discoveryVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    userId: 'device-a',
    petId: 'pet-device-a',
    displayName: 'device-a',
    port: NETWORK_PORT,
    requestReply: true
  });
});

test('discovery request receives one unicast response without reply looping', () => {
  const network = manager('device-a');
  network.serverPort = NETWORK_PORT;
  const sent = [];
  network.discoverySocket = {
    send: (payload, port, address, callback) => {
      sent.push({
        message: JSON.parse(payload.toString('utf8')),
        port,
        address
      });
      callback();
    }
  };
  const request = {
    type: DISCOVERY_TYPE,
    discoveryVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    userId: 'device-z',
    petId: 'pet-device-z',
    displayName: 'Windows Pet',
    port: NETWORK_PORT,
    requestReply: true
  };

  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify(request)),
    { address: '192.168.43.63', port: 17655 }
  ), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].address, '192.168.43.63');
  assert.equal(sent[0].port, 17655);
  assert.equal(sent[0].message.requestReply, false);

  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify({ ...request, requestReply: false })),
    { address: '192.168.43.63', port: 17655 }
  ), true);
  assert.equal(sent.length, 1);
});

test('display name updates identity and current published state', () => {
  const network = manager();
  let announcements = 0;
  network.announceDiscovery = () => { announcements += 1; };
  network.localSnapshot = { seq: 1, displayName: 'device-a' };
  network.localPose = { seq: 2, displayName: 'device-a' };

  assert.equal(network.setDisplayName('  夜猫玩家  '), '夜猫玩家');
  assert.equal(network.identity.displayName, '夜猫玩家');
  assert.equal(network.localSnapshot.displayName, '夜猫玩家');
  assert.equal(network.localPose.displayName, '夜猫玩家');
  assert.equal(announcements, 1);
  assert.throws(() => network.setDisplayName('   '), /Display name/);
});

test('valid LAN discovery records a peer and waits for an explicit connection', () => {
  const network = manager('device-a');
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };
  const accepted = network.handleDiscoveryMessage(Buffer.from(JSON.stringify({
    type: DISCOVERY_TYPE,
    discoveryVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    userId: 'device-z',
    petId: 'pet-device-z',
    displayName: 'Nearby Mac',
    port: NETWORK_PORT
  })), { address: '192.168.1.27' });

  assert.equal(accepted, true);
  assert.equal(network.status().discovery.peers[0].displayName, 'Nearby Mac');
  assert.deepEqual(connections, []);
  assert.equal(network.connectDiscoveredPeer('device-z'), 'ws://192.168.1.27:17654');
  assert.equal(connections.length, 1);
  assert.equal(connections[0].url, 'ws://192.168.1.27:17654');
  assert.equal(connections[0].metadata.peerUserId, 'device-z');
  assert.equal(connections[0].metadata.gameServer, true);
  assert.equal(connections[0].metadata.networkMode, 'lan');
  assert.equal(connections[0].metadata.remoteSession, network.remoteSession);
});

test('connecting to another discovered server closes the previous remote server', () => {
  const network = manager('device-a');
  const previousUrl = 'ws://192.168.1.20:17654';
  const nextUrl = 'ws://192.168.1.27:17654';
  const closed = [];
  network.gameServerUrl = previousUrl;
  network.outbound.set(previousUrl, {
    readyState: 1,
    meta: { url: previousUrl, peerUserId: 'device-y' },
    close: (code, reason) => closed.push({ code, reason })
  });
  network.discoveredPeers.set('device-z', {
    userId: 'device-z',
    url: nextUrl
  });
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  assert.equal(network.connectDiscoveredPeer('device-z'), nextUrl);
  assert.equal(network.gameServerUrl, null);
  assert.deepEqual(closed, [{ code: 1000, reason: 'server-switch' }]);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].url, nextUrl);
  assert.equal(connections[0].metadata.peerUserId, 'device-z');
  assert.equal(connections[0].metadata.gameServer, true);
  assert.equal(connections[0].metadata.networkMode, 'lan');
  assert.equal(connections[0].metadata.remoteSession, network.remoteSession);
});

test('relay coalesces state, preserves topology, and drops replaceable frames for slow clients', () => {
  const relay = new PetRelayServer({ socketHighWaterMarkBytes: 16 });
  const fastMessages = [];
  const slowMessages = [];
  const source = {
    meta: { authenticated: true, userId: 'owner-a', petId: 'pet-a', displayName: 'A' }
  };
  const fast = {
    readyState: 1,
    bufferedAmount: 0,
    meta: { authenticated: true, userId: 'owner-b', petId: 'pet-b' },
    send: (value) => fastMessages.push(JSON.parse(value))
  };
  const slow = {
    readyState: 1,
    bufferedAmount: 1024,
    meta: { authenticated: true, userId: 'owner-c', petId: 'pet-c' },
    send: (value) => slowMessages.push(JSON.parse(value))
  };
  relay.clients.add(fast);
  relay.clients.add(slow);
  relay.acceptSnapshot(source, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 },
    topology: { virtualWidth: 1920, virtualHeight: 1080, displays: [] }
  });
  relay.acceptSnapshot(source, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 2,
    state: 'walk-right',
    space: { u: 0.3, v: 0.4 }
  });

  assert.equal(relay.flushPendingState(), 1);
  assert.equal(fastMessages.length, 1);
  assert.equal(fastMessages[0].type, 'room.frame');
  assert.equal(fastMessages[0].snapshots[0].seq, 2);
  assert.equal(fastMessages[0].snapshots[0].topology.virtualWidth, 1920);
  assert.equal(slowMessages.length, 0);
  assert.equal(relay.performanceSnapshot().coalescedStateUpdates, 1);
  assert.equal(relay.performanceSnapshot().backpressureDrops, 1);

  relay.acceptSnapshot(source, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 3,
    state: 'idle',
    space: { u: 0.3, v: 0.4 },
    assetHash: 'asset-a',
    asset: {
      hash: 'asset-a',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo='
    }
  });
  relay.flushPendingState();
  assert.equal(slowMessages.length, 1);
  assert.equal(slowMessages[0].pet.asset.hash, 'asset-a');
});

test('relay accepts the full locally supported atlas size after base64 encoding', () => {
  const relay = new PetRelayServer();
  const messages = [];
  relay.broadcast = (message) => messages.push(message);
  const socket = {
    meta: {
      authenticated: true,
      userId: 'owner-large',
      petId: 'pet-large',
      displayName: 'Large'
    }
  };
  const asset = {
    hash: 'large-atlas',
    dataUrl: `data:image/webp;base64,${'A'.repeat(1_700_000)}`
  };

  relay.acceptSnapshot(socket, {
    petId: 'pet-large',
    ownerId: 'owner-large',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 },
    assetHash: asset.hash,
    asset
  });
  relay.flushPendingState();

  assert.equal(relay.assets.get('pet-large'), asset);
  assert.deepEqual(messages[0].pet.asset, asset);
});

test('pet switch before the first snapshot attaches the pending asset once', () => {
  const network = manager('device-a');
  const messages = [];
  network.outbound.set('ws://room.example', {
    readyState: 1,
    send: (value) => messages.push(JSON.parse(value))
  });
  const asset = {
    hash: 'switched-atlas',
    dataUrl: 'data:image/webp;base64,AAAA'
  };
  const snapshot = {
    petId: 'ignored',
    ownerId: 'ignored',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 }
  };

  assert.equal(network.setAsset(asset), true);
  network.updateLocalPet(snapshot);
  network.updateLocalPet(snapshot);

  assert.deepEqual(messages[0].pet.asset, asset);
  assert.equal(messages[1].pet.asset, undefined);
  assert.equal(messages[1].pet.assetHash, asset.hash);
});

test('petnet publishes a switched asset only after its CDN reference is ready', () => {
  const network = manager('device-a');
  const lanMessages = [];
  const petnetMessages = [];
  const oldHash = 'a'.repeat(64);
  const newHash = 'b'.repeat(64);
  const localAsset = (hash) => ({
    hash,
    mimeType: 'image/webp',
    dataUrl: 'data:image/webp;base64,AAAA'
  });
  const cdnAsset = (hash) => ({
    hash,
    mimeType: 'image/webp',
    assetId: `pet-assets/sha256/${hash.slice(0, 2)}/${hash}.webp`
  });
  network.outbound.set('ws://lan.example', {
    readyState: 1,
    meta: { networkMode: 'lan' },
    send: (value) => lanMessages.push(JSON.parse(value))
  });
  network.outbound.set('wss://petnet.example', {
    readyState: 1,
    meta: { networkMode: 'petnet' },
    send: (value) => petnetMessages.push(JSON.parse(value))
  });
  network.asset = localAsset(oldHash);
  network.petnetAsset = cdnAsset(oldHash);
  network.localSnapshot = {
    petId: 'pet-device-a',
    ownerId: 'device-a',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 }
  };

  assert.equal(network.setAsset(localAsset(newHash)), true);
  assert.equal(lanMessages.at(-1).pet.assetHash, newHash);
  assert.equal(lanMessages.at(-1).pet.asset.hash, newHash);
  assert.equal(petnetMessages.at(-1).pet.assetHash, oldHash);
  assert.equal(petnetMessages.at(-1).pet.asset.hash, oldHash);

  const pendingPose = network.messageForSocket(
    network.outbound.get('wss://petnet.example'),
    {
      type: 'pet.pose',
      pose: { petId: 'pet-device-a', ownerId: 'device-a', assetHash: newHash }
    }
  );
  assert.equal(pendingPose.pose.assetHash, oldHash);

  assert.equal(network.setPetnetAsset(cdnAsset(newHash)), true);
  assert.equal(petnetMessages.at(-1).pet.assetHash, newHash);
  assert.equal(petnetMessages.at(-1).pet.asset.hash, newHash);
});

test('relay heartbeat terminates a client that stops answering pings', () => {
  const relay = new PetRelayServer({ heartbeatTimeoutMs: 20 });
  let pingCount = 0;
  let terminated = false;
  const socket = {
    readyState: 1,
    meta: {
      heartbeat: { awaitingPong: false, lastPingAt: 0, timer: null }
    },
    ping: () => { pingCount += 1; },
    terminate: () => { terminated = true; }
  };

  assert.equal(relay.checkSocketHeartbeat(socket, 100), true);
  assert.equal(pingCount, 1);
  assert.equal(relay.checkSocketHeartbeat(socket, 121), false);
  assert.equal(terminated, true);
});

test('pet id updates identity and current published state', () => {
  const network = manager();
  network.localSnapshot = { seq: 1, petId: 'pet-device-a' };
  network.localPose = { seq: 2, petId: 'pet-device-a' };
  network.activeGameSessions.set('runner', { sessionId: 'old-session' });
  network.activeSceneStates.set('runner', { sessionId: 'old-session' });

  assert.equal(network.setPetId('  night-owl.2  '), 'night-owl.2');
  assert.equal(network.identity.petId, 'night-owl.2');
  assert.equal(network.localSnapshot.petId, 'night-owl.2');
  assert.equal(network.localPose.petId, 'night-owl.2');
  assert.equal(network.activeGameSessions.size, 0);
  assert.equal(network.activeSceneStates.size, 0);
  assert.throws(() => network.setPetId('带空格 的 ID'), /Pet ID/);
});

test('connecting to a remote server address replaces the previous remote server', () => {
  const network = manager('device-a');
  const previousUrl = 'ws://192.168.1.20:17654';
  const nextUrl = 'wss://pets.example.com/relay';
  const closed = [];
  network.outbound.set(previousUrl, {
    readyState: 1,
    meta: { url: previousUrl, peerUserId: null, localRelay: false },
    close: (code, reason) => closed.push({ code, reason })
  });
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  assert.equal(network.connectRemoteServer(nextUrl), nextUrl);
  assert.deepEqual(closed, [{ code: 1000, reason: 'server-switch' }]);
  assert.equal(network.outbound.has(previousUrl), false);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].url, nextUrl);
  assert.equal(connections[0].metadata.gameServer, true);
  assert.equal(connections[0].metadata.manual, true);
  assert.equal(connections[0].metadata.networkMode, 'lan');
  assert.equal(connections[0].metadata.remoteSession, network.remoteSession);
});

test('petnet connections are marked separately from LAN servers', () => {
  const network = manager('device-a');
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  const url = 'wss://rooms.example.com/v1/rooms/room_example?ticket=test';
  assert.equal(network.connectPetnetServer(url), url);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].url, url);
  assert.equal(connections[0].metadata.gameServer, true);
  assert.equal(connections[0].metadata.manual, true);
  assert.equal(connections[0].metadata.networkMode, 'petnet');
  assert.equal(connections[0].metadata.remoteSession.url, url);
  assert.equal(connections[0].metadata.remoteSession.networkMode, 'petnet');
});

test('invalid hello rejection stops LAN reconnect and reports version incompatibility', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  server.on('connection', (socket) => {
    socket.once('message', () => socket.close(1008, 'invalid-hello'));
  });
  const network = manager('device-a');
  const url = `ws://127.0.0.1:${server.address().port}`;

  try {
    const failed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('incompatible close was not reported')), 1000);
      const onStatus = (status) => {
        const connection = status.outbound.find((candidate) => candidate.url === url);
        if (connection?.state !== 'CLOSED' || !connection.error) return;
        clearTimeout(timer);
        network.off('status', onStatus);
        resolve(connection);
      };
      network.on('status', onStatus);
    });
    network.connectRemoteServer(url);
    const connection = await failed;

    assert.equal(connection.reconnecting, false);
    assert.match(connection.error, /通信协议不兼容/);
    assert.equal(network.remoteSession.stopped, true);
    assert.equal(network.remoteSession.timer, null);
  } finally {
    network.disconnect(url);
    await new Promise((resolve) => server.close(resolve));
  }
});

test('outbound heartbeat terminates an unresponsive connection', () => {
  const network = manager('device-a');
  network.heartbeatTimeoutMs = 20;
  let pingCount = 0;
  let terminated = false;
  const socket = {
    readyState: 1,
    meta: {
      heartbeat: { awaitingPong: false, lastPingAt: 0, timer: null }
    },
    ping: () => { pingCount += 1; },
    terminate: () => { terminated = true; }
  };

  assert.equal(network.checkOutboundHeartbeat(socket, 100), true);
  assert.equal(pingCount, 1);
  assert.equal(network.checkOutboundHeartbeat(socket, 121), false);
  assert.equal(terminated, true);
  assert.match(socket.lastError, /响应/);
});

test('remote reconnect refreshes the address before opening another socket', async () => {
  const network = manager('device-a');
  network.reconnectBaseDelayMs = 1;
  network.reconnectMaxDelayMs = 1;
  const session = {
    stopped: false,
    url: 'wss://rooms.example.com/v1/rooms/room_old?ticket=old',
    networkMode: 'petnet',
    peerUserId: null,
    refreshUrl: async () => 'wss://rooms.example.com/v1/rooms/room_old?ticket=fresh',
    attempt: 0,
    timer: null,
    reconnecting: false,
    lastError: null
  };
  network.remoteSession = session;
  const connections = [];
  network.connect = (url, metadata) => connections.push({ url, metadata });

  assert.equal(network.scheduleRemoteReconnect(session, new Error('lost')), true);
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(connections.length, 1);
  assert.match(connections[0].url, /ticket=fresh/);
  assert.equal(connections[0].metadata.remoteSession, session);
});

test('discovered LAN reconnect uses the peer latest announced address', async () => {
  const network = manager('device-a');
  network.reconnectBaseDelayMs = 1;
  network.reconnectMaxDelayMs = 1;
  network.discoveredPeers.set('device-z', {
    userId: 'device-z',
    url: 'ws://192.168.1.20:17654'
  });
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  network.connectDiscoveredPeer('device-z');
  const session = network.remoteSession;
  network.discoveredPeers.get('device-z').url = 'ws://192.168.1.21:17654';

  assert.equal(network.scheduleRemoteReconnect(session, new Error('lost')), true);
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(connections.at(-1).url, 'ws://192.168.1.21:17654');
  assert.equal(connections.at(-1).metadata.networkMode, 'lan');
  assert.equal(connections.at(-1).metadata.peerUserId, 'device-z');
  assert.equal(connections.at(-1).metadata.remoteSession, session);
});

test('manual LAN reconnect reuses the normalized server address', async () => {
  const network = manager('device-a');
  network.reconnectBaseDelayMs = 1;
  network.reconnectMaxDelayMs = 1;
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  network.connectRemoteServer('192.168.1.20');
  const session = network.remoteSession;

  assert.equal(network.scheduleRemoteReconnect(session, new Error('lost')), true);
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(connections.at(-1).url, 'ws://192.168.1.20:17654');
  assert.equal(connections.at(-1).metadata.networkMode, 'lan');
  assert.equal(connections.at(-1).metadata.remoteSession, session);
});

test('disconnecting LAN while reconnecting cancels the shared remote session', async () => {
  const network = manager('device-a');
  network.reconnectBaseDelayMs = 5;
  network.reconnectMaxDelayMs = 5;
  const connections = [];
  network.connect = (url, metadata) => {
    connections.push({ url, metadata });
    return url;
  };

  const url = network.connectRemoteServer('192.168.1.20');
  const session = network.remoteSession;
  assert.equal(network.scheduleRemoteReconnect(session, new Error('lost')), true);

  assert.equal(network.disconnect(url), true);
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(network.remoteSession, null);
  assert.equal(session.stopped, true);
  assert.equal(connections.length, 1);
});

test('main-process snapshot sequences remain monotonic across renderer sequence resets', () => {
  const network = manager('device-a');
  const baseline = network.localSequence;
  const snapshot = {
    petId: 'local',
    ownerId: 'local',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 }
  };

  network.updateLocalPet(snapshot);
  const first = network.localSnapshot.seq;
  network.updateLocalPet(snapshot);

  assert.ok(first > baseline);
  assert.ok(network.localSnapshot.seq > first);
});

test('disconnecting petnet closes only the active petnet connection', () => {
  const network = manager('device-a');
  const petnetUrl = 'wss://rooms.example.com/v1/rooms/room_example?ticket=test';
  const lanUrl = 'ws://192.168.1.20:17654';
  const closed = [];
  const petnetSession = {
    stopped: false,
    networkMode: 'petnet',
    timer: null,
    reconnecting: false,
    lastError: '连接失去响应'
  };
  network.remoteSession = petnetSession;
  network.gameServerUrl = petnetUrl;
  network.outbound.set(petnetUrl, {
    readyState: 1,
    lastError: '连接失去响应',
    meta: { networkMode: 'petnet', remoteSession: petnetSession },
    close: (code, reason) => closed.push({ url: petnetUrl, code, reason })
  });
  network.outbound.set(lanUrl, {
    readyState: 1,
    meta: { networkMode: 'lan' },
    close: () => assert.fail('LAN connection must remain open')
  });

  assert.equal(network.disconnectPetnetServer(), true);
  assert.equal(network.gameServerUrl, null);
  assert.deepEqual(closed, [{ url: petnetUrl, code: 1000, reason: 'user-disconnect' }]);
  assert.equal(petnetSession.stopped, true);
  assert.equal(network.outbound.has(petnetUrl), false);
  assert.equal(network.outbound.has(lanUrl), true);
});

test('failed initial petnet connection is removed instead of reconnecting', async () => {
  const network = manager('device-a');
  const url = 'wss://rooms.example.com/v1/rooms/room_missing12345678901234';
  const closed = [];
  network.connect = (value, metadata) => {
    network.outbound.set(value, {
      readyState: 0,
      lastError: 'Unexpected server response: 404',
      meta: metadata,
      close: (code, reason) => closed.push({ code, reason })
    });
    return value;
  };
  network.waitForOutboundOpen = async () => {
    throw new Error('Unexpected server response: 404');
  };

  await assert.rejects(
    network.connectPetnetServerAndWait(url),
    /房间不存在/
  );
  assert.equal(network.remoteSession, null);
  assert.equal(network.outbound.has(url), false);
  assert.deepEqual(closed, [{ code: 1000, reason: 'user-disconnect' }]);
});

test('waiting for a petnet connection resolves only after the socket opens', async () => {
  const network = manager('device-a');
  const url = 'wss://rooms.example.com/v1/rooms/room_example?ticket=test';
  const socket = new EventEmitter();
  socket.readyState = 0;
  network.outbound.set(url, socket);

  const opened = network.waitForOutboundOpen(url, 100);
  socket.readyState = 1;
  socket.emit('open');

  assert.equal(await opened, url);
});

test('waiting for a petnet connection reports and terminates a timeout', async () => {
  const network = manager('device-a');
  const url = 'wss://rooms.example.com/v1/rooms/room_timeout?ticket=test';
  const socket = new EventEmitter();
  socket.readyState = 0;
  let terminated = false;
  socket.terminate = () => { terminated = true; };
  network.outbound.set(url, socket);

  await assert.rejects(network.waitForOutboundOpen(url, 5), /连接服务器超时/);
  assert.equal(terminated, true);
  assert.equal(socket.lastError, '连接服务器超时');
});

test('stopping automatic networking closes services and removes remote pets', async () => {
  const network = manager('device-a');
  const closed = [];
  const removed = [];
  network.discoverySocket = {};
  network.serverPort = NETWORK_PORT;
  network.localRelayUrl = 'ws://127.0.0.1:17654';
  network.gameServerUrl = 'ws://192.168.1.27:17654';
  network.discoveredPeers.set('device-z', { userId: 'device-z' });
  network.outbound.set(network.gameServerUrl, {
    readyState: 1,
    meta: { localRelay: false },
    close: (code, reason) => closed.push({ code, reason })
  });
  network.remoteRoutes.set('pet-device-z', { kind: 'outbound' });
  network.on('remote-pet-removed', (petId) => removed.push(petId));
  let discoveryStopped = false;
  let serverStopped = false;
  network.stopDiscovery = async () => { discoveryStopped = true; };
  network.stopServer = async () => { serverStopped = true; };

  await network.stopAutomaticNetworking();

  assert.equal(discoveryStopped, true);
  assert.equal(serverStopped, true);
  assert.deepEqual(closed, [{ code: 1000, reason: 'network-disabled' }]);
  assert.deepEqual(removed, ['pet-device-z']);
  assert.equal(network.discoveredPeers.size, 0);
  assert.equal(network.outbound.size, 0);
  assert.equal(network.remoteRoutes.size, 0);
  assert.equal(network.localRelayUrl, null);
  assert.equal(network.gameServerUrl, null);
});

test('stopping LAN discovery keeps relay and existing connections available', async () => {
  const network = manager('device-a');
  const remoteUrl = 'ws://192.168.1.27:17654';
  const relayMarker = { running: true };
  const outboundSocket = { readyState: 1, meta: { networkMode: 'lan' } };
  network.discoveryPort = 17655;
  network.discoveredPeers.set('device-z', { userId: 'device-z' });
  network.relayServer.server = relayMarker;
  network.relayServer.port = NETWORK_PORT;
  network.serverPort = NETWORK_PORT;
  network.outbound.set(remoteUrl, outboundSocket);

  await network.stopDiscovery({ clearPeers: true });

  assert.equal(network.discoveryPort, null);
  assert.equal(network.discoveredPeers.size, 0);
  assert.equal(network.relayServer.server, relayMarker);
  assert.equal(network.serverPort, NETWORK_PORT);
  assert.equal(network.outbound.get(remoteUrl), outboundSocket);
});

test('automatic networking rolls back a partial start failure', async () => {
  const network = manager('device-a');
  let serverStarted = false;
  let rolledBackWith = null;
  network.startServer = async () => { serverStarted = true; };
  network.startDiscovery = async () => {
    throw new Error('discovery unavailable');
  };
  network.stopAutomaticNetworking = async (reason) => {
    rolledBackWith = reason;
  };

  await assert.rejects(
    network.startAutomaticNetworking(),
    /discovery unavailable/
  );
  assert.equal(serverStarted, true);
  assert.equal(rolledBackWith, 'network-start-failed');
});

test('disconnecting a peer closes its outbound and inbound connections', () => {
  const network = manager('device-a');
  const remoteUrl = 'ws://192.168.1.27:17654';
  const closed = [];
  network.gameServerUrl = remoteUrl;
  network.outbound.set(remoteUrl, {
    readyState: 1,
    meta: { url: remoteUrl, peerUserId: 'device-z' },
    close: (code, reason) => closed.push({ code, reason })
  });
  const inbound = [];
  network.relayServer.disconnectUser = (userId, reason) => {
    inbound.push({ userId, reason });
    return 1;
  };

  assert.equal(network.disconnectDiscoveredPeer('device-z'), true);
  assert.equal(network.gameServerUrl, null);
  assert.deepEqual(closed, [{ code: 1000, reason: 'user-disconnect' }]);
  assert.deepEqual(inbound, [{ userId: 'device-z', reason: 'user-disconnect' }]);
});

test('active room detection and exit cover petnet plus LAN connections', () => {
  const network = manager('device-a');
  const closed = [];
  const socket = (networkMode, userId) => {
    const value = {
      readyState: 1,
      lastError: null,
      meta: { networkMode, peerUserId: userId, authenticated: true, userId },
      close: (code, reason) => {
        value.readyState = 3;
        closed.push({ networkMode, userId, code, reason });
      }
    };
    return value;
  };
  network.outbound.set('wss://room.example', socket('petnet', 'device-b'));
  network.outbound.set('ws://192.168.1.27:17654', socket('lan', 'device-c'));
  network.relayServer.clients.add(socket('lan-inbound', 'device-d'));

  assert.equal(network.hasActiveRoomConnection(), true);
  assert.equal(network.disconnectActiveRoom(), true);
  assert.equal(network.hasActiveRoomConnection(), false);
  assert.equal(network.outbound.size, 0);
  assert.deepEqual(
    closed.map(({ networkMode }) => networkMode).sort(),
    ['lan', 'lan-inbound', 'petnet']
  );
  assert.ok(closed.every(({ code, reason }) => code === 1000 && reason === 'user-disconnect'));
});

test('discovery ignores self and exposes incompatible protocols without connecting', () => {
  const network = manager('device-z');
  network.connect = () => assert.fail('discovery must not connect without a user action');
  const self = network.discoveryAnnouncement();
  const incompatible = {
    ...self,
    userId: 'device-a',
    petId: 'pet-device-a',
    protocolVersion: PROTOCOL_VERSION - 1
  };

  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify(self)),
    { address: '127.0.0.1' }
  ), false);
  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify(incompatible)),
    { address: '192.168.1.20' }
  ), true);
  assert.deepEqual(
    network.status().discovery.peers.map(({ userId, protocolVersion, compatible }) => ({
      userId,
      protocolVersion,
      compatible
    })),
    [{ userId: 'device-a', protocolVersion: PROTOCOL_VERSION - 1, compatible: false }]
  );
  assert.throws(
    () => network.connectDiscoveredPeer('device-a'),
    /通信协议不兼容.*本机协议.*对方协议/
  );
  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify({ ...incompatible, protocolVersion: PROTOCOL_VERSION })),
    { address: '192.168.1.20' }
  ), true);
  assert.equal(network.status().discovery.peers[0].compatible, true);
});

test('game events use only the selected server socket', () => {
  const network = manager('device-a');
  const localSocket = { readyState: 1, meta: { localRelay: true } };
  const remoteSocket = {
    readyState: 1,
    meta: { url: 'ws://192.168.1.27:17654', peerUserId: 'device-z' }
  };
  network.localRelayUrl = 'ws://127.0.0.1:17654';
  network.gameServerUrl = 'ws://192.168.1.27:17654';
  network.outbound.set(network.localRelayUrl, localSocket);
  network.outbound.set(network.gameServerUrl, remoteSocket);
  const deliveries = [];
  network.send = (socket, message) => deliveries.push({ socket, message });

  assert.equal(network.sendGameEvent({
    gameId: 'runner',
    sessionId: 'selected-server',
    seq: 1,
    kind: 'session.start',
    payload: sceneStartPayload()
  }), true);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].socket, remoteSocket);
});

test('mutual discovered connections deterministically keep one game server', () => {
  const lower = manager('device-a');
  const remoteUrl = 'ws://192.168.1.27:17654';
  const lowerClosed = [];
  lower.gameServerUrl = remoteUrl;
  lower.outbound.set(remoteUrl, {
    readyState: 1,
    meta: { peerUserId: 'device-z' },
    close: (code, reason) => lowerClosed.push({ code, reason })
  });
  lower.relayServer.clients.add({
    readyState: 1,
    meta: {
      authenticated: true,
      userId: 'device-z',
      petId: 'pet-device-z'
    }
  });

  lower.reconcileGameServer();
  assert.equal(lower.gameServerUrl, null);
  assert.deepEqual(lowerClosed, [{
    code: 1000,
    reason: 'duplicate-peer-connection'
  }]);

  const higher = manager('device-z');
  higher.gameServerUrl = remoteUrl;
  higher.outbound.set(remoteUrl, {
    readyState: 1,
    meta: { peerUserId: 'device-a' }
  });
  higher.relayServer.clients.add({
    readyState: 1,
    meta: {
      authenticated: true,
      userId: 'device-a',
      petId: 'pet-device-a'
    }
  });

  higher.reconcileGameServer();
  assert.equal(higher.gameServerUrl, remoteUrl);
});

test('relay broadcasts state and interactions only to authenticated sockets', () => {
  const relay = new PetRelayServer();
  const received = [];
  const socket = (authenticated, name) => ({
    name,
    readyState: WebSocket.OPEN,
    meta: authenticated
      ? { authenticated: true, userId: 'owner-a', petId: 'pet-a', displayName: 'A' }
      : {},
    send: (encoded) => received.push({
      name,
      authenticated,
      message: JSON.parse(encoded)
    })
  });
  const sender = socket(true, 'sender');
  const observer = socket(true, 'observer');
  const unauthenticated = socket(false, 'unauthenticated');
  relay.clients.add(sender);
  relay.clients.add(observer);
  relay.clients.add(unauthenticated);

  relay.handleMessage(sender, Buffer.from(JSON.stringify({
    type: 'pet.snapshot',
    pet: {
      petId: 'pet-a',
      ownerId: 'owner-a',
      seq: 1,
      state: 'idle',
      space: { u: 0.2, v: 0.4 }
    }
  })), { isBinary: false });
  relay.flushPendingState();
  relay.handleMessage(sender, Buffer.from(JSON.stringify({
    type: 'pet.interaction',
    event: {
      eventId: 'heart-1',
      action: 'heart',
      targetPetId: 'pet-b',
      actorPetId: 'pet-a',
      actorOwnerId: 'owner-a',
      ignored: 'not-forwarded'
    }
  })), { isBinary: false });

  assert.deepEqual(
    received.filter((entry) => !entry.authenticated).map((entry) => entry.message.type),
    []
  );
  assert.deepEqual(
    received.filter((entry) => entry.authenticated).map((entry) => entry.message.type),
    ['room.frame', 'room.frame', 'pet.interaction']
  );
  const interaction = received.find((entry) => entry.message.type === 'pet.interaction');
  assert.equal('ignored' in interaction.message.event, false);
});

test('relay pending pose follows the asset snapshot published in the same flush window', () => {
  const relay = new PetRelayServer();
  const messages = [];
  relay.broadcast = (message) => messages.push(message);
  const oldHash = 'a'.repeat(64);
  const newHash = 'b'.repeat(64);
  const oldAsset = {
    hash: oldHash,
    mimeType: 'image/png',
    dataUrl: 'data:image/png;base64,AAAA'
  };
  const newAsset = {
    hash: newHash,
    mimeType: 'image/png',
    dataUrl: 'data:image/png;base64,BBBB'
  };
  const source = {
    meta: {
      authenticated: true,
      userId: 'owner-a',
      petId: 'pet-a',
      displayName: 'A'
    }
  };
  relay.assets.set('pet-a', oldAsset);
  relay.acceptPose(source, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 1,
    sceneId: 'runner',
    sessionId: 'session-a',
    scenePose: 'runner-air',
    basePose: 'jump',
    transform: sceneTransform()
  });
  relay.acceptSnapshot(source, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 2,
    state: 'playing',
    space: { u: 0.5, v: 0.5 },
    assetHash: newHash,
    asset: newAsset
  });
  relay.flushPendingState();

  const snapshot = messages.find((message) => message.type === 'pet.snapshot');
  const poseMessage = messages.find((message) => message.type === 'pet.pose');
  assert.equal(snapshot.pet.asset.hash, newHash);
  assert.equal(poseMessage.pose.assetHash, newHash);
  assert.equal(poseMessage.pose.asset.hash, newHash);
});

test('relay clears cached scene poses when participants end their session', () => {
  const relay = new PetRelayServer();
  relay.broadcast = () => {};
  relay.send = () => {};
  const host = {
    meta: { authenticated: true, userId: 'host-owner', petId: 'host-pet', displayName: 'Host' }
  };
  const guest = {
    meta: { authenticated: true, userId: 'guest-owner', petId: 'guest-pet', displayName: 'Guest' }
  };
  const pose = (petId, ownerId, seq) => ({
    petId,
    ownerId,
    seq,
    sceneId: 'runner',
    sessionId: 'shared-session',
    scenePose: 'runner-ground',
    basePose: 'run',
    transform: sceneTransform()
  });
  relay.acceptPose(host, pose('host-pet', 'host-owner', 2));
  relay.acceptPose(guest, pose('guest-pet', 'guest-owner', 2));
  assert.equal(relay.acceptGameEvent(host, {
    eventId: 'start-1',
    gameId: 'runner',
    sessionId: 'shared-session',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: { seed: 42, fixedHz: 120, rules: {} }
  }), true);
  assert.equal(relay.acceptGameEvent(guest, {
    eventId: 'join-1',
    gameId: 'runner',
    sessionId: 'shared-session',
    seq: 1,
    kind: 'session.join',
    actorPetId: 'guest-pet',
    actorOwnerId: 'guest-owner',
    payload: {}
  }), true);
  assert.equal(relay.poses.has('host-pet'), true);
  assert.equal(relay.poses.has('guest-pet'), true);

  assert.equal(relay.acceptGameEvent(host, {
    eventId: 'end-1',
    gameId: 'runner',
    sessionId: 'shared-session',
    seq: 2,
    kind: 'session.end',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: { reason: 'user-exit' }
  }), true);
  assert.equal(relay.poses.has('host-pet'), false);
  assert.equal(relay.poses.has('guest-pet'), true);

  assert.equal(relay.acceptGameEvent(guest, {
    eventId: 'end-2',
    gameId: 'runner',
    sessionId: 'shared-session',
    seq: 2,
    kind: 'session.end',
    actorPetId: 'guest-pet',
    actorOwnerId: 'guest-owner',
    payload: { reason: 'user-exit' }
  }), true);
  assert.equal(relay.poses.size, 0);
  assert.equal(relay.pendingPoses.size, 0);
});

test('relay rejects binary frames with text-json-required', () => {
  const relay = new PetRelayServer();
  const closed = [];
  relay.handleMessage({
    close: (code, reason) => closed.push({ code, reason })
  }, Buffer.from(JSON.stringify({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    userId: 'owner-a',
    petId: 'pet-a'
  })), { isBinary: true });
  assert.deepEqual(closed, [{ code: 1003, reason: 'text-json-required' }]);
});

test('numeric protocol fields reject null, empty strings, and booleans', () => {
  const network = manager();
  const validPet = {
    petId: 'pet-b',
    ownerId: 'owner-b',
    seq: 1,
    state: 'idle',
    space: { u: 0.2, v: 0.4 }
  };
  assert.equal(network.validPet(validPet), true);
  assert.equal(network.validPet({ ...validPet, seq: '2' }), true);
  for (const invalid of [null, '', '   ', true, false, []]) {
    assert.equal(network.validPet({ ...validPet, seq: invalid }), false);
    assert.equal(network.validPet({
      ...validPet,
      space: { u: invalid, v: 0.4 }
    }), false);
  }

  const validPose = {
    petId: 'pet-b',
    ownerId: 'owner-b',
    seq: 1,
    sceneId: 'runner',
    sessionId: 'session-a',
    scenePose: 'runner-ground',
    basePose: 'run',
    transform: sceneTransform()
  };
  assert.equal(network.validPose(validPose), true);
  assert.equal(network.validPose({
    ...validPose,
    transform: { ...validPose.transform, width: true }
  }), false);
  assert.equal(network.validPose({
    ...validPose,
    transform: { ...validPose.transform, opacity: null }
  }), false);

  const interaction = {
    eventId: 'grab-1',
    action: 'grab',
    targetPetId: 'pet-b',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    grabId: 'grab-gesture',
    phase: 'change',
    space: { u: 0.2, v: 0.4 }
  };
  assert.equal(network.validInteraction(interaction), true);
  assert.equal(network.validInteraction({
    ...interaction,
    space: { u: null, v: 0.4 }
  }), false);
  assert.equal(network.validInteraction({
    ...interaction,
    space: { u: true, v: 0.4 }
  }), false);

  const gameEvent = {
    eventId: 'join-1',
    gameId: 'runner',
    sessionId: 'session-a',
    seq: 1,
    kind: 'session.join',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    payload: {}
  };
  assert.equal(network.validGameEvent(gameEvent), true);
  assert.equal(network.validGameEvent({ ...gameEvent, seq: true }), false);
  assert.equal(network.validGameEvent({ ...gameEvent, seq: null }), false);
});

test('reconnecting while previous socket is closing opens a fresh connection', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const hellos = [];
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message.type === 'hello') hellos.push(message.userId);
      } catch {
        // Ignore malformed test messages.
      }
    });
  });
  const network = manager('device-a');
  const url = `ws://127.0.0.1:${server.address().port}`;
  try {
    network.connectRemoteServer(url);
    await network.waitForOutboundOpen(url, 1000);
    const firstSocket = network.outbound.get(url);
    network.disconnect(url);
    assert.equal(firstSocket.readyState, WebSocket.CLOSING);
    network.connectRemoteServer(url);
    await network.waitForOutboundOpen(url, 1000);
    assert.notEqual(network.outbound.get(url), firstSocket);
    assert.equal(network.outbound.get(url).readyState, WebSocket.OPEN);
    const startedAt = Date.now();
    while (hellos.length < 2 && Date.now() - startedAt < 1000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(hellos.length, 2);
  } finally {
    network.disconnect(url);
    await new Promise((resolve) => server.close(resolve));
  }
});

test('standalone network clients never create a relay and detach from injected relays', async () => {
  const identity = { userId: 'owner', petId: 'pet', displayName: 'Pet' };
  const client = new PetNetworkClient({ identity });
  assert.equal(client.relayServer, null);
  assert.equal(client.status().inboundCount, 0);
  assert.equal(client.hasActiveRoomConnection(), false);
  await assert.rejects(client.startServer(0), /本地中继/);
  await client.shutdown();

  const relayServer = new PetRelayServer();
  const host = new PetNetworkClient({ identity, relayServer });
  assert.equal(relayServer.listenerCount('status'), 1);
  await host.shutdown();
  assert.equal(relayServer.listenerCount('status'), 0);
});
