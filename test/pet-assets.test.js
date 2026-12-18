const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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

function assertV5Animation(animation, root, label, shapes) {
  assert.ok(animation.frames.length > 0, `${label} must contain frames`);
  assert.ok(animation.fps > 0);
  assert.ok(['loop', 'once', 'once-hold'].includes(animation.playback));
  for (const frame of animation.frames) {
    assert.equal(typeof frame.image, 'string');
    const framePath = path.resolve(root, frame.image);
    assert.equal(path.relative(root, framePath).startsWith('..'), false);
    assert.deepEqual(readWebpSize(framePath), { width: 192, height: 208 });
    assert.ok(fs.statSync(framePath).size <= 2 * 1024 * 1024);
  }
  assert.ok(animation.collisionTrack.length > 0);
  for (const keyframe of animation.collisionTrack) {
    if (keyframe.enabled !== false) assert.ok(['ellipse', 'polygon'].includes(shapes[keyframe.shape]?.type));
  }
}

function assertV5Pet(manifest, root) {
  assert.equal(manifest.formatVersion, 5);
  assert.equal(manifest.grid.width, 192);
  assert.equal(manifest.grid.height, 208);
  assert.equal(manifest.grid.anchor.x, 0.5);
  assert.ok(Math.abs(manifest.grid.anchor.y - (198 / 208)) < 1e-6);
  const actionNames = Object.keys(manifest.actions);
  for (const required of ['idle', 'walk', 'jump', 'hit', 'dizzy', 'sleep', 'interact']) {
    assert.ok(actionNames.includes(required), `${manifest.id} must provide ${required}`);
  }
  assert.ok(actionNames.every((name) =>
    ['idle', 'walk', 'run', 'jump', 'hit', 'dizzy', 'sleep', 'interact'].includes(name)
  ));
  for (const [name, action] of Object.entries(manifest.actions)) {
    assert.ok(action.directions.right, `${name} must provide right`);
    for (const [direction, animation] of Object.entries(action.directions)) {
      assertV5Animation(animation, root, `${name}-${direction}`, manifest.collisionShapes);
    }
  }
}

function frameColliders(manifest) {
  if (manifest.formatVersion === 5) {
    return Object.entries(manifest.actions).flatMap(([actionName, action]) =>
      Object.values(action.directions).flatMap((animation) =>
        animation.collisionTrack
          .filter((keyframe) => keyframe.enabled !== false)
          .map((keyframe) => ({ actionName, collider: manifest.collisionShapes[keyframe.shape] }))
      )
    );
  }
  return Object.entries(manifest.states).flatMap(([actionName, state]) =>
    state.animation.frames.map((frame) => ({ actionName, collider: frame.collider }))
  );
}

function assertCoordinatedBuiltInColliders(manifest) {
  const sleepFootprints = new Set();
  for (const { actionName, collider } of frameColliders(manifest)) {
    assert.equal(collider.type, 'ellipse');
    assert.ok(Number.isFinite(Number(collider.offsetX || 0)));
    assert.ok(Number.isFinite(Number(collider.offsetY || 0)));
    if (actionName === 'sleep') {
      sleepFootprints.add(`${collider.radiusX}:${collider.radiusY}`);
      assert.ok(collider.radiusX < 0.285);
      assert.ok(collider.radiusY < 0.33);
    } else {
      assert.equal(collider.radiusX, 0.285);
      assert.equal(collider.radiusY, 0.33);
    }
  }
  assert.equal(sleepFootprints.size, 1);
}

test('default orange owl is a portable pethop v5 action package', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const exampleManifest = JSON.parse(fs.readFileSync(exampleManifestPath, 'utf8'));
  assert.equal(manifest.id, 'orange-owl');
  assertV5Pet(manifest, assetRoot);
  assertV5Pet(exampleManifest, path.dirname(exampleManifestPath));
  assert.deepEqual(
    exampleManifest.actions.jump.directions.right.frames,
    manifest.actions.jump.directions.right.frames
  );
  assertCoordinatedBuiltInColliders(manifest);
  assert.equal(manifest.actions.jump.directions.right.playback, 'once-hold');
  assert.equal(manifest.actions.run, undefined);
});

test('built-in pet discovery keeps the default pet first', () => {
  assert.equal(builtInPets[0].id, 'orange-owl');
});

test('normalized built-in pets coordinate standard and special-pose colliders', () => {
  for (const petId of ['orange-owl', 'doraemon', 'delivery-penguin']) {
    const pet = builtInPets.find((entry) => entry.id === petId);
    assert.ok(pet, `${petId} must be discoverable`);
    const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
    assertCoordinatedBuiltInColliders(manifest);
  }
});

test('Doraemon jump uses a three-frame right-facing airborne sequence', () => {
  const pet = builtInPets.find((entry) => entry.id === 'doraemon');
  assert.ok(pet);
  const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
  const jump = manifest.actions.jump.directions.right;
  assert.equal(jump.playback, 'once-hold');
  assert.deepEqual(jump.frames.map((frame) => frame.image), [
    './actions/jump/000.webp',
    './actions/jump/001.webp',
    './actions/jump/003.webp'
  ]);
  assert.ok(jump.frames.every((frame) => frame.image.startsWith('./actions/jump/')));
});

test('Doraemon walk uses three distinct representative poses', () => {
  const pet = builtInPets.find((entry) => entry.id === 'doraemon');
  assert.ok(pet);
  const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
  const walk = manifest.actions.walk.directions.right;
  assert.deepEqual(walk.frames.map((frame) => frame.image), [
    './actions/walk-right/000.webp',
    './actions/walk-right/003.webp',
    './actions/walk-right/007.webp'
  ]);
  assert.equal(walk.fps, 4);
  assert.equal(walk.playback, 'loop');
});

for (const pet of builtInPets.filter((entry) => entry.id !== 'orange-owl')) {
  test(`${pet.name} is a complete selectable directory pet`, () => {
    const petRoot = path.dirname(pet.manifestPath);
    const manifest = JSON.parse(fs.readFileSync(pet.manifestPath, 'utf8'));
    assert.equal(manifest.id, pet.id);
    assert.equal(manifest.name, pet.name);
    if (manifest.formatVersion === 5) assertV5Pet(manifest, petRoot);
    else assertDirectoryPet(manifest, petRoot);
  });
}
