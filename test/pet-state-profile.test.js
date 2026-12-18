const assert = require('node:assert/strict');
const test = require('node:test');
const {
  animationForPetState,
  canonicalRuntimeProfile,
  canTransitionPetState,
  directionalActionAnimationName,
  normalizeDirectoryPetManifest,
  normalizeDirectoryPetStates,
  normalizePetCollider,
  normalizePetGrid,
  resolvePetPoseAnimation,
  scalePetCollider,
  normalizePetStates
} = require('../src/pet-state-profile');

const testCollisionShapes = {
  body: { type: 'ellipse', radiusX: 0.3, radiusY: 0.4, offsetX: 0.1 }
};

const frameAnimation = (name, playback = 'loop') => ({
  frames: [{ image: `./${name}.webp` }],
  collisionTrack: [{ time: 0, shape: 'body' }],
  fps: 8,
  playback
});

const animations = {
  idle: { row: 0, frames: [0], fps: 4, playback: 'loop' },
  'move-right': { row: 1, frames: [0], fps: 10, playback: 'loop' },
  hit: { row: 5, frames: [0], fps: 10, playback: 'once-hold' }
};

test('v5 grid normalizes one shared canvas and reference anchor', () => {
  assert.deepEqual(normalizePetGrid({
    width: 192,
    height: 208,
    anchor: { x: 0.5, y: 0.951923 }
  }), {
    width: 192,
    height: 208,
    anchor: { x: 0.5, y: 0.951923 }
  });
  assert.throws(() => normalizePetGrid({
    width: 208,
    height: 192,
    anchor: { x: 0.5, y: 0.951923 }
  }), /192×208/);
  assert.throws(() => normalizePetGrid({
    width: 192,
    height: 208,
    anchor: { x: 1.2, y: 0.95 }
  }), /grid\.anchor\.x/);
});

test('pose resolution expands from package state and animation data', () => {
  const available = new Set(['idle', 'walk-right', 'dance-loop', 'ski-tumble-loop']);
  const states = {
    idle: { animation: 'idle' },
    walk: { animation: 'walk' },
    celebrate: { animation: 'dance-loop' },
    'ski-tumble': { animation: 'ski-tumble-loop' }
  };
  assert.equal(resolvePetPoseAnimation(states, available, 'dance-loop', 'idle'), 'dance-loop');
  assert.equal(resolvePetPoseAnimation(states, available, 'celebrate', 'idle'), 'dance-loop');
  assert.equal(resolvePetPoseAnimation(states, available, 'ski-tumble', 'dizzy'), 'ski-tumble-loop');
  assert.equal(resolvePetPoseAnimation(states, available, 'runner-running', 'walk'), 'walk');
  assert.equal(resolvePetPoseAnimation(states, new Map(), 'runner-running', 'walk'), 'idle');
});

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

test('v5 gives every action a right-facing default and derives up to eight directions', () => {
  const manifest = {
    formatVersion: 5,
    collisionShapes: testCollisionShapes,
    actions: {
      idle: { directions: { right: frameAnimation('idle') } },
      walk: { directions: {
          right: frameAnimation('walk-right'),
          up: frameAnimation('walk-up'),
          'up-right': frameAnimation('walk-up-right'),
          down: frameAnimation('walk-down'),
          'down-right': frameAnimation('walk-down-right')
      } },
      run: { directions: {
          right: frameAnimation('run-right'),
          up: frameAnimation('run-up'),
          'up-right': frameAnimation('run-up-right'),
          down: frameAnimation('run-down'),
          'down-right': frameAnimation('run-down-right')
      } },
      jump: { directions: { right: frameAnimation('jump', 'once-hold') } }
    }
  };
  const normalized = normalizeDirectoryPetManifest(manifest);
  assert.equal(directionalActionAnimationName('idle'), 'idle-right');
  assert.equal(directionalActionAnimationName('jump', 'up-left'), 'jump-up-left');
  assert.equal(normalized.movementDirections, 8);
  assert.equal(normalized.animations['walk-left'].source, 'walk-right');
  assert.equal(normalized.animations['walk-up-left'].source, 'walk-up-right');
  assert.equal(normalized.animations['run-down-left'].flipX, true);
  assert.equal(normalized.animations['jump-up'].source, 'jump-right');
  assert.equal(normalized.animations['idle-left'].flipX, true);
  assert.equal(normalized.states.walk.animation, 'walk');
  assert.equal(normalized.states.jump.animation, 'jump');
  assert.equal(normalized.states.run.animation, 'run');
  assert.equal(normalized.states['move-right'], undefined);
});

test('v5 allows walk without run and rejects actions without a right default', () => {
  const base = {
    formatVersion: 5,
    collisionShapes: testCollisionShapes,
    actions: {
      idle: { directions: { right: frameAnimation('idle') } },
      walk: { directions: { right: frameAnimation('walk-right') } },
      jump: { directions: { right: frameAnimation('jump', 'once-hold') } }
    }
  };
  const normalized = normalizeDirectoryPetManifest(base);
  assert.equal(normalized.animations['walk-left'].flipX, true);
  assert.equal(normalized.animations['run-right'], undefined);
  assert.equal(animationForPetState(normalized.states, 'walk'), 'walk');
  assert.equal(animationForPetState(normalized.states, 'run'), 'walk');
  assert.equal(normalized.states['move-right'], undefined);
  assert.throws(() => normalizeDirectoryPetManifest({
    ...base,
    actions: {
      ...base.actions,
      walk: { directions: { left: frameAnimation('walk-left') } }
    }
  }), /right/);
  assert.throws(() => normalizeDirectoryPetManifest({
    ...base,
    actions: {
      ...base.actions,
      idle: { directions: { right: {
        ...frameAnimation('idle'),
        frames: [{
          image: './idle.webp',
          collider: { type: 'ellipse', radiusX: 0.3, radiusY: 0.4 }
        }]
      } } }
    }
  }), /collisionTrack/);
});

test('legacy movement names convert once into canonical runtime actions', () => {
  const converted = canonicalRuntimeProfile({
    animations: {
      idle: { row: 0, frames: [0] },
      'move-right': { row: 1, frames: [0] },
      'move-up': { row: 3, frames: [0] }
    },
    states: {
      idle: { animation: 'idle', collider: { type: 'ellipse', radiusX: 0.3, radiusY: 0.4 } },
      'move-right': { animation: 'move-right', collider: { type: 'ellipse', radiusX: 0.4, radiusY: 0.3 } }
    }
  });
  assert.deepEqual(Object.keys(converted.animations).sort(), [
    'idle', 'jump', 'walk-left', 'walk-right', 'walk-up'
  ]);
  assert.equal(converted.animations['walk-left'].source, 'walk-right');
  assert.equal(converted.animations.jump.source, 'walk-up');
  assert.deepEqual(Object.keys(converted.states), ['idle', 'walk', 'jump']);
  assert.equal(converted.states.walk.animation, 'walk');
});
