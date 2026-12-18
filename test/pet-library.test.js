const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  loadInstalledPets,
  registerInstalledPet,
  removeInstalledPet
} = require('../src/pet-library');

function tempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pethop-pet-library-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function createManifest(installRoot, directoryName, id, name) {
  const directory = path.join(installRoot, directoryName);
  fs.mkdirSync(directory, { recursive: true });
  const manifestPath = path.join(directory, `${id}.pet.json`);
  fs.writeFileSync(manifestPath, JSON.stringify({ id, name }));
  return manifestPath;
}

function validateManifest(manifestPath) {
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}

test('installed pet library lists registered pets and replaces an existing id', (t) => {
  const root = tempDirectory(t);
  const installRoot = path.join(root, 'pets');
  const libraryPath = path.join(root, 'pet-library.json');
  const first = createManifest(installRoot, 'test-pet-v1', 'test-pet', 'Version 1');
  const other = createManifest(installRoot, 'other-pet', 'other-pet', 'Other');
  const updated = createManifest(installRoot, 'test-pet-v2', 'test-pet', 'Version 2');

  registerInstalledPet(libraryPath, installRoot, {
    id: 'test-pet',
    manifestPath: first
  });
  registerInstalledPet(libraryPath, installRoot, {
    id: 'other-pet',
    manifestPath: other
  });
  registerInstalledPet(libraryPath, installRoot, {
    id: 'test-pet',
    manifestPath: updated
  });

  const pets = loadInstalledPets(libraryPath, installRoot, validateManifest);
  assert.deepEqual(
    pets.map((pet) => [pet.id, pet.profile.name]),
    [['other-pet', 'Other'], ['test-pet', 'Version 2']]
  );
  assert.equal(fs.existsSync(path.dirname(first)), false);
  assert.equal(fs.existsSync(path.dirname(updated)), true);
  assert.equal(fs.existsSync(path.dirname(other)), true);
});

test('installed pet library rejects entries outside local pet storage', (t) => {
  const root = tempDirectory(t);
  const installRoot = path.join(root, 'pets');
  const external = createManifest(root, 'external', 'external-pet', 'External');

  assert.throws(
    () => registerInstalledPet(path.join(root, 'pet-library.json'), installRoot, {
      id: 'external-pet',
      manifestPath: external
    }),
    /登记信息无效/
  );
});

test('installed pet library removes only the selected managed package', (t) => {
  const root = tempDirectory(t);
  const installRoot = path.join(root, 'pets');
  const libraryPath = path.join(root, 'pet-library.json');
  const first = createManifest(installRoot, 'first-pet', 'first-pet', 'First');
  const second = createManifest(installRoot, 'second-pet', 'second-pet', 'Second');
  registerInstalledPet(libraryPath, installRoot, {
    id: 'first-pet',
    manifestPath: first
  });
  registerInstalledPet(libraryPath, installRoot, {
    id: 'second-pet',
    manifestPath: second
  });

  assert.equal(removeInstalledPet(libraryPath, installRoot, 'first-pet'), true);
  assert.equal(fs.existsSync(path.dirname(first)), false);
  assert.equal(fs.existsSync(path.dirname(second)), true);
  assert.deepEqual(
    loadInstalledPets(libraryPath, installRoot, validateManifest).map((pet) => pet.id),
    ['second-pet']
  );
  assert.equal(removeInstalledPet(libraryPath, installRoot, 'missing'), false);
});
