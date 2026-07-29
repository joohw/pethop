const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PetNetworkManager,
  PROTOCOL_VERSION,
  NETWORK_PORT,
  DISCOVERY_TYPE
} = require('../src/network-manager');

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
