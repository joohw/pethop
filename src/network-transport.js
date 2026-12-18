'use strict';

const { WebSocket } = require('ws');

const NETWORK_PORT = 17654;
const HEARTBEAT_INTERVAL_MS = 8000;
const HEARTBEAT_TIMEOUT_MS = 20000;
const SOCKET_HIGH_WATER_MARK_BYTES = 512 * 1024;
const SOCKET_BACKPRESSURE_TIMEOUT_MS = 10 * 1000;
const WEBSOCKET_COMPRESSION = Object.freeze({
  threshold: 1024,
  clientNoContextTakeover: true,
  serverNoContextTakeover: true
});
function isOpen(socket) {
  return socket && socket.readyState === WebSocket.OPEN;
}

function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('请输入 WebSocket 地址');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw) && !/^wss?:\/\//i.test(raw)) {
    throw new Error('仅支持 ws:// 或 wss:// 地址');
  }
  const withProtocol = /^wss?:\/\//i.test(raw) ? raw : `ws://${raw}`;
  const url = new URL(withProtocol);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('仅支持 ws:// 或 wss:// 地址');
  }
  const authority = withProtocol.slice(withProtocol.indexOf('://') + 3).split(/[/?#]/)[0];
  const hasExplicitPort = authority.startsWith('[')
    ? /^\[[^\]]+\]:\d+$/.test(authority)
    : /:\d+$/.test(authority);
  if (url.protocol === 'ws:' && !hasExplicitPort) {
    url.port = String(NETWORK_PORT);
  }
  return url.toString().replace(/\/$/, '');
}

function parseWireMessage(raw) {
  try {
    return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
  } catch {
    return null;
  }
}


module.exports = {
  NETWORK_PORT, HEARTBEAT_INTERVAL_MS, HEARTBEAT_TIMEOUT_MS, SOCKET_HIGH_WATER_MARK_BYTES,
  SOCKET_BACKPRESSURE_TIMEOUT_MS, WEBSOCKET_COMPRESSION, isOpen, normalizeUrl, parseWireMessage
};
