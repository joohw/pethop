const assert = require('node:assert/strict');
const test = require('node:test');
const {
  canTransitionPetState,
  normalizeDirectoryPetStates,
  normalizePetCollider,
  scalePetCollider,
  normalizePetStates
} = require('../src/pet-state-profile');

const animations = {
  idle: { row: 0, frames: [0], fps: 4, playback: 'loop' },
  'move-right': { row: 1, frames: [0], fps: 10, playback: 'loop' },
  hit: { row: 5, frames: [0], fps: 10, playback: 'once-hold' }
};

test('v4 state definitions bind transitions without state-level colliders', () => {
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
  assert.equal('collider' in states.idle, false);
});

test('v4 requires an ellipse or convex polygon collider on every frame', () => {
  const ellipse = { type: 'ellipse', radiusX: 0.3, radiusY: 0.4, offsetY: 0.05 };
  const polygon = {
    type: 'polygon',
    points: [
      { x: -0.3, y: -0.4 },
      { x: 0.3, y: -0.4 },
      { x: 0.35, y: 0.4 },
      { x: -0.35, y: 0.4 }
    ]
  };
  const state = (name, collider) => ({
    animation: {
      frames: [{ image: `./${name}.webp`, collider }],
      fps: 4,
      playback: 'loop'
    },
    transitions: '*'
  });
  const normalized = normalizeDirectoryPetStates({
    idle: state('idle', ellipse),
    'move-right': state('move-right', polygon)
  });
  assert.deepEqual(normalized.animations.idle.frameColliders[0], {
    ...ellipse,
    offsetX: 0
  });
  assert.equal(normalized.animations['move-right'].frameColliders[0].type, 'polygon');
  assert.deepEqual(scalePetCollider(ellipse, 100, 200), {
    type: 'ellipse',
    radiusX: 30,
    radiusY: 80,
    offsetX: 0,
    offsetY: 10
  });
  const scaledPolygon = scalePetCollider(polygon, 100, 200);
  assert.equal(scaledPolygon.type, 'polygon');
  assert.deepEqual(scaledPolygon.points[0], { x: -30, y: -80 });

  assert.throws(() => normalizeDirectoryPetStates({
    idle: state('idle', ellipse),
    'move-right': {
      ...state('move-right', polygon),
      animation: { ...state('move-right', polygon).animation, frames: ['./legacy.webp'] }
    }
  }), /animation\.frames\[0\]/);
  assert.throws(() => normalizePetCollider({
    type: 'polygon',
    points: [
      { x: -0.3, y: -0.3 },
      { x: 0.3, y: -0.3 },
      { x: 0, y: 0 },
      { x: 0.3, y: 0.3 },
      { x: -0.3, y: 0.3 }
    ]
  }), /凸多边形/);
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
