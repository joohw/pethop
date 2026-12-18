const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RoomDirectory,
  issueSession,
  verifySession
} = require('../server/main-server/control-server');

test('control plane chooses the healthy room node with the lowest reported load', async () => {
  const loads = new Map([
    ['http://room-a.example:17001/healthz', {
      ok: true,
      roomCount: 5,
      connectionCount: 2,
      pendingRoomCount: 0,
      performance: { receivedMessagesPerSecond: 120 }
    }],
    ['https://room-b.example/healthz', {
      ok: true, roomCount: 10, connectionCount: 0, pendingRoomCount: 1
    }]
  ]);
  const directory = new RoomDirectory([
    'http://room-a.example:17001',
    'https://room-b.example'
  ], {
    fetchImpl: async (url) => {
      const load = loads.get(url);
      if (!load) throw new Error('offline');
      return { ok: true, json: async () => load };
    }
  });
  await directory.refreshLoads();
  assert.equal(
    directory.status().find((node) => node.url === 'http://room-a.example:17001')
      .performance.receivedMessagesPerSecond,
    120
  );
  assert.equal(directory.allocate(), 'https://room-b.example');
  directory.release('https://room-b.example');

  loads.delete('https://room-b.example/healthz');
  await directory.refreshLoads();
  assert.equal(directory.allocate(), 'http://room-a.example:17001');
  directory.release('http://room-a.example:17001');
  assert.equal(directory.status().find((node) => node.url === 'https://room-b.example').healthy, false);

  directory.register('room_test', 'https://room-b.example');
  assert.equal(directory.resolve('room_test'), 'https://room-b.example');
});

test('control plane refuses allocation when no room node is healthy', () => {
  const directory = new RoomDirectory(['http://room-a.example:17001']);
  assert.throws(() => directory.allocate(), /room-server-unavailable/);
});

test('control plane login sessions are signed and expire', () => {
  const secret = Buffer.from('control-session-test-secret-at-least-32-bytes');
  const session = issueSession(secret, {
    userId: 'owner-a',
    displayName: 'Alpha'
  }, 60_000);
  assert.equal(verifySession(secret, session.accessToken).userId, 'owner-a');
  assert.equal(verifySession(secret, `${session.accessToken}x`), null);
  assert.equal(verifySession(secret, session.accessToken, session.expiresAt + 1), null);
});
