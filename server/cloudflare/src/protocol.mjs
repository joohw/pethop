import assetReference from '../../../src/pet-asset-reference.js';
import petStateProfile from '../../../src/pet-state-profile.js';

const { MAX_NETWORK_ASSET_BYTES, validCdnAsset } = assetReference;
const {
  PET_PACKAGE_FORMAT_VERSION,
  PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest,
  normalizePetStates
} = petStateProfile;

export const PROTOCOL_VERSION = 21;
export const RELAY_STATE_FLUSH_INTERVAL_MS = 50;
export const MAX_WEBSOCKET_PAYLOAD_BYTES = 14 * 1024 * 1024;
export const MAX_SCENE_EVENT_LOG = 256;
export const MAX_GAME_EVENT_PAYLOAD_BYTES = 64 * 1024;
export const MAX_GAME_EVENT_BYTES = 72 * 1024;
export const MAX_INTERACTION_EVENT_BYTES = 4 * 1024;
const MAX_ASSET_DATA_URL_LENGTH = Math.ceil(MAX_NETWORK_ASSET_BYTES / 3) * 4 + 64;
const ALLOWED_INTERACTIONS = new Set(['punch', 'heart', 'grab', 'slingshot']);
const ALLOWED_GAME_EVENTS = new Set([
  'session.start',
  'session.join',
  'session.end',
  'input',
  'authority.frame',
  'authority.change',
  'checkpoint',
  'scene.event'
]);
const SCENE_FIXED_HZ = 120;
const ANIMATION_ROWS = new Map([
  ['idle', 0],
  ['move-right', 1],
  ['move-left', 2],
  ['move-up', 3],
  ['move-down', 4],
  ['hit', 5],
  ['dizzy', 6],
  ['sleep', 7],
  ['interact', 8]
]);
const BASE_POSES = new Set([
  'idle', 'walk', 'run', 'jump', 'hit', 'dizzy', 'sleep', 'interact'
]);

export function wireByteLength(value) {
  if (typeof value === 'string') return new TextEncoder().encode(value).byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  return new TextEncoder().encode(String(value)).byteLength;
}

function serializedByteLength(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Infinity;
  }
}

function isFiniteNumeric(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value));
}

function isFiniteNumericOrEmpty(value) {
  return value === undefined || value === null || value === '' || isFiniteNumeric(value);
}

function validPetId(value) {
  return typeof value === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}

function validOwnerId(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 100;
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

export function normalizeDisplayName(value, fallback = '远程用户') {
  if (typeof value !== 'string') return fallback;
  const displayName = value.trim().slice(0, 40);
  return displayName || fallback;
}

export function validHelloIdentity(message) {
  return message?.protocolVersion === PROTOCOL_VERSION &&
    validOwnerId(message.userId) &&
    validPetId(message.petId);
}

export function stripAsset(value) {
  const { asset: _asset, ...wireValue } = value;
  return wireValue;
}

export function validAsset(asset) {
  if (!asset || typeof asset.hash !== 'string' ||
      (asset.profile && !validProfile(asset.profile))) return false;
  const inline = typeof asset.dataUrl === 'string' &&
    /^data:(?:image\/(?:png|jpeg|webp)|application\/zip);base64,/i.test(asset.dataUrl) &&
    asset.dataUrl.length <= MAX_ASSET_DATA_URL_LENGTH;
  return inline || validCdnAsset(asset);
}

export function validProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  let serializedLength;
  try {
    serializedLength = JSON.stringify(profile).length;
  } catch {
    return false;
  }
  const formatVersion = Number(profile.formatVersion);
  if (serializedLength > 64 * 1024 ||
      ![3, PREVIOUS_PET_PACKAGE_FORMAT_VERSION, PET_PACKAGE_FORMAT_VERSION]
        .includes(formatVersion) ||
      typeof profile.id !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id) ||
      typeof profile.name !== 'string' || profile.defaultAnimation !== 'idle') return false;
  if (isDirectoryPetFormat(formatVersion)) {
    try {
      normalizeDirectoryPetManifest(profile);
      return true;
    } catch {
      return false;
    }
  }
  if (
      profile.sprite?.cellWidth !== 192 ||
      profile.sprite?.cellHeight !== 208 ||
      profile.sprite?.columns !== 8 ||
      !Number.isFinite(Number(profile.sprite?.anchor?.x)) ||
      !Number.isFinite(Number(profile.sprite?.anchor?.y)) ||
      Number(profile.sprite.anchor.x) < 0 ||
      Number(profile.sprite.anchor.x) > 1 ||
      Number(profile.sprite.anchor.y) < 0 ||
      Number(profile.sprite.anchor.y) > 1 ||
      !profile.animations ||
      typeof profile.animations !== 'object' ||
      Array.isArray(profile.animations) ||
      !profile.animations.idle ||
      !profile.animations['move-right']) return false;
  for (const [name, animation] of Object.entries(profile.animations)) {
    if (!ANIMATION_ROWS.has(name) || !animation || typeof animation !== 'object') return false;
    if (animation.source !== undefined) {
      if (!ANIMATION_ROWS.has(animation.source) ||
          !profile.animations[animation.source] ||
          animation.row !== undefined ||
          animation.frames !== undefined ||
          animation.fps !== undefined ||
          animation.playback !== undefined) return false;
      continue;
    }
    if (Number(animation.row) !== ANIMATION_ROWS.get(name) ||
        !Array.isArray(animation.frames) ||
        animation.frames.length < 1 ||
        animation.frames.length > 8 ||
        animation.frames.some((frame) =>
          !Number.isInteger(frame) || frame < 0 || frame > 7
        ) ||
        !Number.isFinite(Number(animation.fps)) ||
        Number(animation.fps) <= 0 ||
        Number(animation.fps) > 30 ||
        !['loop', 'once', 'once-hold'].includes(animation.playback)) return false;
  }
  try {
    normalizePetStates(profile.states, profile.animations, formatVersion);
    return true;
  } catch {
    return false;
  }
}

export function validPet(pet) {
  return pet && typeof pet === 'object' &&
    typeof pet.petId === 'string' &&
    typeof pet.ownerId === 'string' &&
    typeof pet.state === 'string' &&
    validAssetReference(pet.assetHash) &&
    isFiniteNumeric(pet.seq) &&
    pet.space && typeof pet.space === 'object' &&
    isFiniteNumeric(pet.space.u) &&
    isFiniteNumeric(pet.space.v);
}

export function validPose(pose) {
  return pose && typeof pose === 'object' &&
    typeof pose.petId === 'string' &&
    typeof pose.ownerId === 'string' &&
    validAssetReference(pose.assetHash) &&
    isFiniteNumeric(pose.seq) &&
    typeof pose.sceneId === 'string' &&
    /^[a-z][a-z0-9-]{0,39}$/.test(pose.sceneId) &&
    typeof pose.sessionId === 'string' &&
    pose.sessionId.length > 0 &&
    pose.sessionId.length <= 100 &&
    typeof pose.scenePose === 'string' &&
    /^[a-z][a-z0-9-]{0,63}$/.test(pose.scenePose) &&
    BASE_POSES.has(pose.basePose) &&
    (pose.state === undefined || pose.state === 'playing') &&
    pose.space === undefined &&
    pose.sceneSpace === undefined &&
    pose.transform &&
    typeof pose.transform === 'object' &&
    isFiniteNumeric(pose.transform.x) &&
    isFiniteNumeric(pose.transform.y) &&
    isFiniteNumeric(pose.transform.vx) &&
    isFiniteNumeric(pose.transform.vy) &&
    isFiniteNumeric(pose.transform.rotation) &&
    isFiniteNumeric(pose.transform.direction) &&
    (Number(pose.transform.direction) === -1 || Number(pose.transform.direction) === 1) &&
    isFiniteNumeric(pose.transform.width) &&
    Number(pose.transform.width) > 0 && Number(pose.transform.width) <= 512 &&
    isFiniteNumeric(pose.transform.height) &&
    Number(pose.transform.height) > 0 && Number(pose.transform.height) <= 512 &&
    isFiniteNumeric(pose.transform.scaleX) &&
    Math.abs(Number(pose.transform.scaleX)) > 0 &&
    Math.abs(Number(pose.transform.scaleX)) <= 8 &&
    isFiniteNumeric(pose.transform.scaleY) &&
    Math.abs(Number(pose.transform.scaleY)) > 0 &&
    Math.abs(Number(pose.transform.scaleY)) <= 8 &&
    isFiniteNumeric(pose.transform.opacity) &&
    Number(pose.transform.opacity) >= 0 &&
    Number(pose.transform.opacity) <= 1;
}

function validAssetReference(assetHash) {
  return assetHash === undefined ||
    (typeof assetHash === 'string' && assetHash.length > 0 && assetHash.length <= 128);
}

export function validInteraction(event) {
  if (!event || typeof event.eventId !== 'string' ||
      event.eventId.length < 1 || event.eventId.length > 100 ||
      serializedByteLength(event) > MAX_INTERACTION_EVENT_BYTES ||
      !ALLOWED_INTERACTIONS.has(event.action) ||
      !validPetId(event.targetPetId) ||
      !validPetId(event.actorPetId) ||
      !validOwnerId(event.actorOwnerId)) return false;
  if (event.action !== 'grab' && event.action !== 'slingshot') return true;
  if (typeof event.grabId !== 'string' || event.grabId.length < 1 ||
      event.grabId.length > 100 ||
      !['start', 'change', 'stop'].includes(event.phase)) return false;
  return event.space &&
    typeof event.space === 'object' &&
    isFiniteNumeric(event.space.u) &&
    Number(event.space.u) >= 0 && Number(event.space.u) <= 1 &&
    isFiniteNumeric(event.space.v) &&
    Number(event.space.v) >= 0 && Number(event.space.v) <= 1;
}

export function validGameEvent(event) {
  return event && typeof event === 'object' &&
    typeof event.eventId === 'string' &&
    event.eventId.length > 0 &&
    event.eventId.length <= 100 &&
    serializedByteLength(event) <= MAX_GAME_EVENT_BYTES &&
    /^[a-z][a-z0-9-]{0,39}$/.test(event.gameId) &&
    typeof event.sessionId === 'string' &&
    event.sessionId.length > 0 &&
    event.sessionId.length <= 100 &&
    isFiniteNumeric(event.seq) &&
    Number.isInteger(Number(event.seq)) &&
    Number(event.seq) > 0 &&
    ALLOWED_GAME_EVENTS.has(event.kind) &&
    validPetId(event.actorPetId) &&
    validOwnerId(event.actorOwnerId) &&
    event.payload && (
      typeof event.payload === 'object' &&
      !Array.isArray(event.payload) &&
      serializedByteLength(event.payload) <= MAX_GAME_EVENT_PAYLOAD_BYTES
    ) && validGameEventPayload(event.kind, event.payload);
}

function validAuthorityEnvelope(payload) {
  return isFiniteNumeric(payload.authorityEpoch) &&
    Number.isInteger(Number(payload.authorityEpoch)) &&
    Number(payload.authorityEpoch) > 0 &&
      validPetId(payload.authorityPetId);
}

function validSceneCollider(collider) {
  if (collider === undefined) return true;
  if (!collider || typeof collider !== 'object' || Array.isArray(collider)) return false;
  if (collider.type === 'polygon') {
    return Array.isArray(collider.points) &&
      collider.points.length >= 3 && collider.points.length <= 16 &&
      collider.points.every((point) =>
        point && isFiniteNumeric(point.x) && isFiniteNumeric(point.y) &&
        Math.abs(Number(point.x)) <= 1000000 && Math.abs(Number(point.y)) <= 1000000
      );
  }
  return isFiniteNumeric(collider.radiusX) && Number(collider.radiusX) > 0 &&
    Number(collider.radiusX) <= 1000000 &&
    isFiniteNumeric(collider.radiusY) && Number(collider.radiusY) > 0 &&
    Number(collider.radiusY) <= 1000000 &&
    isFiniteNumericOrEmpty(collider.offsetX) &&
    Math.abs(Number(collider.offsetX || 0)) <= 1000000 &&
    isFiniteNumericOrEmpty(collider.offsetY) &&
    Math.abs(Number(collider.offsetY || 0)) <= 1000000;
}

function validAuthorityActor(actor) {
  const transform = actor?.pose?.transform;
  return actor && typeof actor === 'object' &&
    validPetId(actor.petId) &&
    (actor.ownerId === null || actor.ownerId === undefined ||
      validOwnerId(actor.ownerId)) &&
    isFiniteNumeric(actor.ackClientSeq) &&
    Number.isInteger(Number(actor.ackClientSeq)) && Number(actor.ackClientSeq) >= 0 &&
    actor.state && typeof actor.state === 'object' && !Array.isArray(actor.state) &&
    actor.pose && typeof actor.pose === 'object' && !Array.isArray(actor.pose) &&
    typeof actor.pose.scenePose === 'string' && actor.pose.scenePose.length <= 100 &&
    typeof actor.pose.basePose === 'string' && actor.pose.basePose.length <= 100 &&
    validSceneCollider(actor.pose.collider) &&
    transform && typeof transform === 'object' && !Array.isArray(transform) &&
    [transform.x, transform.y, transform.vx, transform.vy, transform.rotation,
      transform.width, transform.height, transform.scaleX, transform.scaleY,
      transform.opacity].every(isFiniteNumeric);
}

function validGameEventPayload(kind, payload) {
  if (kind === 'session.start') {
    return isFiniteNumeric(payload.seed) &&
      Number.isInteger(Number(payload.seed)) &&
      isFiniteNumeric(payload.fixedHz) &&
      Number.isInteger(Number(payload.fixedHz)) &&
      Number(payload.fixedHz) === SCENE_FIXED_HZ &&
      payload.rules && typeof payload.rules === 'object' && !Array.isArray(payload.rules);
  }
  if (kind === 'session.join') return Object.keys(payload).length === 0;
  if (kind === 'session.end') {
    return typeof payload.reason === 'string' && payload.reason.length <= 100;
  }
  if (kind === 'input') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.clientSeq) &&
      Number.isInteger(Number(payload.clientSeq)) && Number(payload.clientSeq) > 0 &&
      isFiniteNumeric(payload.targetTick) &&
      Number.isInteger(Number(payload.targetTick)) && Number(payload.targetTick) >= 0 &&
      typeof payload.control === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(payload.control) &&
      ['trigger', 'start', 'stop', 'change'].includes(payload.phase) &&
      (payload.targetPetId === undefined || (
        typeof payload.targetPetId === 'string' &&
        payload.targetPetId.length > 0 && payload.targetPetId.length <= 100
      ));
  }
  if (kind === 'authority.change') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      Array.isArray(payload.participants) && payload.participants.length <= 16 &&
      payload.participants.every(validPetId);
  }
  if (kind === 'authority.frame') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      Array.isArray(payload.actors) && payload.actors.length <= 16 &&
      payload.actors.every(validAuthorityActor);
  }
  if (kind === 'checkpoint') {
    return validAuthorityEnvelope(payload) &&
      Number(payload.checkpointVersion) === 1 &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      payload.world && typeof payload.world === 'object' && !Array.isArray(payload.world) &&
      Array.isArray(payload.actors) && payload.actors.length <= 16 &&
      payload.actors.every(validAuthorityActor);
  }
  if (kind === 'scene.event') {
    return validAuthorityEnvelope(payload) &&
      isFiniteNumeric(payload.sceneTick) &&
      Number.isInteger(Number(payload.sceneTick)) && Number(payload.sceneTick) >= 0 &&
      typeof payload.eventType === 'string' &&
      /^[a-z][a-z0-9.-]{0,63}$/.test(payload.eventType);
  }
  return false;
}

export { validCdnAsset };
