const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PetNetworkManager,
  PetRelayServer,
  PROTOCOL_VERSION,
  NETWORK_PORT,
  DISCOVERY_TYPE
} = require('../src/network-manager');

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
    seq: 3,
    sceneId: 'runner',
    sessionId: 'shared-runner',
    scenePose: 'runner-ground',
    basePose: 'move-right',
    space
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

  assert.equal('identity' in relay, false);
  assert.equal(relay.pets.get('pet-a').asset, undefined);
  assert.equal(relay.poses.get('pet-a').asset, undefined);
  assert.equal(relay.pets.get('pet-a').seq, 2);
  assert.equal(relay.pets.get('pet-a').state, 'move-right');
  assert.equal(relay.pets.get('pet-a').assetHash, 'asset-b');
  assert.equal(messages[0].pet.asset.hash, 'asset-a');
  assert.equal(messages[0].pet.assetHash, 'asset-a');
  assert.equal(messages[1].pet.asset, undefined);
  assert.equal(messages[1].pet.assetHash, 'asset-a');
  assert.equal(messages[2].pose.asset, undefined);
  assert.equal(messages[2].pose.assetHash, 'asset-a');
  assert.equal(messages[3].pet.seq, 2);
  assert.equal(messages[3].pet.state, 'move-right');
  assert.equal(messages[3].pet.assetHash, 'asset-b');
  assert.equal(messages[3].pet.asset.hash, 'asset-b');
});

test('relay converges competing starts to one canonical game session', () => {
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
    payload: { seed: 42 }
  });

  assert.equal(relay.acceptGameEvent(
    socketA,
    start('session-z', 'pet-a', 'owner-a')
  ), true);
  assert.equal(relay.acceptGameEvent(
    socketB,
    start('session-a', 'pet-b', 'owner-b')
  ), true);
  assert.equal(relay.activeGameSessions.get('runner').sessionId, 'session-a');
  assert.equal(broadcasts.length, 2);

  assert.equal(relay.acceptGameEvent(
    socketA,
    start('session-y', 'pet-a', 'owner-a')
  ), false);
  assert.equal(replies.at(-1).socket, socketA);
  assert.equal(replies.at(-1).message.event.sessionId, 'session-a');

  assert.equal(relay.acceptGameEvent(socketA, {
    eventId: 'guest-end',
    gameId: 'runner',
    sessionId: 'session-a',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    seq: 2,
    sentAt: 2,
    kind: 'session.end',
    payload: { reason: 'guest-left' }
  }), false);
  assert.equal(relay.activeGameSessions.get('runner').sessionId, 'session-a');
});

test('relay caches an observed remote session for later and downstream clients', () => {
  const relay = new PetRelayServer();
  const broadcasts = [];
  relay.broadcast = (message, except) => broadcasts.push({ message, except });
  const event = {
    eventId: 'remote-start',
    gameId: 'ski-adventure',
    sessionId: 'shared-ski',
    actorPetId: 'remote-pet',
    actorOwnerId: 'remote-owner',
    seq: 1,
    sentAt: 1,
    kind: 'session.start',
    payload: { seed: 42 }
  };

  assert.equal(relay.observeGameEvent(event), true);
  assert.equal(relay.activeGameSessions.get('ski-adventure'), event);
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].except, null);
  assert.equal(relay.observeGameEvent(event), false);
  assert.equal(broadcasts.length, 1);
});

function manager(userId = 'device-a') {
  return new PetNetworkManager({
    identity: {
      userId,
      petId: `pet-${userId}`,
      displayName: userId
    },
    asset: null
  });
}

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
    port: NETWORK_PORT
  });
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
  assert.deepEqual(connections, [{
    url: 'ws://192.168.1.27:17654',
    metadata: { peerUserId: 'device-z' }
  }]);
});

test('discovery ignores self and incompatible protocols without connecting', () => {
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
  ), false);
  assert.equal(network.handleDiscoveryMessage(
    Buffer.from(JSON.stringify({ ...incompatible, protocolVersion: PROTOCOL_VERSION })),
    { address: '192.168.1.20' }
  ), true);
});
