const test = require('node:test');
const assert = require('node:assert/strict');
const { createEphemeralRoomServer } = require('../server/room-server/room-server');
const { createPetnetControlServer } = require('../server/main-server/control-server');
const {
  createPetnetRoom,
  getPetnetRoom,
  issuePetnetRoomTicket,
  joinPetnetRoom,
  loginPetnet,
  normalizePetnetServerUrl,
  removePetnetRoomPassword,
  roomConnectionFromWebSocketUrl
} = require('../src/petnet-client');

test('petnet client creates, joins and removes a room password', async () => {
  const roomServer = createEphemeralRoomServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'petnet-client-test-secret-at-least-32-bytes'
  });
  let controlServer;
  try {
    const roomAddress = await roomServer.listen();
    const roomServerUrl = `http://127.0.0.1:${roomAddress.port}`;
    controlServer = createPetnetControlServer({
      host: '127.0.0.1',
      port: 0,
      secret: 'petnet-control-test-secret-at-least-32-bytes',
      roomServerUrls: [roomServerUrl]
    });
    const controlAddress = await controlServer.listen();
    const serverUrl = `http://127.0.0.1:${controlAddress.port}`;
    const session = await loginPetnet({
      serverUrl,
      userId: 'owner-a',
      displayName: 'Alpha'
    });
    await assert.rejects(
      createPetnetRoom({ serverUrl }),
      /请先登录/
    );
    const created = await createPetnetRoom({
      serverUrl,
      password: 'hoot',
      accessToken: session.accessToken
    });
    assert.equal(created.hasPassword, true);
    assert.equal(created.roomServerUrl, roomServerUrl);
    assert.match(created.websocketUrl, new RegExp(`^ws://127\\.0\\.0\\.1:${roomAddress.port}/`));
    assert.match(created.websocketUrl, /\?ticket=/);
    assert.equal(created.memberCount, 0);
    assert.equal(created.maxMembers, 16);

    const roomStatus = await getPetnetRoom({
      serverUrl,
      roomId: created.roomId,
      accessToken: session.accessToken
    });
    assert.deepEqual(
      {
        memberCount: roomStatus.memberCount,
        maxMembers: roomStatus.maxMembers,
        full: roomStatus.full,
        roomServerUrl: roomStatus.roomServerUrl
      },
      { memberCount: 0, maxMembers: 16, full: false, roomServerUrl }
    );

    await assert.rejects(
      joinPetnetRoom({
        serverUrl,
        roomId: created.roomId,
        password: 'wrong',
        accessToken: session.accessToken
      }),
      /房间密码错误/
    );
    const joined = await joinPetnetRoom({
      serverUrl,
      roomId: created.roomId,
      password: 'hoot',
      accessToken: session.accessToken
    });
    assert.equal(joined.roomId, created.roomId);
    const directConnection = roomConnectionFromWebSocketUrl(created.websocketUrl);
    assert.equal(directConnection.roomId, created.roomId);
    assert.equal(directConnection.roomServerUrl, roomServerUrl);
    assert.equal(directConnection.hasTicket, true);
    const refreshed = await issuePetnetRoomTicket({
      ...directConnection,
      password: 'hoot'
    });
    assert.equal(refreshed.roomId, created.roomId);
    assert.notEqual(refreshed.websocketUrl, created.websocketUrl);

    const removed = await removePetnetRoomPassword({
      serverUrl,
      roomId: created.roomId,
      ownerToken: created.ownerToken,
      accessToken: session.accessToken
    });
    assert.equal(removed.hasPassword, false);
    const publicConnection = await joinPetnetRoom({
      serverUrl,
      roomId: created.roomId,
      accessToken: session.accessToken
    });
    assert.equal(publicConnection.roomId, created.roomId);
    assert.equal(publicConnection.connectionTicket, undefined);
    assert.equal(publicConnection.websocketUrl.includes('?ticket='), false);
    assert.equal(
      roomConnectionFromWebSocketUrl(publicConnection.websocketUrl).hasTicket,
      false
    );
  } finally {
    if (controlServer) await controlServer.close();
    await roomServer.close();
  }
});

test('petnet server URL accepts only an HTTP server origin', () => {
  assert.equal(normalizePetnetServerUrl('rooms.example.com'), 'https://rooms.example.com');
  assert.equal(normalizePetnetServerUrl('http://127.0.0.1:17000/'), 'http://127.0.0.1:17000');
  assert.throws(() => normalizePetnetServerUrl('ws://rooms.example.com'), /http:\/\//);
  assert.throws(() => normalizePetnetServerUrl('https://rooms.example.com/path'), /服务器根地址/);
});

test('direct room URLs require a complete room id', () => {
  assert.throws(
    () => roomConnectionFromWebSocketUrl('ws://47.97.64.242:17001/v1/rooms/room_JK4R'),
    /房间不存在/
  );
});
