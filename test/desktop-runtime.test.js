const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePetProfile } = require('../src/pet-profile-loader');
const { materializeNetworkAsset } = require('../src/network-pet-asset');
const { measureAlphaBounds } = require('../src/sprite-collider');
const { State } = require('../src/pet-state-model');
const { basePoseForState, poseForState } = require('../src/desktop-pose');

test('local package and network bundle resolve identical animation frames', () => {
  const file = require.resolve('../assets/pets/default/default.pet.json');
  const { pet } = normalizePetProfile(require(file), file);
  const { dataUrl, hash, mimeType, wireProfile: profile } = pet;
  const asset = { dataUrl, hash, mimeType, profile };
  const result = materializeNetworkAsset(asset);
  assert.equal(result.materialized, true);
  assert.deepEqual(result.profile.animations, pet.animations);
  assert.deepEqual(result.profile.states, pet.states);
  assert.throws(() => materializeNetworkAsset({ ...asset, hash: 'invalid' }), /哈希/);
  assert.throws(() => materializeNetworkAsset({ ...asset, profile: { ...profile, id: 'other' } }), /不一致/);
});

test('alpha threshold, pixel centers and padding apply in render coordinates', () => {
  const pixels = new Uint8Array(4 * 2 * 4);
  const bounds = () => measureAlphaBounds(pixels, 4, 2, 40, 40, 2);
  pixels[3] = 8;
  assert.equal(bounds(), null);
  pixels[31] = 9;
  assert.deepEqual(bounds(), { radiusX: 7, radiusY: 12, offsetX: 15, offsetY: 10 });
  pixels[3] = 255;
  assert.deepEqual(bounds(), { radiusX: 20, radiusY: 20, offsetX: 0, offsetY: 0 });
});

test('landing settles with state age independently of the frame clock', () => {
  const state = State.LANDING;
  assert.equal(basePoseForState(state), 'walk');
  const pose = age => poseForState(0, { state, age }, { rotation: 0 });
  assert.ok(pose(0).sx > pose(1).sx);
  assert.ok(pose(0).sy < pose(1).sy);
});
