const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { discoverBuiltInPets } = require('../src/built-in-pets');
const { builtInPetNetworkAsset } = require('../src/built-in-pet-assets');

function writeManifest(root, directory, filename, manifest) {
  const petDirectory = path.join(root, directory);
  fs.mkdirSync(petDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(petDirectory, filename),
    JSON.stringify(manifest),
    'utf8'
  );
  return petDirectory;
}

test('built-in pets appear and disappear with their directories', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pethop-built-in-pets-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  writeManifest(root, 'default', 'default.pet.json', {
    formatVersion: 3,
    id: 'orange-owl',
    name: '橘团'
  });
  const visitorDirectory = writeManifest(root, 'visitor', 'visitor.pet.json', {
    formatVersion: 3,
    id: 'visitor',
    name: '访客'
  });

  assert.deepEqual(
    discoverBuiltInPets(root).map((pet) => pet.id),
    ['orange-owl', 'visitor']
  );
  fs.rmSync(visitorDirectory, { recursive: true, force: true });
  assert.deepEqual(
    discoverBuiltInPets(root).map((pet) => pet.id),
    ['orange-owl']
  );
});

test('invalid non-default pet manifests are skipped with a warning', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pethop-built-in-pets-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  writeManifest(root, 'default', 'default.pet.json', {
    formatVersion: 3,
    id: 'orange-owl',
    name: '橘团'
  });
  writeManifest(root, 'broken', 'broken.pet.json', {
    formatVersion: 2,
    id: 'broken',
    name: '损坏宠物'
  });
  const warnings = [];

  const pets = discoverBuiltInPets(root, { onWarning: (message) => warnings.push(message) });

  assert.deepEqual(pets.map((pet) => pet.id), ['orange-owl']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /formatVersion/);
});

test('deployment assets use the same stable hashes as the desktop client', () => {
  const root = path.join(__dirname, '..', 'assets', 'pets');
  const pets = discoverBuiltInPets(root);
  const networkAssets = Object.fromEntries(pets.map((pet) => [
    pet.id,
    builtInPetNetworkAsset(pet.manifestPath)
  ]));
  for (const pet of pets) {
    const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
    if (manifest.formatVersion === 5) {
      assert.deepEqual(
        networkAssets[pet.id].profile.collisionShapes,
        manifest.collisionShapes
      );
    }
  }
  const assets = Object.fromEntries(Object.entries(networkAssets).map(([id, asset]) => [
    id,
    asset.hash
  ]));
  assert.deepEqual(assets, {
    'orange-owl': '01d663fe0e54002284167b9071538ba73d46e61a73e030c9fce48167ec88eded',
    'delivery-penguin': 'acc8cdfe26ffe69c34e984bd41db991b915282028b9e4beb3b5b86e0b9af02f5',
    doraemon: 'b69735245698db3118fa7a6af08f7d8d37c269e6ff8f8d6e18b31a0581c40c51',
    'sparkle-mouse': 'ccdaceaba4d0e11259863cc7a3c09bfa86c579c1b3e02ff3af3bdba42c466b48'
  });
});
