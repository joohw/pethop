const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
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
  publicAssetUrl,
  validCdnAsset
} = require('../src/pet-asset-reference');
const { loginPetnet, uploadPetnetAsset } = require('../src/petnet-client');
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

test('authenticated control API validates and stores an uploaded asset', async () => {
  const stored = [];
  const image = testImage();
  const control = createPetnetControlServer({
    host: '127.0.0.1',
    port: 0,
    secret: 'petnet-control-test-secret-at-least-32-bytes',
    roomServerUrls: ['http://127.0.0.1:1'],
    assetStore: {
      async put(value) {
        stored.push(value);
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
  } finally {
    await control.close();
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
