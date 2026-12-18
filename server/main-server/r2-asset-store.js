const crypto = require('node:crypto');
const {
  assetObjectKey,
  normalizeAssetPublicBaseUrl
} = require('../../src/pet-asset-reference');

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value) {
  return crypto.createHmac('sha256', key).update(value).digest();
}

function signingKey(secretAccessKey, shortDate, region = 'auto', service = 's3') {
  const dateKey = hmac(`AWS4${secretAccessKey}`, shortDate);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, service);
  return hmac(serviceKey, 'aws4_request');
}

function amzTimestamp(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function signedHeaders({ method, url, body, accessKeyId, secretAccessKey, now = new Date() }) {
  const timestamp = amzTimestamp(now);
  const shortDate = timestamp.slice(0, 8);
  const payloadHash = sha256(body || Buffer.alloc(0));
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${timestamp}\n`;
  const signedHeaderNames = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaders,
    signedHeaderNames,
    payloadHash
  ].join('\n');
  const scope = `${shortDate}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    timestamp,
    scope,
    sha256(canonicalRequest)
  ].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(secretAccessKey, shortDate))
    .update(stringToSign)
    .digest('hex');
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaderNames}, Signature=${signature}`,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': timestamp
  };
}

class R2AssetStore {
  constructor({
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBaseUrl,
    fetchImpl = fetch
  }) {
    for (const [name, value] of Object.entries({ accountId, accessKeyId, secretAccessKey, bucket })) {
      if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`);
    }
    if (!/^[A-Za-z0-9_-]+$/.test(accountId) || !/^[A-Za-z0-9._-]+$/.test(bucket)) {
      throw new Error('invalid R2 account or bucket name');
    }
    this.endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.bucket = bucket;
    this.publicBaseUrl = normalizeAssetPublicBaseUrl(publicBaseUrl);
    this.fetchImpl = fetchImpl;
    this.inflight = new Map();
  }

  objectUrl(key) {
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    return new URL(`/${encodeURIComponent(this.bucket)}/${encodedKey}`, this.endpoint);
  }

  async request(method, key, { body, contentType } = {}) {
    const url = this.objectUrl(key);
    const headers = {
      ...signedHeaders({
        method,
        url,
        body,
        accessKeyId: this.accessKeyId,
        secretAccessKey: this.secretAccessKey
      }),
      ...(contentType ? { 'content-type': contentType } : {}),
      ...(method === 'PUT' ? { 'cache-control': IMMUTABLE_CACHE_CONTROL } : {})
    };
    return this.fetchImpl(url, {
      method,
      redirect: 'error',
      headers,
      ...(body === undefined ? {} : { body })
    });
  }

  async put({ hash, mimeType, data }) {
    const key = assetObjectKey(hash, mimeType);
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const operation = this.putOnce(key, { mimeType, data }).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, operation);
    return operation;
  }

  async find({ hash, mimeType }) {
    const key = assetObjectKey(hash, mimeType);
    const head = await this.request('HEAD', key);
    if (head.status === 404) return null;
    if (!head.ok) throw new Error(`r2-head-failed:${head.status}`);
    return { assetId: key, publicBaseUrl: this.publicBaseUrl };
  }

  async putOnce(key, { mimeType, data }) {
    const head = await this.request('HEAD', key);
    if (head.status !== 404 && !head.ok) throw new Error(`r2-head-failed:${head.status}`);
    if (head.status === 404) {
      const put = await this.request('PUT', key, { body: data, contentType: mimeType });
      if (!put.ok) throw new Error(`r2-put-failed:${put.status}`);
    }
    return { assetId: key, publicBaseUrl: this.publicBaseUrl };
  }
}

function createR2AssetStoreFromEnvironment(environment = process.env, options = {}) {
  const values = {
    accountId: environment.PETHOP_R2_ACCOUNT_ID || environment.R2_ACCOUNT_ID,
    accessKeyId: environment.PETHOP_R2_ACCESS_KEY_ID || environment.R2_ACCESS_KEY_ID,
    secretAccessKey: environment.PETHOP_R2_SECRET_ACCESS_KEY || environment.R2_SECRET_ACCESS_KEY,
    bucket: environment.PETHOP_R2_BUCKET || environment.R2_BUCKET,
    publicBaseUrl: environment.PETHOP_R2_PUBLIC_BASE_URL || environment.R2_PUBLIC_BASE_URL
  };
  if (Object.values(values).every((value) => !value)) return null;
  return new R2AssetStore({ ...values, ...options });
}

module.exports = {
  IMMUTABLE_CACHE_CONTROL,
  R2AssetStore,
  createR2AssetStoreFromEnvironment,
  signedHeaders
};
