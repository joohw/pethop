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
    'orange-owl': '32f1b5904c4ae422ded4ab4db7710ff7231a389af37b1dda4f029f467cc913ac',
    'aurora-owl': '1e344245d15dd682b557738649f0c7cac53e999c625ba4cf0e4c73325c2f0b71',
    'delivery-penguin': '28df9af9af8bb30461db86216f40b486350f70b6b2e32652386cd1e8fa8d0814',
    'firework-rabbit': '3650c454acba496da3fe5a410eb9e88b22e5344bb3f32908db6ded91d6869e69'
  });
});
