const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  MIME_EXTENSIONS,
  maxAssetBytes,
  normalizeAssetPublicBaseUrl,
  publicAssetUrl,
  validCdnAsset
} = require('./pet-asset-reference');

class RemoteAssetCache {
  constructor({ directory, fetchImpl = fetch }) {
    this.directory = directory;
    this.fetchImpl = fetchImpl;
    this.publicBaseUrl = null;
    this.memory = new Map();
    this.inflight = new Map();
  }

  setPublicBaseUrl(value) {
    this.publicBaseUrl = normalizeAssetPublicBaseUrl(value);
  }

  async resolve(asset, { onProgress = () => {} } = {}) {
    if (!validCdnAsset(asset) || !this.publicBaseUrl) throw new Error('invalid-cdn-asset');
    const cached = this.memory.get(asset.hash);
    if (cached) return { ...asset, dataUrl: cached };
    const existing = this.inflight.get(asset.hash);
    if (existing) {
      existing.listeners.add(onProgress);
      try {
        return { ...asset, dataUrl: await existing.operation };
      } finally {
        existing.listeners.delete(onProgress);
      }
    }
    const listeners = new Set([onProgress]);
    const reportProgress = (progress) => {
      for (const listener of listeners) {
        try {
          listener(progress);
        } catch {
          // UI progress must never interrupt download, verification, or caching.
        }
      }
    };
    const operation = this.load(asset, reportProgress)
      .finally(() => this.inflight.delete(asset.hash));
    this.inflight.set(asset.hash, { operation, listeners });
    try {
      return { ...asset, dataUrl: await operation };
    } finally {
      listeners.delete(onProgress);
    }
  }

  async resolveWithRetry(asset, {
    attempts = 3,
    retryDelayMs = 500,
    shouldRetry = () => true,
    onProgress = () => {},
    delayImpl = (delay) => new Promise((resolve) => setTimeout(resolve, delay))
  } = {}) {
    if (!Number.isInteger(attempts) || attempts < 1) throw new Error('invalid-retry-attempts');
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.resolve(asset, { onProgress });
      } catch (error) {
        if (attempt >= attempts || !shouldRetry({ attempt, error })) throw error;
        await delayImpl(retryDelayMs * (2 ** (attempt - 1)));
      }
    }
    throw new Error('asset-download-failed');
  }

  cachePath(asset) {
    return path.join(this.directory, `${asset.hash}.${MIME_EXTENSIONS[asset.mimeType]}`);
  }

  async load(asset, onProgress = () => {}) {
    const filePath = this.cachePath(asset);
    let data;
    let replaceInvalidCache = false;
    try {
      data = await fs.readFile(filePath);
      if (!this.validData(asset, data)) {
        replaceInvalidCache = true;
        throw new Error('invalid-cached-asset');
      }
    } catch {
      data = await this.download(asset, onProgress);
      await fs.mkdir(this.directory, { recursive: true });
      if (replaceInvalidCache) {
        await fs.writeFile(filePath, data);
      } else {
        await fs.writeFile(filePath, data, { flag: 'wx' }).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
    }
    const dataUrl = `data:${asset.mimeType};base64,${data.toString('base64')}`;
    this.memory.set(asset.hash, dataUrl);
    return dataUrl;
  }

  validData(asset, data) {
    return data.length > 0 && data.length <= maxAssetBytes(asset.mimeType) &&
      crypto.createHash('sha256').update(data).digest('hex') === asset.hash;
  }

  async download(asset, onProgress = () => {}) {
    const response = await this.fetchImpl(publicAssetUrl(this.publicBaseUrl, asset.assetId), {
      method: 'GET',
      redirect: 'error'
    });
    if (!response.ok) throw new Error(`asset-download-failed:${response.status}`);
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType && contentType !== asset.mimeType) throw new Error('asset-content-type-mismatch');
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > maxAssetBytes(asset.mimeType)) throw new Error('asset-download-too-large');
    onProgress({ receivedBytes: 0, totalBytes: declaredLength || null, percent: 0 });
    const chunks = [];
    let length = 0;
    const reader = response.body?.getReader();
    if (!reader) throw new Error('asset-download-empty');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxAssetBytes(asset.mimeType)) {
        await reader.cancel();
        throw new Error('asset-download-too-large');
      }
      chunks.push(Buffer.from(value));
      onProgress({
        receivedBytes: length,
        totalBytes: declaredLength || null,
        percent: declaredLength > 0 ? Math.min(100, (length / declaredLength) * 100) : null
      });
    }
    const data = Buffer.concat(chunks, length);
    if (!this.validData(asset, data)) throw new Error('asset-hash-mismatch');
    onProgress({ receivedBytes: length, totalBytes: declaredLength || length, percent: 100 });
    return data;
  }
}

module.exports = { RemoteAssetCache };
