const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createPetnetControlServer } = require('../server/main-server/control-server');
const {
  IMMUTABLE_CACHE_CONTROL,
  R2AssetStore
} = require('../server/main-server/r2-asset-store');
const { PetNetworkManager } = require('../src/network-manager');
const {
  assetObjectKey,
  contentAddressedAsset,
  publicAssetUrl,
  validCdnAsset
} = require('../src/pet-asset-reference');
const {
  loginPetnet,
  lookupPetnetAsset,
  uploadPetnetAsset
} = require('../src/petnet-client');
const { RemoteAssetCache } = require('../src/remote-asset-cache');

function testImage() {
  const data = Buffer.from('pethop-r2-test-image');
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  return {
    data,
    hash,
    mimeType: 'image/webp',
    dataUrl: `data:image/webp;base64,${data.toString('base64')}`
  };
}

test('content-addressed bundle references can be reconstructed from assetHash alone', () => {
  const hash = 'a'.repeat(64);
  assert.deepEqual(contentAddressedAsset(hash), {
    hash,
    mimeType: 'application/zip',
    assetId: `pet-assets/sha256/aa/${hash}.zip`
  });
  assert.throws(() => contentAddressedAsset('legacy-hash'), /invalid-asset-hash/);
});

test('R2 asset references are content addressed and do not contain image bytes', () => {
  const image = testImage();
  const asset = {
    hash: image.hash,
    mimeType: image.mimeType,
    assetId: assetObjectKey(image.hash, image.mimeType)
  };
  assert.equal(validCdnAsset(asset), true);
  assert.equal(asset.assetId, `pet-assets/sha256/${image.hash.slice(0, 2)}/${image.hash}.webp`);
  assert.equal(publicAssetUrl('https://assets.example.com/', asset.assetId),
    `https://assets.example.com/${asset.assetId}`);
  assert.equal(validCdnAsset({ ...asset, dataUrl: image.dataUrl }), false);
});

test('R2 store signs HEAD and PUT and marks new objects immutable', async () => {
  const requests = [];
  const image = testImage();
  const store = new R2AssetStore({
    accountId: 'account-id',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    bucket: 'pethop-assets',
    publicBaseUrl: 'https://assets.example.com',
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      return { ok: options.method === 'PUT', status: options.method === 'HEAD' ? 404 : 200 };
    }
  });
  const result = await store.put(image);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.method, 'HEAD');
  assert.equal(requests[1].options.method, 'PUT');
  assert.match(requests[1].options.headers.authorization, /^AWS4-HMAC-SHA256 /);
  assert.equal(requests[1].options.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.equal(result.publicBaseUrl, 'https://assets.example.com');
  assert.equal(result.assetId, assetObjectKey(image.hash, image.mimeType));
});

test('R2 store finds an existing content-addressed object without downloading it', async () => {
  const image = testImage();
  const requests = [];
  const store = new R2AssetStore({
    accountId: 'account-id',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    bucket: 'pethop-assets',
    publicBaseUrl: 'https://assets.example.com',
    fetchImpl: async (_url, options) => {
      requests.push(options.method);
      return { ok: true, status: 200 };
    }
  });
  assert.deepEqual(await store.find(image), {
    assetId: assetObjectKey(image.hash, image.mimeType),
    publicBaseUrl: 'https://assets.example.com'
  });
  assert.deepEqual(requests, ['HEAD']);
});

test('authenticated control API validates and stores an uploaded asset', async () => {
  const stored = [];
  const available = new Set();
  const image = testImage();
  const control = createPetnetControlServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'petnet-control-test-secret-at-least-32-bytes',
    roomServerUrls: ['http://127.0.0.1:1'],
    assetStore: {
      publicBaseUrl: 'https://assets.example.com',
      async find(value) {
        return available.has(`${value.hash}:${value.mimeType}`)
          ? {
              assetId: assetObjectKey(value.hash, value.mimeType),
              publicBaseUrl: 'https://assets.example.com'
            }
          : null;
      },
      async put(value) {
        stored.push(value);
        available.add(`${value.hash}:${value.mimeType}`);
        return {
          assetId: assetObjectKey(value.hash, value.mimeType),
          publicBaseUrl: 'https://assets.example.com'
        };
      }
    }
  });
  try {
    const address = await control.listen();
    const serverUrl = `http://127.0.0.1:${address.port}`;
    const session = await loginPetnet({
      serverUrl,
      userId: 'asset-owner',
      displayName: 'Asset Owner'
    });
    assert.equal(session.assetPublicBaseUrl, 'https://assets.example.com');
    assert.equal(await lookupPetnetAsset({
      serverUrl,
      accessToken: session.accessToken,
      asset: image
    }), null);
    const uploaded = await uploadPetnetAsset({
      serverUrl,
      accessToken: session.accessToken,
      asset: image
    });
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0], {
      hash: image.hash,
      mimeType: image.mimeType,
      data: image.data
    });
    assert.equal(uploaded.asset.dataUrl, undefined);
    assert.equal(uploaded.asset.assetId, assetObjectKey(image.hash, image.mimeType));
    assert.deepEqual(await lookupPetnetAsset({
      serverUrl,
      accessToken: session.accessToken,
      asset: image
    }), uploaded);
  } finally {
    await control.close();
  }
});

test('asset upload surfaces Cloudflare quota errors and retry timing', async () => {
  const image = testImage();
  await assert.rejects(
    uploadPetnetAsset({
      serverUrl: 'https://api.pet-hop.online',
      accessToken: 'session-token',
      asset: image,
      fetchImpl: async () => Response.json(
        { error: 'daily-upload-quota-exceeded' },
        { status: 429, headers: { 'retry-after': '120' } }
      )
    }),
    (error) => {
      assert.equal(error.message, '今日宠物素材上传额度已用完');
      assert.equal(error.statusCode, 429);
      assert.equal(error.code, 'daily-upload-quota-exceeded');
      assert.equal(error.retryAfterSeconds, 120);
      return true;
    }
  );
});

test('asset lookup treats an older control plane 404 as a cache miss', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not-found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.equal(await lookupPetnetAsset({
      serverUrl: `http://127.0.0.1:${address.port}`,
      accessToken: 'legacy-session',
      asset: testImage()
    }), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('remote asset cache verifies SHA-256 and reuses the disk copy', async () => {
  const image = testImage();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pethop-assets-'));
  let downloads = 0;
  const asset = {
    hash: image.hash,
    mimeType: image.mimeType,
    assetId: assetObjectKey(image.hash, image.mimeType)
  };
  try {
    const cache = new RemoteAssetCache({
      directory,
      fetchImpl: async () => {
        downloads += 1;
        return new Response(image.data, {
          status: 200,
          headers: {
            'content-type': image.mimeType,
            'content-length': String(image.data.length)
          }
        });
      }
    });
    cache.setPublicBaseUrl('https://assets.example.com');
    const first = await cache.resolve(asset);
    const second = await cache.resolve(asset);
    assert.equal(first.dataUrl, image.dataUrl);
    assert.equal(second.dataUrl, image.dataUrl);
    assert.equal(downloads, 1);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('remote asset cache reports download byte progress', async () => {
  const image = testImage();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pethop-assets-progress-'));
  const progressEvents = [];
  const asset = {
    hash: image.hash,
    mimeType: image.mimeType,
    assetId: assetObjectKey(image.hash, image.mimeType)
  };
  try {
    const cache = new RemoteAssetCache({
      directory,
      fetchImpl: async () => new Response(image.data, {
        status: 200,
        headers: {
          'content-type': image.mimeType,
          'content-length': String(image.data.length)
        }
      })
    });
    cache.setPublicBaseUrl('https://assets.example.com');
    await cache.resolve(asset, {
      onProgress: (progress) => progressEvents.push(progress)
    });
    assert.deepEqual(progressEvents[0], {
      receivedBytes: 0,
      totalBytes: image.data.length,
      percent: 0
    });
    assert.deepEqual(progressEvents.at(-1), {
      receivedBytes: image.data.length,
      totalBytes: image.data.length,
      percent: 100
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('remote asset cache downloads different room assets in parallel', async () => {
  const values = ['room-asset-a', 'room-asset-b'].map((value) => {
    const data = Buffer.from(value);
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    return {
      data,
      asset: {
        hash,
        mimeType: 'image/webp',
        assetId: assetObjectKey(hash, 'image/webp')
      }
    };
  });
  const byAssetId = new Map(values.map((value) => [value.asset.assetId, value]));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pethop-assets-parallel-'));
  let active = 0;
  let maximumActive = 0;
  try {
    const cache = new RemoteAssetCache({
      directory,
      fetchImpl: async (url) => {
        const entry = [...byAssetId.entries()].find(([assetId]) => String(url).endsWith(assetId))?.[1];
        assert.ok(entry);
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return new Response(entry.data, {
          status: 200,
          headers: { 'content-type': entry.asset.mimeType }
        });
      }
    });
    cache.setPublicBaseUrl('https://assets.example.com');
    await Promise.all(values.map(({ asset }) => cache.resolve(asset)));
    assert.equal(maximumActive, 2);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('remote asset cache retries a new room member asset with bounded backoff', async () => {
  const image = testImage();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pethop-assets-retry-'));
  let downloads = 0;
  const delays = [];
  const asset = {
    hash: image.hash,
    mimeType: image.mimeType,
    assetId: assetObjectKey(image.hash, image.mimeType)
  };
  try {
    const cache = new RemoteAssetCache({
      directory,
      fetchImpl: async () => {
        downloads += 1;
        if (downloads < 3) return new Response('', { status: 503 });
        return new Response(image.data, {
          status: 200,
          headers: { 'content-type': image.mimeType }
        });
      }
    });
    cache.setPublicBaseUrl('https://assets.example.com');
    const resolved = await cache.resolveWithRetry(asset, {
      retryDelayMs: 10,
      delayImpl: async (delay) => delays.push(delay)
    });
    assert.equal(resolved.dataUrl, image.dataUrl);
    assert.equal(downloads, 3);
    assert.deepEqual(delays, [10, 20]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('petnet sockets receive only an R2 reference while LAN keeps inline assets', () => {
  const image = testImage();
  const inline = { hash: image.hash, mimeType: image.mimeType, dataUrl: image.dataUrl };
  const cdn = {
    hash: image.hash,
    mimeType: image.mimeType,
    assetId: assetObjectKey(image.hash, image.mimeType)
  };
  const network = new PetNetworkManager({
    identity: { userId: 'owner-a', petId: 'pet-a', displayName: 'Alpha' },
    asset: inline
  });
  assert.equal(network.setPetnetAsset(cdn), true);
  const message = { type: 'pet.snapshot', pet: { petId: 'pet-a', asset: inline } };
  assert.equal(network.messageForSocket({ meta: { networkMode: 'lan' } }, message).pet.asset.dataUrl,
    image.dataUrl);
  assert.deepEqual(
    network.messageForSocket({ meta: { networkMode: 'petnet' } }, message).pet.asset,
    cdn
  );
});
