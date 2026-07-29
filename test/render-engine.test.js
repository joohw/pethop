const test = require('node:test');
const assert = require('node:assert/strict');
const { DesktopPetEngine } = require('../src/render-engine');
const {
  fallbackAnimationName,
  frameFromAnimation
} = require('../src/pet-animation');
const { RemotePetPresentationSystem } = require('../src/remote-pet-system');

test('render engine runs global systems before the active scene and selects one branch', () => {
  const calls = [];
  const context = {
    clearRect: (...args) => calls.push(['clear', ...args])
  };
  const runtime = {
    active: { gameId: 'default' },
    update: (dt) => calls.push(['scene-update', dt]),
    draw: () => calls.push(['scene-draw'])
  };
  const branches = [];
  const engine = new DesktopPetEngine({
    context,
    runtime,
    getBounds: () => ({ width: 800, height: 600 }),
    updateGlobal: (dt) => calls.push(['global-update', dt]),
    beforeDraw: () => calls.push(['before-draw']),
    afterFrame: ({ branchId }) => branches.push(branchId),
    requestFrame: () => assert.fail('direct frame tests must not schedule another frame')
  });
  engine.registerBranch({
    id: 'desktop',
    matches: (scene) => scene?.gameId === 'default',
    afterDraw: () => calls.push(['desktop-after-draw'])
  });
  engine.registerBranch({
    id: 'scene',
    matches: () => true,
    afterDraw: () => calls.push(['scene-after-draw'])
  });

  assert.equal(engine.frame(1000), 'desktop');
  runtime.active = { gameId: 'runner' };
  assert.equal(engine.frame(1100), 'scene');
  assert.deepEqual(branches, ['desktop', 'scene']);
  assert.deepEqual(calls.slice(0, 5).map((entry) => entry[0]), [
    'global-update',
    'scene-update',
    'before-draw',
    'clear',
    'scene-draw'
  ]);
  assert.equal(calls[0][1], 0.001);
  assert.equal(calls.at(-6)[1], 0.032);
});

test('animation runtime resolves stable fallbacks and playback frames', () => {
  const animations = new Map([
    ['idle', { fps: 1, playback: 'loop', frames: ['idle-0'] }],
    ['move-right', { fps: 2, playback: 'loop', frames: ['walk-0', 'walk-1'] }],
    ['hit', { fps: 4, playback: 'once', frames: ['hit-0', 'hit-1'] }]
  ]);

  assert.equal(fallbackAnimationName('move-left', animations, -1), 'move-right');
  assert.equal(fallbackAnimationName('move-up', animations, 1), 'move-right');
  assert.equal(fallbackAnimationName('unknown', animations, 1), 'idle');
  assert.equal(frameFromAnimation(animations, 'move-right', 0.6), 'walk-1');
  assert.equal(frameFromAnimation(animations, 'hit', 10), 'hit-1');
  assert.equal(frameFromAnimation(new Map(), 'idle', 0, 1, 'fallback'), 'fallback');
});

test('remote presentation switches the same cached pose from desktop to scene space', () => {
  const poses = new Map();
  const poseBuffer = {
    update(pose) {
      const previous = poses.get(pose.petId);
      if (previous && pose.seq <= previous.seq) return false;
      poses.set(pose.petId, pose);
      return true;
    },
    get: (petId) => poses.get(petId) || null,
    all: () => [...poses.values()],
    remove: (petId) => poses.delete(petId),
    clearSession(gameId, sessionId) {
      for (const [petId, pose] of poses) {
        if (pose.sceneId === gameId && pose.sessionId === sessionId) poses.delete(petId);
      }
    }
  };
  let active = { gameId: 'default', sessionId: 'desktop-default' };
  const sameSession = (scene, value) =>
    scene?.gameId !== 'default' &&
    scene?.gameId === value.sceneId &&
    scene?.sessionId === value.sessionId;
  const system = new RemotePetPresentationSystem({
    poseBuffer,
    defaultImage: {},
    defaultCollider: { radiusX: 40, radiusY: 40, offsetX: 0, offsetY: 0 },
    statePlaying: 'playing',
    basePoseForState: () => 'idle',
    targetForRemote: (remote) => ({
      x: sameSession(active, remote) ? remote.sceneSpace.u * 100 : remote.space.u * 100,
      y: sameSession(active, remote) ? remote.sceneSpace.v * 100 : remote.space.v * 100,
      vx: 0,
      vy: 0
    }),
    applyAsset: () => false,
    showHint: () => {},
    getActiveScene: () => active,
    isSameSceneSession: sameSession,
    isNetworkSyncedScene: (sceneId) => sceneId === 'runner',
    now: () => 1000
  });
  const pose = {
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 1,
    sceneId: 'runner',
    sessionId: 'shared',
    scenePose: 'runner-ground',
    basePose: 'move-right',
    transform: { direction: 1, rotation: 0, opacity: 1 },
    space: { u: 0.1, v: 0.2 },
    sceneSpace: { u: 0.8, v: 0.7 }
  };

  assert.equal(system.receivePose(pose), true);
  assert.equal(system.pets.get('pet-b').presentationMode, 'desktop');
  assert.equal(system.pets.get('pet-b').x, 10);
  active = { gameId: 'runner', sessionId: 'shared' };
  system.sync();
  assert.equal(system.pets.get('pet-b').presentationMode, 'scene');
  assert.equal(system.pets.get('pet-b').x, 80);

  assert.equal(system.receivePose({
    ...pose,
    seq: 2,
    sceneSpace: { u: 0.9, v: 0.6 }
  }), true);
  system.update(1 / 13);
  assert.equal(system.pets.get('pet-b').x, 90);
  assert.equal(system.pets.get('pet-b').y, 60);
});
