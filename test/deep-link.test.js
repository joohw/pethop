const assert = require('node:assert/strict');
const test = require('node:test');
const {
  findRoomDeepLink,
  parseRoomDeepLink,
  roomDeepLink,
  roomInviteUrl
} = require('../src/deep-link');

const roomId = 'room_0123456789abcdefghij';
const roomLink = `pethop://join?roomId=${roomId}`;

test('room deep links accept one normalized room id', () => {
  assert.deepEqual(parseRoomDeepLink(roomLink), { roomId });
  assert.equal(roomDeepLink(roomId), roomLink);
  assert.equal(roomInviteUrl(roomId), `https://pet-hop.online/join/${roomId}`);
  assert.deepEqual(parseRoomDeepLink(`PETHOP://join/?roomId=${roomId}`), { roomId });
  assert.deepEqual(findRoomDeepLink(['pethop.exe', '--hidden', roomLink]), { roomId });
});

test('room deep links reject credentials and unsupported shapes', () => {
  const invalidLinks = [
    `https://pet-hop.online/join?roomId=${roomId}`,
    `pethop://other?roomId=${roomId}`,
    `pethop://join/extra?roomId=${roomId}`,
    `pethop://join?roomId=room_short`,
    `pethop://join?roomId=${roomId}&roomId=${roomId}`,
    `pethop://join?roomId=${roomId}&password=secret`,
    `pethop://user:secret@join?roomId=${roomId}`,
    `pethop://join?roomId=${roomId}#fragment`
  ];

  for (const value of invalidLinks) assert.equal(parseRoomDeepLink(value), null);
  assert.equal(parseRoomDeepLink(null), null);
  assert.equal(findRoomDeepLink(['pethop.exe', 'not-a-link']), null);
  assert.throws(() => roomDeepLink('room_short'));
  assert.throws(() => roomInviteUrl('room_short'));
});
