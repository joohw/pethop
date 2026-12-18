const fs = require('node:fs');
const path = require('node:path');
const { normalizeRoomId } = require('./petnet-client');

function normalizeRecentPetnetRoom(value) {
  if (!value || typeof value !== 'object') throw new Error('最近房间记录无效');
  const roomId = normalizeRoomId(value.roomId);
  if (typeof value.connectedAt !== 'string') throw new Error('最近房间连接时间无效');
  const connectedAt = new Date(value.connectedAt);
  if (Number.isNaN(connectedAt.getTime())) throw new Error('最近房间连接时间无效');
  if (value.password !== undefined && value.password !== null &&
      (typeof value.password !== 'string' || value.password.length > 128)) {
    throw new Error('最近房间密码无效');
  }
  return {
    roomId,
    hasPassword: value.hasPassword === true,
    password: typeof value.password === 'string' && value.password ? value.password : null,
    connectedAt: connectedAt.toISOString()
  };
}

function recentPetnetRoomSummary(value) {
  if (!value) return null;
  const recentRoom = normalizeRecentPetnetRoom(value);
  return {
    roomId: recentRoom.roomId,
    hasPassword: recentRoom.hasPassword,
    connectedAt: recentRoom.connectedAt
  };
}

function loadRecentPetnetRoom(filePath) {
  try {
    return normalizeRecentPetnetRoom(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return null;
  }
}

function saveRecentPetnetRoom(filePath, value) {
  const recentRoom = normalizeRecentPetnetRoom(value);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(recentRoom, null, 2), 'utf8');
  return recentRoom;
}

module.exports = {
  loadRecentPetnetRoom,
  normalizeRecentPetnetRoom,
  recentPetnetRoomSummary,
  saveRecentPetnetRoom
};
