// Workers receive strings and ArrayBuffer views; validators are shared with Node.
import protocol from '../../../src/network-protocol.js';

export const {
  PROTOCOL_VERSION, RELAY_STATE_FLUSH_INTERVAL_MS, MAX_WEBSOCKET_PAYLOAD_BYTES,
  MAX_SCENE_EVENT_LOG, MAX_GAME_EVENT_PAYLOAD_BYTES, MAX_GAME_EVENT_BYTES,
  MAX_INTERACTION_EVENT_BYTES, normalizeDisplayName, validHelloIdentity,
  stripAsset, validAsset, validProfile, validPet, validPose, validInteraction,
  validGameEvent, validCdnAsset
} = protocol;

export function wireByteLength(value) {
  if (typeof value === 'string') return new TextEncoder().encode(value).byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  return new TextEncoder().encode(String(value)).byteLength;
}

export function parseWireMessage(raw) {
  try {
    const text = typeof raw === 'string'
      ? raw
      : new TextDecoder().decode(raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
