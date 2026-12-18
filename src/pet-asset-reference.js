const ASSET_HASH_PATTERN = /^[a-f0-9]{64}$/;
const MAX_NETWORK_ATLAS_BYTES = 2 * 1024 * 1024;
const MAX_NETWORK_BUNDLE_BYTES = 10 * 1024 * 1024;
const MAX_NETWORK_ASSET_BYTES = MAX_NETWORK_BUNDLE_BYTES;
const MIME_EXTENSIONS = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/zip': 'zip'
});

function maxAssetBytes(mimeType) {
  return mimeType === 'application/zip'
    ? MAX_NETWORK_BUNDLE_BYTES
    : MAX_NETWORK_ATLAS_BYTES;
}

function normalizeAssetHash(value) {
  const hash = String(value || '').trim().toLowerCase();
  if (!ASSET_HASH_PATTERN.test(hash)) throw new Error('invalid-asset-hash');
  return hash;
}

function normalizeAssetMimeType(value) {
  const mimeType = String(value || '').trim().toLowerCase();
  if (!MIME_EXTENSIONS[mimeType]) throw new Error('invalid-asset-content-type');
  return mimeType;
}

function assetObjectKey(hashValue, mimeTypeValue) {
  const hash = normalizeAssetHash(hashValue);
  const mimeType = normalizeAssetMimeType(mimeTypeValue);
  return `pet-assets/sha256/${hash.slice(0, 2)}/${hash}.${MIME_EXTENSIONS[mimeType]}`;
}

function contentAddressedAsset(hashValue, mimeTypeValue = 'application/zip') {
  const hash = normalizeAssetHash(hashValue);
  const mimeType = normalizeAssetMimeType(mimeTypeValue);
  return {
    hash,
    mimeType,
    assetId: assetObjectKey(hash, mimeType)
  };
}

function validCdnAsset(asset) {
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) return false;
  try {
    const hash = normalizeAssetHash(asset.hash);
    const mimeType = normalizeAssetMimeType(asset.mimeType);
    return asset.assetId === assetObjectKey(hash, mimeType) && asset.dataUrl === undefined;
  } catch {
    return false;
  }
}

function normalizeAssetPublicBaseUrl(value) {
  const url = new URL(String(value || '').trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('asset public base URL must be an HTTPS origin or path');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function publicAssetUrl(publicBaseUrl, assetId) {
  const base = normalizeAssetPublicBaseUrl(publicBaseUrl);
  if (typeof assetId !== 'string' || !/^pet-assets\/sha256\/[a-f0-9]{2}\/[a-f0-9]{64}\.(?:png|jpg|webp|zip)$/.test(assetId)) {
    throw new Error('invalid-asset-id');
  }
  return `${base}/${assetId}`;
}

module.exports = {
  ASSET_HASH_PATTERN,
  MAX_NETWORK_ASSET_BYTES,
  MAX_NETWORK_ATLAS_BYTES,
  MAX_NETWORK_BUNDLE_BYTES,
  MIME_EXTENSIONS,
  assetObjectKey,
  contentAddressedAsset,
  normalizeAssetHash,
  normalizeAssetMimeType,
  normalizeAssetPublicBaseUrl,
  maxAssetBytes,
  publicAssetUrl,
  validCdnAsset
};
