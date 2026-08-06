const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { discoverBuiltInPets } = require('../src/built-in-pets');

const builtInPetsRoot = path.join(__dirname, '..', 'assets', 'pets');
const builtInPets = discoverBuiltInPets(builtInPetsRoot);
const assetRoot = path.join(builtInPetsRoot, 'default');
const manifestPath = path.join(assetRoot, 'default.pet.json');
const exampleManifestPath = path.join(
  __dirname,
  '..',
  'examples',
  'orange-owl',
  'orange-owl.pet.json'
);
const expectedStates = [
  'idle',
  'move-right',
  'move-left',
  'move-up',
  'move-down',
  'hit',
  'dizzy',
  'sleep',
  'interact'
];

function readWebpSize(filePath) {
  const webp = fs.readFileSync(filePath);
  assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP');
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const type = webp.subarray(offset, offset + 4).toString('ascii');
    const length = webp.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 'VP8L') {
      assert.equal(webp[data], 0x2f);
      const bits = webp.readUInt32LE(data + 1);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1
      };
    }
    if (type === 'VP8X') {
      return {
        width: webp.readUIntLE(data + 4, 3) + 1,
        height: webp.readUIntLE(data + 7, 3) + 1
      };
    }
    offset = data + length + (length % 2);
  }
  throw new Error(`${filePath} has no supported WebP image chunk`);
}

function assertDirectoryPet(manifest, root) {
  assert.equal(manifest.formatVersion, 4);
  assert.equal('sprite' in manifest, false);
  assert.equal('animations' in manifest, false);
  assert.deepEqual(Object.keys(manifest.states), expectedStates);
  for (const [stateName, state] of Object.entries(manifest.states)) {
    assert.ok(state.animation.frames.length > 0, `${stateName} must contain frames`);
    assert.ok(state.animation.fps > 0);
    assert.ok(['loop', 'once', 'once-hold'].includes(state.animation.playback));
    for (const frame of state.animation.frames) {
      assert.equal(typeof frame.image, 'string');
      assert.ok(['ellipse', 'polygon'].includes(frame.collider?.type));
      const framePath = path.resolve(root, frame.image);
      assert.equal(path.relative(root, framePath).startsWith('..'), false);
      assert.deepEqual(readWebpSize(framePath), { width: 192, height: 208 });
      assert.ok(fs.statSync(framePath).size <= 2 * 1024 * 1024);
    }
  }
}

test('default pet is a portable pethop v4 directory package', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const exampleManifest = JSON.parse(fs.readFileSync(exampleManifestPath, 'utf8'));
  assert.equal(manifest.id, 'orange-owl');
  assertDirectoryPet(manifest, assetRoot);
  assertDirectoryPet(exampleManifest, path.dirname(exampleManifestPath));
  assert.deepEqual(
    exampleManifest.states['move-down'].animation.frames,
    manifest.states['move-down'].animation.frames
  );
  assert.ok(
    manifest.states.sleep.animation.frames[0].collider.radiusY <
      manifest.states.idle.animation.frames[0].collider.radiusY
  );
  assert.equal(manifest.states.idle.animation.frames[0].collider.type, 'ellipse');
  assert.equal(manifest.states.idle.animation.frames[1].collider.type, 'polygon');
});

test('built-in pet discovery keeps the default pet first', () => {
  assert.equal(builtInPets[0].id, 'orange-owl');
});

for (const pet of builtInPets.filter((entry) => entry.id !== 'orange-owl')) {
  test(`${pet.name} is a complete selectable pethop v4 pet`, () => {
    const petRoot = path.dirname(pet.manifestPath);
    const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
    assert.equal(manifest.id, pet.id);
    assert.equal(manifest.name, pet.name);
    assertDirectoryPet(manifest, petRoot);
  });
}
