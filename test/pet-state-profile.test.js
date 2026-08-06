const assert = require('node:assert/strict');
const test = require('node:test');
const {
  canTransitionPetState,
  colliderForPetState,
  normalizePetStates
} = require('../src/pet-state-profile');

const animations = {
  idle: { row: 0, frames: [0], fps: 4, playback: 'loop' },
  'move-right': { row: 1, frames: [0], fps: 10, playback: 'loop' },
  hit: { row: 5, frames: [0], fps: 10, playback: 'once-hold' }
};

test('v4 state definitions bind animations, transitions and normalized colliders', () => {
  const states = normalizePetStates({
    idle: {
      animation: 'idle',
      collider: { type: 'ellipse', radiusX: 0.3, radiusY: 0.4, offsetY: 0.05 },
      transitions: ['move-right']
    },
    'move-right': {
      animation: 'move-right',
      collider: { type: 'ellipse', radiusX: 0.4, radiusY: 0.3 },
      transitions: ['idle', 'hit']
    },
    hit: {
      animation: 'hit',
      collider: { type: 'ellipse', radiusX: 0.45, radiusY: 0.25 },
      transitions: ['idle']
    }
  }, animations, 4);

  assert.equal(canTransitionPetState(states, 'idle', 'move-right'), true);
  assert.equal(canTransitionPetState(states, 'idle', 'hit'), false);
  assert.deepEqual(colliderForPetState(states, 'idle', 100, 200), {
    radiusX: 30,
    radiusY: 80,
    offsetX: 0,
    offsetY: 10
  });
});

test('legacy v3 packages receive a permissive state graph', () => {
  const states = normalizePetStates(undefined, animations, 3);
  assert.equal(states.idle.animation, 'idle');
  assert.equal(canTransitionPetState(states, 'idle', 'hit'), true);
});

test('v4 rejects invalid transition targets and colliders', () => {
  assert.throws(() => normalizePetStates({
    idle: {
      animation: 'idle',
      collider: { type: 'ellipse', radiusX: 0.8, radiusY: 0.4 },
      transitions: ['missing']
    },
    'move-right': {
      animation: 'move-right',
      collider: { type: 'ellipse', radiusX: 0.4, radiusY: 0.4 },
      transitions: ['idle']
    }
  }, animations, 4), /collider\.radiusX|无效转换目标/);
});
