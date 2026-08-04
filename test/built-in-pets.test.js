const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { discoverBuiltInPets } = require('../src/built-in-pets');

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
