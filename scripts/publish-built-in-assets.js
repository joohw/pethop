const path = require('node:path');
const { discoverBuiltInPets } = require('../src/built-in-pets');
const { builtInPetNetworkAsset } = require('../src/built-in-pet-assets');
const {
  loginPetnet,
  lookupPetnetAsset,
  normalizePetnetServerUrl,
  uploadPetnetAsset
} = require('../src/petnet-client');

async function publishBuiltInAssets({ serverUrl: value } = {}) {
  const serverUrl = normalizePetnetServerUrl(
    value || process.env.PETHOP_PETNET_CONTROL_SERVER_URL || 'https://api.pet-hop.online'
  );
  const pets = discoverBuiltInPets(path.join(__dirname, '..', 'assets', 'pets'));
  const session = await loginPetnet({
    serverUrl,
    userId: 'pethop-built-in-asset-deployment',
    displayName: 'pethop deployment'
  });
  return Promise.all(pets.map(async (pet) => {
    const asset = builtInPetNetworkAsset(pet.manifestPath);
    const stored = await lookupPetnetAsset({
      serverUrl,
      accessToken: session.accessToken,
      asset
    });
    const prepared = stored || await uploadPetnetAsset({
      serverUrl,
      accessToken: session.accessToken,
      asset
    });
    return {
      id: pet.id,
      hash: asset.hash,
      assetId: prepared.asset.assetId,
      uploaded: !stored
    };
  }));
}

if (require.main === module) {
  publishBuiltInAssets().then((results) => {
    for (const result of results) {
      console.log(`${result.uploaded ? 'uploaded' : 'reused'} ${result.id} ${result.hash}`);
    }
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { publishBuiltInAssets };
