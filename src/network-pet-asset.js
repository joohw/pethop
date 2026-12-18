'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const { isDirectoryPetFormat } = require('./pet-state-profile');
const { normalizeDirectoryPetProfile } = require('./pet-profile-loader');

function materializeNetworkAsset(asset) {
  if (!asset?.dataUrl || asset.mimeType !== 'application/zip') return asset;
  const match = /^data:application\/zip;base64,([A-Za-z0-9+/=]+)$/.exec(asset.dataUrl);
  if (!match) throw new Error('宠物 bundle Data URL 无效');
  const bundleData = Buffer.from(match[1], 'base64');
  if (bundleData.length < 1 || bundleData.length > 10 * 1024 * 1024) {
    throw new Error('宠物 bundle 不能超过 10 MiB');
  }
  const actualHash = crypto.createHash('sha256').update(bundleData).digest('hex');
  if (actualHash !== asset.hash) throw new Error('宠物 bundle 哈希不匹配');
  const entries = new AdmZip(bundleData).getEntries().filter((entry) => !entry.isDirectory);
  if (entries.length < 2 || entries.length > 256) throw new Error('宠物 bundle 文件数量无效');
  const files = new Map();
  let uncompressedBytes = 0;
  for (const entry of entries) {
    const name = String(entry.entryName || '');
    if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') ||
        /^[a-z]:/i.test(name)) throw new Error('宠物 bundle 包含无效路径');
    const normalized = path.posix.normalize(name.replace(/^\.\//, ''));
    if (normalized === '..' || normalized.startsWith('../') || files.has(normalized)) {
      throw new Error('宠物 bundle 包含越界或重复路径');
    }
    const declaredSize = Number(entry.header?.size);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
      throw new Error('宠物 bundle 文件大小信息无效');
    }
    uncompressedBytes += declaredSize;
    if (uncompressedBytes > 10 * 1024 * 1024) {
      throw new Error('宠物 bundle 解压后不能超过 10 MiB');
    }
    files.set(normalized, entry.getData());
  }
  const manifests = [...files.keys()].filter((name) => name.toLowerCase().endsWith('.pet.json'));
  if (manifests.length !== 1) throw new Error('宠物 bundle 必须且只能包含一个 manifest');
  const manifestName = manifests[0];
  if (files.get(manifestName).length > 128 * 1024) {
    throw new Error('宠物 manifest 不能超过 128 KiB');
  }
  const manifest = JSON.parse(files.get(manifestName).toString('utf8'));
  if (!isDirectoryPetFormat(manifest.formatVersion) ||
      (asset.profile && (
        manifest.id !== asset.profile.id ||
        Number(asset.profile.formatVersion) !== Number(manifest.formatVersion)
      ))) {
    throw new Error('宠物 bundle 与网络 profile 不一致');
  }
  const manifestDirectory = path.posix.dirname(manifestName);
  const runtime = normalizeDirectoryPetProfile(
    manifest,
    manifestName,
    (resourcePath) => {
      const entryName = path.posix.normalize(path.posix.join(manifestDirectory, resourcePath));
      const data = files.get(entryName);
      if (!data) throw new Error(`宠物 bundle 缺少资源：${resourcePath}`);
      return data;
    },
    bundleData
  );
  return {
    ...asset,
    profile: {
      formatVersion: runtime.formatVersion,
      id: runtime.id,
      name: runtime.name,
      sprite: runtime.pet.sprite,
      animations: runtime.pet.animations,
      states: runtime.pet.states,
      defaultAnimation: runtime.pet.defaultAnimation
    },
    materialized: true
  };
}

module.exports = { materializeNetworkAsset };
