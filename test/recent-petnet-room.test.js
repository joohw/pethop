const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  loadRecentPetnetRoom,
  normalizeRecentPetnetRoom,
  recentPetnetRoomSummary,
  saveRecentPetnetRoom
} = require('../src/recent-petnet-room');

const roomId = 'room_0123456789abcdefghij';

test('recent petnet room persists the password needed to rejoin', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pethop-recent-room-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'recent-petnet-room.json');

  const saved = saveRecentPetnetRoom(filePath, {
    roomId,
    hasPassword: true,
    connectedAt: '2026-08-06T08:09:10.000Z',
    password: 'remember-me',
    ownerToken: 'must-not-persist',
    websocketUrl: 'wss://example.test/secret'
  });

  assert.deepEqual(saved, {
    roomId,
    hasPassword: true,
    password: 'remember-me',
    connectedAt: '2026-08-06T08:09:10.000Z'
  });
  assert.deepEqual(loadRecentPetnetRoom(filePath), saved);
  assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), saved);
  assert.deepEqual(recentPetnetRoomSummary(saved), {
    roomId,
    hasPassword: true,
    connectedAt: '2026-08-06T08:09:10.000Z'
  });
});

test('invalid recent room records are ignored', () => {
  assert.throws(
    () => normalizeRecentPetnetRoom({ roomId: 'room_short', connectedAt: 'today' }),
    /房间 ID 无效|连接时间/
  );
  assert.equal(loadRecentPetnetRoom(path.join(os.tmpdir(), 'missing-pethop-room.json')), null);
  assert.throws(
    () => normalizeRecentPetnetRoom({
      roomId,
      connectedAt: '2026-08-06T08:09:10.000Z',
      password: 'x'.repeat(129)
    }),
    /密码无效/
  );
});
