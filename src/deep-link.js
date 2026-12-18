const { normalizeRoomId } = require('./petnet-client');

const ROOM_DEEP_LINK_SCHEME = 'pethop';
const ROOM_INVITE_ORIGIN = 'https://pet-hop.online';
const MAX_DEEP_LINK_LENGTH = 2048;

function roomDeepLink(value) {
  return `${ROOM_DEEP_LINK_SCHEME}://join?roomId=${encodeURIComponent(normalizeRoomId(value))}`;
}

function roomInviteUrl(value) {
  return `${ROOM_INVITE_ORIGIN}/join/${encodeURIComponent(normalizeRoomId(value))}`;
}

function parseRoomDeepLink(value) {
  if (typeof value !== 'string' || value.length > MAX_DEEP_LINK_LENGTH) return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== `${ROOM_DEEP_LINK_SCHEME}:` ||
      url.hostname !== 'join' ||
      (url.pathname !== '' && url.pathname !== '/') ||
      url.username ||
      url.password ||
      url.port ||
      url.hash) return null;

  const roomIds = url.searchParams.getAll('roomId');
  const unexpectedParameter = [...url.searchParams.keys()].some((key) => key !== 'roomId');
  if (roomIds.length !== 1 || unexpectedParameter) return null;

  try {
    return { roomId: normalizeRoomId(roomIds[0]) };
  } catch {
    return null;
  }
}

function findRoomDeepLink(argv) {
  if (!Array.isArray(argv)) return null;
  for (const value of argv) {
    const invite = parseRoomDeepLink(value);
    if (invite) return invite;
  }
  return null;
}

module.exports = {
  ROOM_DEEP_LINK_SCHEME,
  findRoomDeepLink,
  parseRoomDeepLink,
  roomDeepLink,
  roomInviteUrl
};
