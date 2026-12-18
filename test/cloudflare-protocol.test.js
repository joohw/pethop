const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const desktopProtocol = require('../src/network-protocol');

async function loadWorkerProtocol() {
  return import(pathToFileURL(path.join(
    __dirname,
    '..',
    'server',
    'cloudflare',
    'src',
    'protocol.mjs'
  )).href);
}

async function loadRelayRoomCore() {
  return import(pathToFileURL(path.join(
    __dirname,
    '..',
    'server',
    'cloudflare',
    'src',
    'relay-room-core.mjs'
  )).href);
}

test('Cloudflare relay protocol constants match the desktop transport', async () => {
  const workerProtocol = await loadWorkerProtocol();
  for (const name of [
    'PROTOCOL_VERSION',
    'MAX_GAME_EVENT_PAYLOAD_BYTES',
    'MAX_GAME_EVENT_BYTES',
    'MAX_INTERACTION_EVENT_BYTES'
  ]) {
    assert.equal(workerProtocol[name], desktopProtocol[name], `${name} must stay in sync`);
  }
});

test('Cloudflare relay keeps pending pose assets consistent and clears ended scene poses', async () => {
  const { RelayRoomCore } = await loadRelayRoomCore();
  const core = new RelayRoomCore();
  const broadcasts = [];
  const io = {
    now: () => 1000,
    randomUUID: () => 'generated-event',
    broadcast: (message) => broadcasts.push(message)
  };
  const connection = {
    meta: {
      authenticated: true,
      connectionId: 'connection-a',
      userId: 'owner-a',
      petId: 'pet-a',
      displayName: 'Alpha'
    }
  };
  const oldHash = 'a'.repeat(64);
  const newHash = 'b'.repeat(64);
  const oldAsset = {
    hash: oldHash,
    mimeType: 'image/png',
    assetId: `pet-assets/sha256/aa/${oldHash}.png`
  };
  const newAsset = {
    hash: newHash,
    mimeType: 'application/zip',
    assetId: `pet-assets/sha256/bb/${newHash}.zip`
  };
  core.assets.set('pet-a', oldAsset);
  core.acceptPose(connection, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 1,
    sceneId: 'runner',
    sessionId: 'session-a',
    scenePose: 'runner-air',
    basePose: 'jump',
    transform: {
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
      opacity: 1
    }
  }, io);
  core.acceptSnapshot(connection, {
    petId: 'pet-a',
    ownerId: 'owner-a',
    seq: 2,
    state: 'playing',
    space: { u: 0.5, v: 0.5 },
    assetHash: newAsset.hash,
    asset: newAsset
  }, io);
  core.flushPendingState(io);
  const snapshot = broadcasts.find((message) => message.type === 'pet.snapshot');
  const poseMessage = broadcasts.find((message) => message.type === 'pet.pose');
  assert.equal(snapshot.pet.asset.hash, newAsset.hash);
  assert.equal(poseMessage.pose.assetHash, newAsset.hash);
  assert.equal(poseMessage.pose.asset.hash, newAsset.hash);

  core.routeGameEvent({
    eventId: 'start-1',
    gameId: 'runner',
    sessionId: 'session-a',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    payload: { seed: 42, fixedHz: 120, rules: {} }
  }, io);
  core.routeGameEvent({
    eventId: 'end-1',
    gameId: 'runner',
    sessionId: 'session-a',
    seq: 2,
    kind: 'session.end',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    payload: { reason: 'user-exit' }
  }, io);
  assert.equal(core.poses.size, 0);
  assert.equal(core.hasPendingState(), false);
});

test('Cloudflare and desktop relays accept and reject the same bounded events', async () => {
  const workerProtocol = await loadWorkerProtocol();
  const validInteraction = {
    eventId: 'interaction-1',
    action: 'heart',
    targetPetId: 'pet-b',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a'
  };
  const validGameEvent = {
    eventId: 'game-1',
    gameId: 'runner',
    sessionId: 'session-1',
    seq: 1,
    kind: 'session.join',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    payload: {}
  };
  const validGrabInteraction = {
    ...validInteraction,
    action: 'grab',
    grabId: 'grab-1',
    phase: 'change',
    space: { u: 0.4, v: 0.6 }
  };
  const corpus = [
    ['interaction', validInteraction, true],
    ['interaction', { ...validInteraction, eventId: 'x'.repeat(101) }, false],
    ['interaction', { ...validInteraction, actorPetId: 'bad pet' }, false],
    ['interaction', { ...validInteraction, ignored: '🐾'.repeat(2100) }, false],
    ['interaction', validGrabInteraction, true],
    ['interaction', { ...validGrabInteraction, space: { u: null, v: 0.6 } }, false],
    ['interaction', { ...validGrabInteraction, space: { u: true, v: 0.6 } }, false],
    ['game', validGameEvent, true],
    ['game', { ...validGameEvent, actorOwnerId: '' }, false],
    ['game', { ...validGameEvent, seq: true }, false],
    ['game', { ...validGameEvent, seq: null }, false],
    ['game', { ...validGameEvent, payload: { ignored: '🐾'.repeat(17000) } }, false]
  ];

  for (const [kind, value, expected] of corpus) {
    const desktopResult = kind === 'interaction'
      ? desktopProtocol.validInteraction(value)
      : desktopProtocol.validGameEvent(value);
    const workerResult = kind === 'interaction'
      ? workerProtocol.validInteraction(value)
      : workerProtocol.validGameEvent(value);
    assert.equal(desktopResult, expected);
    assert.equal(workerResult, expected);
  }
});
