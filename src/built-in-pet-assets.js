const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const {
  PET_PACKAGE_FORMAT_VERSION,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest
} = require('./pet-state-profile');

const FRAME_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function normalizeResourcePath(value) {
  const reference = String(value || '').trim();
  if (!reference || reference.includes('\0') || reference.includes('\\') ||
      reference.startsWith('/') || /^[a-z]:/i.test(reference)) {
    throw new Error(`invalid built-in pet resource path: ${reference}`);
  }
  const normalized = path.posix.normalize(reference.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' ||
      normalized.startsWith('../') || !FRAME_EXTENSIONS.has(path.posix.extname(normalized).toLowerCase())) {
    throw new Error(`invalid built-in pet resource path: ${reference}`);
  }
  return normalized;
}

function deterministicBundle(manifest, resources) {
  const zip = new AdmZip();
  zip.addFile(
    `${manifest.id}.pet.json`,
    Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  );
  for (const [resourcePath, data] of [...resources.entries()].sort(([left], [right]) =>
    left.localeCompare(right, 'en')
  )) {
    zip.addFile(resourcePath, data);
  }
  for (const entry of zip.getEntries()) {
    entry.header.timeval = 0x00210000;
    entry.header.method = 0;
    entry.header.made = 20;
    entry.header.inAttr = 0;
    entry.header.attr = 0;
  }
  return zip.toBuffer();
}

function builtInPetNetworkAsset(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!isDirectoryPetFormat(manifest.formatVersion)) {
    throw new Error('built-in pet must use formatVersion 4 or 5');
  }
  const id = String(manifest.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('invalid built-in pet id');
  const formatVersion = Number(manifest.formatVersion);
  const normalized = normalizeDirectoryPetManifest(manifest);
  const baseDirectory = path.dirname(manifestPath);
  const resources = new Map();
  for (const animation of Object.values(normalized.animations)) {
    for (const reference of animation.framePaths) {
      const resourcePath = normalizeResourcePath(reference);
      if (resources.has(resourcePath)) continue;
      const resolved = path.resolve(baseDirectory, ...resourcePath.split('/'));
      const relative = path.relative(baseDirectory, resolved);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relative)) throw new Error(`built-in pet resource escapes package: ${reference}`);
      resources.set(resourcePath, fs.readFileSync(resolved));
    }
  }
  const data = deterministicBundle(manifest, resources);
  const mimeType = 'application/zip';
  return {
    hash: crypto.createHash('sha256').update(data).digest('hex'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${data.toString('base64')}`,
    profile: {
      formatVersion,
      id,
      name: String(manifest.name || id).slice(0, 60),
      ...(formatVersion === PET_PACKAGE_FORMAT_VERSION
        ? {
            grid: normalized.grid,
            collisionShapes: manifest.collisionShapes,
            actions: manifest.actions
          }
        : { states: manifest.states }),
      defaultAnimation: 'idle'
    }
  };
}

module.exports = { builtInPetNetworkAsset, deterministicBundle, normalizeResourcePath };
