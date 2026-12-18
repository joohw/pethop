'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const {
  LEGACY_PET_PACKAGE_FORMAT_VERSION,
  PET_PACKAGE_FORMAT_VERSION,
  PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest,
  normalizePetStates
} = require('./pet-state-profile');
const { MAX_ATLAS_BYTES } = require('./pet-package-archive');

const FRAME_MIME_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
});

function imageAsset(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
  };
  const mimeType = mimeTypes[extension];
  if (!mimeType) throw new Error('宠物素材仅支持 PNG、JPEG 或 WebP');
  const data = fs.readFileSync(filePath);
  if (data.length > MAX_ATLAS_BYTES) throw new Error('宠物 atlas 不能超过 2 MiB');
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${data.toString('base64')}`
  };
}

function normalizePetProfile(manifest, manifestPath) {
  if (!manifest || typeof manifest !== 'object') throw new Error('宠物包格式无效');
  const formatVersion = Number(manifest.formatVersion);
  if (![LEGACY_PET_PACKAGE_FORMAT_VERSION, PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
    PET_PACKAGE_FORMAT_VERSION].includes(formatVersion)) {
    throw new Error('pethop 只支持 formatVersion 3、4 或 5 宠物包');
  }
  const baseDirectory = path.dirname(manifestPath);
  if (isDirectoryPetFormat(formatVersion)) {
    return normalizeDirectoryPetProfile(manifest, manifestPath, (resourcePath) => {
      const resolved = path.resolve(baseDirectory, ...resourcePath.split('/'));
      const relative = path.relative(baseDirectory, resolved);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relative)) {
        throw new Error(`宠物资源路径越界：${resourcePath}`);
      }
      return fs.readFileSync(resolved);
    });
  }
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('宠物 ID 必须使用小写 kebab-case');
  const sprite = manifest.sprite;
  if (!sprite || Number(sprite.cellWidth) !== 192 ||
      Number(sprite.cellHeight) !== 208 || Number(sprite.columns) !== 8) {
    throw new Error('宠物精灵图必须使用 192×208 单格和 8 列布局');
  }
  const animations = normalizePetAnimations(manifest.animations);
  const states = normalizePetStates(manifest.states, animations, formatVersion);
  const image = String(sprite.image || '').trim();
  if (!image) throw new Error('宠物包缺少 sprite.image');
  const asset = imageAsset(path.resolve(baseDirectory, image));
  return {
    formatVersion,
    id,
    name: String(manifest.name || path.basename(manifestPath, path.extname(manifestPath))).slice(0, 60),
    pet: {
      ...asset,
      sprite: {
        cellWidth: 192,
        cellHeight: 208,
        columns: 8,
        anchor: {
          x: Math.max(0, Math.min(1, Number(sprite.anchor?.x) || 0.5)),
          y: Math.max(0, Math.min(1, Number(sprite.anchor?.y) || 0.9))
        }
      },
      animations,
      states,
      defaultAnimation: 'idle'
    }
  };
}

function normalizePetAnimations(value) {
  const allowedRows = new Map([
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
  const animations = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('宠物包缺少 animations');
  }
  for (const [name, definition] of Object.entries(value)) {
    if (!allowedRows.has(name) || !definition || typeof definition !== 'object') {
      throw new Error(`无效一级动画：${name}`);
    }
    if (definition.source !== undefined) {
      const source = String(definition.source);
      if (!allowedRows.has(source)) throw new Error(`动画 ${name} 引用了无效来源`);
      animations[name] = { source, flipX: Boolean(definition.flipX) };
      continue;
    }
    const frames = definition.frames;
    if (Number(definition.row) !== allowedRows.get(name) ||
        !Array.isArray(frames) || frames.length < 1 || frames.length > 8 ||
        frames.some((frame) => !Number.isInteger(frame) || frame < 0 || frame > 7)) {
      throw new Error(`动画 ${name} 的行或帧定义无效`);
    }
    const fps = Number(definition.fps);
    if (!Number.isFinite(fps) || fps <= 0 || fps > 30) throw new Error(`动画 ${name} 的 fps 无效`);
    const playback = String(definition.playback);
    if (!['loop', 'once', 'once-hold'].includes(playback)) {
      throw new Error(`动画 ${name} 的 playback 无效`);
    }
    animations[name] = {
      row: allowedRows.get(name),
      frames: frames.slice(),
      fps,
      playback
    };
  }
  if (!animations.idle || !animations['move-right']) {
    throw new Error('宠物包必须提供 idle 和 move-right');
  }
  for (const [name, definition] of Object.entries(animations)) {
    if (definition.source && !animations[definition.source]) {
      throw new Error(`动画 ${name} 的来源不存在：${definition.source}`);
    }
  }
  return animations;
}

function normalizePetResourcePath(value) {
  const reference = String(value || '').trim();
  if (!reference || reference.includes('\0') || reference.includes('\\') ||
      reference.startsWith('/') || /^[a-z]:/i.test(reference)) {
    throw new Error(`宠物资源路径无效：${reference}`);
  }
  const normalized = path.posix.normalize(reference.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`宠物资源路径越界：${reference}`);
  }
  if (!FRAME_MIME_TYPES[path.posix.extname(normalized).toLowerCase()]) {
    throw new Error(`宠物帧仅支持 PNG、JPEG 或 WebP：${reference}`);
  }
  return normalized;
}

function frameDataUrl(data, resourcePath) {
  const mimeType = FRAME_MIME_TYPES[path.posix.extname(resourcePath).toLowerCase()];
  if (!Buffer.isBuffer(data) || data.length < 1 || data.length > MAX_ATLAS_BYTES) {
    throw new Error(`宠物帧大小无效：${resourcePath}`);
  }
  return `data:${mimeType};base64,${data.toString('base64')}`;
}

function deterministicPetBundle(manifest, resources) {
  const zip = new AdmZip();
  const fixedTime = new Date('1980-01-01T00:00:00.000Z');
  zip.addFile(
    `${manifest.id}.pet.json`,
    Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  );
  for (const [resourcePath, data] of [...resources.entries()].sort(([a], [b]) =>
    a.localeCompare(b, 'en')
  )) {
    zip.addFile(resourcePath, data);
  }
  for (const entry of zip.getEntries()) entry.header.time = fixedTime;
  return zip.toBuffer();
}

function normalizeDirectoryPetProfile(manifest, manifestLabel, loadResource, bundleData = null) {
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('宠物 ID 必须使用小写 kebab-case');
  }
  const formatVersion = Number(manifest.formatVersion);
  const normalized = normalizeDirectoryPetManifest(manifest);
  const resources = new Map();
  const animations = {};
  for (const [name, animation] of Object.entries(normalized.animations)) {
    const frameDataUrls = animation.framePaths.map((reference) => {
      const resourcePath = normalizePetResourcePath(reference);
      let data = resources.get(resourcePath);
      if (!data) {
        data = loadResource(resourcePath);
        resources.set(resourcePath, data);
      }
      return frameDataUrl(data, resourcePath);
    });
    animations[name] = {
      fps: animation.fps,
      playback: animation.playback,
      frames: frameDataUrls.map((_, index) => index),
      frameDataUrls,
      ...(Array.isArray(animation.collisionTrack)
        ? { collisionTrack: animation.collisionTrack }
        : { frameColliders: animation.frameColliders || [] }),
      flipX: Boolean(animation.flipX),
      ...(animation.source ? { source: animation.source } : {})
    };
  }
  const data = bundleData || deterministicPetBundle(manifest, resources);
  if (data.length > 10 * 1024 * 1024) throw new Error('宠物 bundle 不能超过 10 MiB');
  const name = String(
    manifest.name || path.basename(manifestLabel, path.extname(manifestLabel))
  ).slice(0, 60);
  return {
    formatVersion,
    id,
    name,
    pet: {
      hash: crypto.createHash('sha256').update(data).digest('hex'),
      mimeType: 'application/zip',
      dataUrl: `data:application/zip;base64,${data.toString('base64')}`,
      sprite: {
        cellWidth: normalized.grid?.width || 192,
        cellHeight: normalized.grid?.height || 208,
        columns: 1,
        anchor: normalized.grid?.anchor || { x: 0.5, y: 0.9 }
      },
      animations,
      collisionShapes: normalized.collisionShapes || {},
      states: normalized.states,
      defaultAnimation: 'idle',
      wireProfile: {
        formatVersion,
        id,
        name,
        ...(formatVersion === PET_PACKAGE_FORMAT_VERSION
          ? { grid: normalized.grid, collisionShapes: manifest.collisionShapes, actions: manifest.actions }
          : { states: manifest.states }),
        defaultAnimation: 'idle'
      }
    }
  };
}

module.exports = { normalizePetProfile, normalizeDirectoryPetProfile };
