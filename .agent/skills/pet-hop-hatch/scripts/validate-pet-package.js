#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const manifestPath = path.resolve(process.argv[2] || '');
const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_ATLAS_BYTES = 2 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
if (!process.argv[2]) {
  console.error('Usage: validate-pet-package.js /absolute/path/to/pet.pet.json');
  process.exit(2);
}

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
const playbackValues = new Set(['loop', 'once', 'once-hold']);
const errors = [];
let manifest;

try {
  if (fs.statSync(manifestPath).size > MAX_MANIFEST_BYTES) {
    throw new Error('manifest must not exceed 128 KB');
  }
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (error) {
  console.error(`Invalid manifest: ${error.message}`);
  process.exit(1);
}

if (manifest.formatVersion !== 3) errors.push('formatVersion must be 3');
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id || '')) {
  errors.push('id must use lowercase kebab-case');
}
if (typeof manifest.name !== 'string' || !manifest.name.trim()) errors.push('name is required');
if (manifest.sprite?.cellWidth !== 192) errors.push('sprite.cellWidth must be 192');
if (manifest.sprite?.cellHeight !== 208) errors.push('sprite.cellHeight must be 208');
if (manifest.sprite?.columns !== 8) errors.push('sprite.columns must be 8');
if (typeof manifest.sprite?.image !== 'string' || !manifest.sprite.image.trim()) {
  errors.push('sprite.image is required');
}
for (const axis of ['x', 'y']) {
  const value = manifest.sprite?.anchor?.[axis];
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    errors.push(`sprite.anchor.${axis} must be between 0 and 1`);
  }
}

const animations = manifest.animations || {};
for (const required of ['idle', 'move-right']) {
  if (!animations[required]) errors.push(`animations.${required} is required`);
}
for (const [name, animation] of Object.entries(animations)) {
  if (!allowedRows.has(name)) {
    errors.push(`unknown first-class animation: ${name}`);
    continue;
  }
  if (!animation || typeof animation !== 'object') {
    errors.push(`animations.${name} must be an object`);
    continue;
  }
  if (animation.source !== undefined) {
    if (!allowedRows.has(animation.source) || !animations[animation.source]) {
      errors.push(`animations.${name}.source must reference another declared animation`);
    }
    for (const forbidden of ['row', 'frames', 'fps', 'playback']) {
      if (animation[forbidden] !== undefined) {
        errors.push(`derived animation ${name} must not declare ${forbidden}`);
      }
    }
    continue;
  }
  if (animation.row !== allowedRows.get(name)) {
    errors.push(`animations.${name}.row must be ${allowedRows.get(name)}`);
  }
  if (!Array.isArray(animation.frames) || animation.frames.length < 1 || animation.frames.length > 8 ||
      animation.frames.some((frame) => !Number.isInteger(frame) || frame < 0 || frame > 7)) {
    errors.push(`animations.${name}.frames must contain 1-8 column indexes from 0 through 7`);
  }
  if (!Number.isFinite(animation.fps) || animation.fps <= 0 || animation.fps > 30) {
    errors.push(`animations.${name}.fps must be greater than 0 and at most 30`);
  }
  if (!playbackValues.has(animation.playback)) {
    errors.push(`animations.${name}.playback must be loop, once, or once-hold`);
  }
}

const spritePath = path.resolve(path.dirname(manifestPath), manifest.sprite?.image || '');
if (!IMAGE_EXTENSIONS.has(path.extname(spritePath).toLowerCase())) {
  errors.push('sprite image must be PNG, JPEG, or WebP');
} else if (!fs.existsSync(spritePath)) {
  errors.push(`sprite image does not exist: ${spritePath}`);
} else if (fs.statSync(spritePath).size > MAX_ATLAS_BYTES) {
  errors.push('sprite atlas must not exceed 2 MiB');
}

if (errors.length) {
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}
console.log(`OK ${manifest.id}: ${Object.keys(animations).length} animations`);
