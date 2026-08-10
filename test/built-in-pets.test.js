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
  const assets = Object.fromEntries(discoverBuiltInPets(root).map((pet) => [
    pet.id,
    builtInPetNetworkAsset(pet.manifestPath).hash
  ]));
  assert.deepEqual(assets, {
    'orange-owl': 'f3cf91b876ee432f35be6f06e6952de3d6efc516c6edea247e962a6f175836e3',
    'delivery-penguin': 'acc8cdfe26ffe69c34e984bd41db991b915282028b9e4beb3b5b86e0b9af02f5',
    doraemon: 'bf21b465adfb9ceb705a49141cdaf7d035d8a4f2faf84b927aaeee0ecc8f5dc8'
  });
});
