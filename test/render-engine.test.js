const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CanvasRenderEngine } = require('../src/engine/scene/render');
const {
  Actor2D,
  CallbackNode,
  CanvasNode,
  CollisionShape2D,
  SpriteNode
} = require('../src/engine/scene/graph');
const { CanvasCamera, CanvasViewport } = require('../src/engine/scene/canvas');
const {
  DEBUG_SPRITE_COLORS,
  SpriteEngine,
  animationFrameIndex,
  collisionStateFromAnimation,
  colliderFromSprite,
  debugGeometryFromSprite,
  fallbackAnimationName,
  flipColliderX,
  frameFromAnimation,
  previewFrameFromAnimation
} = require('../src/engine/player/sprite');
const {
  INTERPOLATION_DELAY_MS,
  MAX_EXTRAPOLATION_MS,
  RemoteCharacterPresentationSystem,
  completeRemoteAssetStatus,
  failRemoteAssetStatus,
  sampleMotion
} = require('../src/remote-character-system');

const {
  PetCanvasRenderer,
  formatWorldDistance,
  layoutOffscreenIndicators,
  offscreenIndicatorFor
} = require('../src/pet-canvas-renderer');

test('remote scene rendering resolves the scene pose before the generic base pose', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'desktop-sprites.js'),
    'utf8'
  );
  assert.match(source, /resolvePetPoseAnimation\(\s*remote\.profileStates,\s*remote\.animations,\s*scenePose,\s*basePose,\s*'idle'\s*\)/);
});

test('remote animation resolution runs in the global update for every active scene', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer.js'),
    'utf8'
  );
  assert.match(source, /function updateRemotePresentations\(dt, now\)\s*\{[\s\S]*?remoteCharacterSystem\.update\(dt\);[\s\S]*?for \(const remote of remoteCharacters\.values\(\)\) syncRemoteActiveCollider\(remote\);/);
});

test('offscreen player indicators use camera bounds and world-space distance', () => {
  const viewport = { x: 0, y: 0, width: 800, height: 600 };
  const localTransform = { x: 400, y: 300 };
  assert.equal(offscreenIndicatorFor({
    x: 790,
    y: 300,
    renderWidth: 80,
    renderHeight: 80
  }, viewport, localTransform), null);

  const indicator = offscreenIndicatorFor({
    x: 1300,
    y: 300,
    renderWidth: 80,
    renderHeight: 80
  }, viewport, localTransform);
  assert.equal(indicator.side, 'right');
  assert.equal(indicator.x, 752);
  assert.equal(indicator.y, 300);
  assert.equal(indicator.distance, 900);
  assert.equal(formatWorldDistance(indicator.distance), '900');
  assert.equal(formatWorldDistance(1234), '1.2k');
  assert.equal(formatWorldDistance(12600), '13k');

  assert.equal(offscreenIndicatorFor({
    x: 400,
    y: -200,
    renderWidth: 80,
    renderHeight: 80
  }, viewport, localTransform), null);

  const upperRight = offscreenIndicatorFor({
    x: 1300,
    y: -900,
    renderWidth: 80,
    renderHeight: 80
  }, viewport, localTransform);
  assert.equal(upperRight.side, 'right');
  assert.equal(upperRight.x, 752);
  assert.equal(upperRight.y, 48);
});

test('offscreen player indicators avoid overlapping on the same edge', () => {
  const viewport = { x: 0, y: 0, width: 800, height: 600 };
  const laidOut = layoutOffscreenIndicators([
    { side: 'right', x: 752, y: 290 },
    { side: 'right', x: 752, y: 300 },
    { side: 'right', x: 752, y: 310 }
  ], viewport);
  const ys = laidOut.map((indicator) => indicator.y).sort((a, b) => a - b);
  assert.ok(ys[1] - ys[0] >= 58);
  assert.ok(ys[2] - ys[1] >= 58);
  assert.ok(ys[0] >= 48);
  assert.ok(ys[2] <= 552);
});

test('shared scenes draw circular avatars and distance only for offscreen session peers', () => {
  const arcs = [];
  const labels = [];
  const images = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    beginPath: noop,
    arc: (...args) => arcs.push(args),
    fill: noop,
    clip: noop,
    stroke: noop,
    roundRect: noop,
    fillText: (label) => labels.push(label),
    measureText: (label) => ({ width: String(label).length * 8 }),
    drawImage: (...args) => images.push(args)
  };
  const activeScene = { sceneId: 'runner', sessionId: 'shared-session' };
  const renderer = new PetCanvasRenderer({
    context,
    petSize: 88,
    states: {},
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: () => ({ width: 192, height: 208 }),
    basePoseForState: () => 'idle',
    getActiveScene: () => activeScene,
    isSameSceneSession: (scene, remote) =>
      scene.sceneId === remote.sceneId && scene.sessionId === remote.sessionId
  });
  const remote = (overrides) => ({
    x: 1200,
    y: 100,
    renderWidth: 64,
    renderHeight: 68,
    presentationMode: 'scene',
    sceneId: 'runner',
    sessionId: 'shared-session',
    opacity: 1,
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: 0,
    direction: 1,
    image: null,
    displayName: 'Beta',
    ...overrides
  });
  const indicators = renderer.drawRemoteCharacterIndicators(new Map([
    ['offscreen', remote()],
    ['visible', remote({ x: 300, y: 200 })],
    ['vertical-only', remote({ x: 300, y: -200 })],
    ['other-session', remote({ sessionId: 'another-session' })]
  ]), {
    now: 1000,
    viewport: { x: 0, y: 0, width: 800, height: 600 },
    localTransform: { x: 100, y: 100 },
    activeScene
  });

  assert.equal(indicators.length, 1);
  assert.equal(indicators[0].side, 'right');
  assert.equal(images.length, 1);
  assert.equal(arcs.length, 2);
  assert.deepEqual(labels, ['距离 1.1k']);
});

test('desktop pet renderer preserves the declared logical-grid aspect ratio', () => {
  const drawCalls = [];
  const translations = [];
  const noop = () => {};
  const renderer = new PetCanvasRenderer({
    context: {
      save: noop,
      restore: noop,
      translate: (x, y) => translations.push({ x, y }),
      rotate: noop,
      scale: noop,
      drawImage: (...args) => drawCalls.push(args)
    },
    petSize: 128,
    petWidth: 128 * 192 / 208,
    petHeight: 128,
    states: {},
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: () => null,
    basePoseForState: () => 'idle',
    getActiveScene: () => null,
    isSameSceneSession: () => false
  });
  renderer.drawLocalPet({
    image: { width: 192, height: 208 },
    pet: { x: 40, y: 50 },
    pose: { bob: 0, rotation: 0, flip: false, sx: 1, sy: 1 },
    displayName: '',
    showName: false
  });
  assert.deepEqual(drawCalls[0].slice(1), [
    -(128 * 192 / 208) / 2,
    -(198 / 208) * 128,
    128 * 192 / 208,
    128
  ]);
  assert.deepEqual(translations[0], {
    x: 40,
    y: 50
  });
  assert.equal(Math.abs(translations[1].x), 0);
  assert.equal(translations[1].y, (198 / 208 - 0.5) * 128);
  assert.ok(Math.abs(
    translations[0].y + translations[1].y + drawCalls[0][2] - (50 - 64)
  ) < 1e-9);
});

test('canvas scene graph composes parent and child transforms', () => {
  const root = new CanvasNode({ x: 10, y: 20, rotation: Math.PI / 2, scaleX: 2, scaleY: 2 });
  const child = root.add(new CanvasNode({ x: 5, y: 0 }));
  const point = child.localToWorld({ x: 0, y: 0 });
  assert.ok(Math.abs(point.x - 10) < 1e-9);
  assert.ok(Math.abs(point.y - 30) < 1e-9);
});

test('actor collision shapes inherit the actor transform independently of its sprite', () => {
  const body = { x: 100, y: 50 };
  const actor = new Actor2D({ body, rotation: Math.PI / 2, scaleX: 2, scaleY: 1 });
  actor.syncBodyPosition();
  const collision = actor.add(new CollisionShape2D({
    shape: { type: 'ellipse', radiusX: 10, radiusY: 5, offsetX: 4, offsetY: 0 }
  }));

  const world = collision.worldShape();
  assert.ok(Math.abs(world.x - 100) < 1e-9);
  assert.ok(Math.abs(world.y - 58) < 1e-9);
  assert.ok(Math.abs(world.radiusX - 20) < 1e-9);
  assert.ok(Math.abs(world.radiusY - 5) < 1e-9);
  assert.ok(Math.abs(world.rotation - Math.PI / 2) < 1e-9);
  assert.deepEqual(colliderFromSprite({ collisionShape: collision }), world);
});

test('canvas scene graph renders siblings by z-index and sprites around their anchor', () => {
  const calls = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    drawImage: (...args) => calls.push(['sprite', ...args])
  };
  const root = new CanvasNode();
  root.add(new SpriteNode({
    image: { width: 192, height: 208 },
    width: 96,
    height: 104,
    anchor: { x: 0.5, y: 198 / 208 }
  }));
  root.add(new CallbackNode({ zIndex: -1, draw: () => calls.push(['accessory']) }));
  root.render(context);

  assert.equal(calls[0][0], 'accessory');
  assert.deepEqual(calls[1].slice(2), [-48, -99, 96, 104]);
});

test('remote desktop wandering stays upright', () => {
  const rotations = [];
  const noop = () => {};
  const renderer = new PetCanvasRenderer({
    context: {
      save: noop,
      restore: noop,
      translate: noop,
      rotate: (rotation) => rotations.push(rotation),
      scale: noop,
      drawImage: noop
    },
    petSize: 128,
    states: { WALK_LEFT: 'walk-left', WALK_RIGHT: 'walk-right' },
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: () => ({ width: 128, height: 128 }),
    basePoseForState: () => 'walk',
    getActiveScene: () => ({ sceneId: 'default' }),
    isSameSceneSession: () => false
  });
  renderer.drawBadge = () => null;
  renderer.drawRemoteCharacters(new Map([['pet-b', {
    petId: 'pet-b',
    state: 'walk-left',
    x: 40,
    y: 50,
    vx: -36,
    vy: 0,
    direction: -1,
    hit: 0,
    opacity: 1,
    publicRotation: null,
    presentationMode: 'desktop',
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: performance.now(),
    image: { width: 128, height: 128 }
  }]]), performance.now());

  assert.deepEqual(rotations, []);
});

function createRemoteSystem({ now = () => 0 } = {}) {
  const poses = new Map();
  return new RemoteCharacterPresentationSystem({
    poseBuffer: {
      update: () => true,
      get: (petId) => poses.get(petId) || null,
      all: () => [...poses.values()],
      remove: (petId) => poses.delete(petId),
      clearSession: () => {}
    },
    defaultImage: {},
    defaultCollider: { radiusX: 40, radiusY: 40, offsetX: 0, offsetY: 0 },
    statePlaying: 'playing',
    basePoseForState: () => 'idle',
    targetForRemote: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
    applyAsset: () => false,
    getActiveScene: () => ({ sceneId: 'default', sessionId: 'desktop-default' }),
    isSameSceneSession: () => false,
    isNetworkSyncedScene: () => false,
    now
  });
}

test('remote presentation exposes exactly one active scene to render and input systems', () => {
  let active = { sceneId: 'default', sessionId: 'desktop-default' };
  const system = createRemoteSystem();
  system.getActiveScene = () => active;
  system.isSameSceneSession = (scene, remote) =>
    scene?.sceneId !== 'default' &&
    scene?.sceneId === remote.sceneId &&
    scene?.sessionId === remote.sessionId;
  system.characters = new Map([
    ['desktop', { petId: 'desktop', presentationMode: 'desktop' }],
    ['runner-current', {
      petId: 'runner-current',
      presentationMode: 'scene',
      sceneId: 'runner',
      sessionId: 'runner-a'
    }],
    ['runner-other-session', {
      petId: 'runner-other-session',
      presentationMode: 'scene',
      sceneId: 'runner',
      sessionId: 'runner-b'
    }],
    ['ski-current', {
      petId: 'ski-current',
      presentationMode: 'scene',
      sceneId: 'ski-adventure',
      sessionId: 'ski-a'
    }]
  ]);

  assert.deepEqual([...system.visibleCharacters().keys()], ['desktop']);
  active = { sceneId: 'runner', sessionId: 'runner-a' };
  assert.deepEqual([...system.visibleCharacters().keys()], ['runner-current']);
  active = { sceneId: 'ski-adventure', sessionId: 'ski-a' };
  assert.deepEqual([...system.visibleCharacters().keys()], ['ski-current']);
});

test('render engine runs global systems before the active scene and selects one branch', () => {
  const calls = [];
  const context = {
    clearRect: (...args) => calls.push(['clear', ...args])
  };
  const runtime = {
    active: { sceneId: 'default' },
    update: (dt) => calls.push(['scene-update', dt]),
    draw: () => calls.push(['scene-draw'])
  };
  const branches = [];
  const engine = new CanvasRenderEngine({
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
    matches: (scene) => scene?.sceneId === 'default',
    afterDraw: () => calls.push(['desktop-after-draw'])
  });
  engine.registerBranch({
    id: 'scene',
    matches: () => true,
    afterDraw: () => calls.push(['scene-after-draw'])
  });

  assert.equal(engine.frame(1000), 'desktop');
  runtime.active = { sceneId: 'runner' };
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

test('render engine draws the scene and composition branch through the canvas camera', () => {
  const calls = [];
  const engine = new CanvasRenderEngine({
    context: { clearRect: () => calls.push('clear') },
    canvas: {
      draw(_context, drawWorld) {
        calls.push('camera-begin');
        drawWorld();
        calls.push('camera-end');
      }
    },
    runtime: {
      active: { sceneId: 'default' },
      update: () => {},
      draw: () => calls.push('scene-draw')
    },
    getBounds: () => ({ width: 800, height: 600 }),
    requestFrame: () => assert.fail('direct frame tests must not schedule another frame')
  });
  engine.registerBranch({
    id: 'desktop',
    matches: () => true,
    afterDraw: () => calls.push('compose')
  });
  engine.registerOverlay({
    id: 'sprite-debug',
    draw: () => calls.push('sprite-debug')
  });

  engine.frame(1000);

  assert.deepEqual(calls, [
    'clear',
    'camera-begin',
    'scene-draw',
    'compose',
    'sprite-debug',
    'camera-end'
  ]);
});

test('sprite engine derives and draws scene colliders independently of game mode', () => {
  const shapes = [];
  const spriteEngine = new SpriteEngine({
    isDebugEnabled: () => true,
    getSprites: ({ activeScene }) => [{
      transform: { x: 100, y: 80, width: 60, height: 40, rotation: Math.PI / 2 },
      collider: { radiusX: 20, radiusY: 12, offsetX: 4, offsetY: 0 },
      sceneId: activeScene.sceneId
    }],
    drawCollisionEllipse: (shape) => {
      shapes.push(shape);
      return true;
    }
  });

  assert.equal(spriteEngine.drawDebug({ activeScene: { sceneId: 'runner' } }), 1);
  assert.ok(Math.abs(shapes[0].x - 100) < 1e-9);
  assert.ok(Math.abs(shapes[0].y - 84) < 1e-9);
  assert.equal(shapes[0].radiusX, 20);
  assert.equal(shapes[0].radiusY, 12);
  assert.equal(shapes[0].rotation, Math.PI / 2);
  assert.deepEqual(colliderFromSprite({
    transform: { x: 10, y: 20, width: 50, height: 30 }
  }), { type: 'ellipse', x: 10, y: 20, radiusX: 25, radiusY: 15, rotation: 0 });
});

test('sprite engine natively derives logical grid and anchor geometry', () => {
  const geometries = [];
  const sprite = {
    transform: { x: 100, y: 80, width: 60, height: 40, direction: 1 },
    grid: {
      width: 192,
      height: 208,
      anchor: { x: 0.5, y: 0.95 }
    },
    collider: { radiusX: 20, radiusY: 12, offsetX: 0, offsetY: 2 }
  };
  const spriteEngine = new SpriteEngine({
    isDebugEnabled: () => true,
    getSprites: () => [sprite],
    drawDebugSprite: (geometry) => {
      geometries.push(geometry);
      return true;
    }
  });

  assert.equal(spriteEngine.drawDebug({}), 1);
  assert.deepEqual(geometries, [debugGeometryFromSprite(sprite)]);
  assert.deepEqual(geometries[0].grid.points, [
    { x: 70, y: 60 },
    { x: 130, y: 60 },
    { x: 130, y: 100 },
    { x: 70, y: 100 }
  ]);
  assert.deepEqual(geometries[0].grid.anchor, { x: 100, y: 98 });
  assert.equal(geometries[0].grid.logicalWidth, 192);
  assert.equal(geometries[0].grid.logicalHeight, 208);
});

test('animation runtime resolves stable fallbacks and playback frames', () => {
  const animations = new Map([
    ['idle', { fps: 1, playback: 'loop', frames: ['idle-0'] }],
    ['walk-right', { fps: 2, playback: 'loop', frames: ['walk-0', 'walk-1'] }],
    ['walk-left', { fps: 2, playback: 'loop', frames: ['left-0', 'left-1'] }],
    ['jump-up-left', { fps: 2, playback: 'once-hold', frames: ['jump-diagonal'] }],
    ['hit', { fps: 4, playback: 'once', frames: ['hit-0', 'hit-1'] }]
  ]);

  assert.equal(fallbackAnimationName('walk', animations, -1), 'walk-left');
  assert.equal(fallbackAnimationName('run', animations, 1), 'walk-right');
  assert.equal(fallbackAnimationName('jump', animations, 'up-left'), 'jump-up-left');
  assert.equal(fallbackAnimationName('unknown', animations, 1), 'idle');
  assert.equal(fallbackAnimationName(null, animations, 1), 'idle');
  assert.equal(frameFromAnimation(animations, 'walk', 0.6), 'walk-1');
  assert.equal(frameFromAnimation(animations, 'hit', 10), 'hit-1');
  assert.equal(frameFromAnimation(new Map(), 'idle', 0, 1, 'fallback'), 'fallback');
});

test('runtime fallback stays within canonical action and resource names', () => {
  const animations = new Map([
    ['idle', { frames: ['idle'] }],
    ['walk-right', { frames: ['walk'] }],
    ['walk-left', { frames: ['walk-left'] }],
    ['jump', { frames: ['jump'] }]
  ]);
  assert.equal(fallbackAnimationName('run', animations), 'walk-right');
  assert.equal(fallbackAnimationName('walk', animations, -1), 'walk-left');
  assert.equal(fallbackAnimationName('jump', animations), 'jump');
  assert.equal(fallbackAnimationName('move-right', animations), 'idle');
  assert.deepEqual(flipColliderX({
    type: 'ellipse', radiusX: 0.3, radiusY: 0.4, offsetX: 0.12, offsetY: 0.03
  }), {
    type: 'ellipse', radiusX: 0.3, radiusY: 0.4, offsetX: -0.12, offsetY: 0.03
  });
  assert.deepEqual(flipColliderX({
    type: 'polygon',
    points: [{ x: -0.4, y: -0.3 }, { x: 0.2, y: -0.3 }, { x: 0.3, y: 0.4 }]
  }), {
    type: 'polygon',
    points: [{ x: -0.3, y: 0.4 }, { x: -0.2, y: -0.3 }, { x: 0.4, y: -0.3 }]
  });
});

test('sprite preview resolves atlas and independent frames with optional collider geometry', () => {
  const directoryAnimation = {
    fps: 4,
    playback: 'loop',
    frames: [0, 1, 2],
    frameDataUrls: ['frame-0', 'frame-1', 'frame-2'],
    collisionShapes: {
      first: {
        type: 'ellipse',
        radiusX: 0.3,
        radiusY: 0.4,
        offsetX: 0.1,
        offsetY: -0.05
      },
      second: {
        type: 'polygon',
        points: [
          { x: -0.3, y: -0.4 },
          { x: 0.3, y: -0.4 },
          { x: 0.35, y: 0.4 },
          { x: -0.35, y: 0.4 }
        ]
      },
      third: {
        type: 'ellipse',
        radiusX: 0.4,
        radiusY: 0.3,
        offsetX: 0,
        offsetY: 0
      }
    },
    collisionTrack: [
      { time: 0, shape: 'first' },
      { time: 0.25, shape: 'second' },
      { time: 0.5, shape: 'third' }
    ]
  };
  assert.equal(animationFrameIndex(directoryAnimation, 0.3), 1);
  assert.deepEqual(
    previewFrameFromAnimation(directoryAnimation, { columns: 1, rows: 1 }, 0.3),
    {
      dataUrl: 'frame-1',
      frameIndex: 1,
      column: 0,
      row: 0,
      columns: 1,
      rows: 1,
      flipX: false,
      collider: null
    }
  );

  const directoryFrame = previewFrameFromAnimation(
    directoryAnimation,
    { columns: 1, rows: 1 },
    0.3,
    { showCollider: true }
  );
  assert.equal(directoryFrame.collider.type, 'polygon');
  assert.ok(Math.abs(directoryFrame.collider.points[0].x - 0.2) < 1e-9);
  assert.ok(Math.abs(directoryFrame.collider.points[0].y - 0.1) < 1e-9);
  assert.equal(
    collisionStateFromAnimation(new Map([['idle', directoryAnimation]]), 'idle', 0.3).shape.type,
    'polygon'
  );

  const atlasFrame = previewFrameFromAnimation({
    fps: 2,
    playback: 'loop',
    frames: [0, 2],
    row: 3,
    flipX: true,
    dataUrl: 'atlas'
  }, { columns: 8, rows: 9 }, 0.6, { showCollider: true });
  assert.equal(atlasFrame.dataUrl, 'atlas');
  assert.equal(atlasFrame.column, 2);
  assert.equal(atlasFrame.row, 3);
  assert.equal(atlasFrame.collider, null);
});

test('canvas renderer draws the development boundary inside the selected display', () => {
  const rectangles = [];
  const context = {
    save() {},
    restore() {},
    setLineDash() {},
    strokeRect: (...args) => rectangles.push(args)
  };
  const renderer = new PetCanvasRenderer({ context });

  assert.equal(renderer.drawDevelopmentDisplayBoundary({
    x: 100,
    y: 20,
    width: 800,
    height: 600
  }, true), true);
  assert.equal(context.strokeStyle, '#ff0000');
  assert.equal(context.lineWidth, 4);
  assert.deepEqual(rectangles, [[104, 24, 792, 592]]);

  rectangles.length = 0;
  renderer.drawDevelopmentDisplayBoundary({
    x: 0,
    y: -25,
    width: 800,
    height: 625
  }, true, { width: 800, height: 600 });
  assert.deepEqual(rectangles, [[4, -21, 792, 617]]);

  rectangles.length = 0;
  assert.equal(renderer.drawDevelopmentDisplayBoundary({
    x: 0,
    y: 0,
    width: 800,
    height: 600
  }, false), false);
  assert.deepEqual(rectangles, []);
});

test('canvas renderer draws a clickable local update prompt above the display name', () => {
  const labels = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    beginPath: noop,
    roundRect: noop,
    fill: noop,
    fillText: (label) => labels.push(label),
    measureText: (label) => ({ width: String(label).length * 6 })
  };
  const renderer = new PetCanvasRenderer({ context, petSize: 88 });

  const bounds = renderer.drawLocalUpdatePrompt({
    available: true,
    latestVersion: '2.0.126',
    installing: false,
    phase: 'available',
    percent: null
  }, 120, 180);
  renderer.drawLocalUpdatePrompt({
    available: true,
    latestVersion: '2.0.126',
    installing: true,
    phase: 'downloading',
    percent: 42
  }, 120, 180);
  renderer.drawLocalUpdatePrompt({
    available: true,
    latestVersion: '2.0.126',
    installing: true,
    phase: 'verifying',
    percent: 100
  }, 120, 180);
  renderer.drawLocalUpdatePrompt({
    available: true,
    latestVersion: '2.0.126',
    installing: true,
    phase: 'launching',
    percent: 100
  }, 120, 180);

  assert.deepEqual(labels, [
    '发现新版本 v2.0.126 · 点击更新',
    '正在下载更新 · 42%',
    '正在校验更新…',
    '正在启动安装…'
  ]);
  assert.equal(bounds.y, 84);
  assert.equal(bounds.height, 22);
  assert.equal(bounds.x + bounds.width / 2, 120);
  assert.equal(renderer.drawLocalUpdatePrompt({ latestVersion: '' }, 120, 180), null);
});

test('canvas renderer draws the active collision ellipse only in development mode', () => {
  const ellipses = [];
  const polygonPath = [];
  const calls = [];
  const context = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    beginPath: () => calls.push('begin'),
    ellipse: (...args) => ellipses.push(args),
    moveTo: (...args) => polygonPath.push(['move', ...args]),
    lineTo: (...args) => polygonPath.push(['line', ...args]),
    closePath: () => polygonPath.push(['close']),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    setLineDash: (value) => calls.push(['dash', value])
  };
  const renderer = new PetCanvasRenderer({ context });
  const shape = { x: 120, y: 90, radiusX: 38, radiusY: 42 };

  assert.equal(renderer.drawDevelopmentCollisionEllipse(shape, true), true);
  assert.deepEqual(ellipses, [[120, 90, 38, 42, 0, 0, Math.PI * 2]]);
  assert.equal(context.strokeStyle, '#00e5ff');
  assert.equal(context.lineWidth, 2);
  assert.deepEqual(calls, [
    'save',
    'begin',
    'fill',
    ['dash', [6, 4]],
    'stroke',
    'restore'
  ]);

  assert.equal(renderer.drawDevelopmentCollisionEllipse(shape, false), false);
  assert.equal(renderer.drawDevelopmentCollisionEllipse({ ...shape, radiusX: 0 }, true), false);
  assert.equal(ellipses.length, 1);

  assert.equal(renderer.drawDevelopmentCollisionShape({
    type: 'polygon',
    points: [{ x: 1, y: 2 }, { x: 5, y: 2 }, { x: 3, y: 6 }]
  }, true), true);
  assert.deepEqual(polygonPath, [
    ['move', 1, 2],
    ['line', 5, 2],
    ['line', 3, 6],
    ['close']
  ]);
});

test('canvas renderer draws sprite grid, anchor, and collider debug geometry', () => {
  const strokes = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    stroke: () => strokes.push(context.strokeStyle),
    fill: noop,
    arc: noop,
    ellipse: noop,
    setLineDash: noop
  };
  const renderer = new PetCanvasRenderer({ context });

  assert.equal(renderer.drawDevelopmentSpriteGeometry({
    grid: {
      points: [
        { x: 70, y: 60 },
        { x: 130, y: 60 },
        { x: 130, y: 100 },
        { x: 70, y: 100 }
      ],
      anchor: { x: 100, y: 98 }
    },
    collider: { x: 100, y: 82, radiusX: 20, radiusY: 12, rotation: 0 }
  }, true), true);
  assert.deepEqual(strokes, ['#ffd54f', '#ff5252', '#00e5ff']);
});

test('sprite debug palette is the shared source for world and management previews', () => {
  assert.deepEqual(DEBUG_SPRITE_COLORS, {
    grid: '#ffd54f',
    anchor: '#ff5252',
    collider: '#00e5ff',
    colliderFill: 'rgba(0, 229, 255, 0.1)'
  });
});

test('network scene presence waits for authority and desktop snapshots cannot steal presentation', () => {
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
  let active = { sceneId: 'default', sessionId: 'desktop-default' };
  const sameSession = (scene, value) =>
    scene?.sceneId !== 'default' &&
    scene?.sceneId === value.sceneId &&
    scene?.sessionId === value.sessionId;
  const system = new RemoteCharacterPresentationSystem({
    poseBuffer,
    defaultImage: {},
    defaultCollider: { radiusX: 40, radiusY: 40, offsetX: 0, offsetY: 0 },
    statePlaying: 'playing',
    basePoseForState: () => 'idle',
    targetForRemote: (remote) => {
      const useSceneTransform = remote.presentationMode === 'scene' &&
        sameSession(active, remote);
      return {
        x: useSceneTransform ? remote.sceneTransform.x : remote.space.u * 100,
        y: useSceneTransform ? remote.sceneTransform.y : remote.space.v * 100,
        vx: useSceneTransform ? remote.sceneTransform.vx : 0,
        vy: useSceneTransform ? remote.sceneTransform.vy : 0
      };
    },
    applyAsset: () => false,
    getActiveScene: () => active,
    isSameSceneSession: sameSession,
    isNetworkSyncedScene: (sceneId) => sceneId === 'runner',
    sceneRenderSize: (sceneId) => sceneId === 'runner'
      ? { width: 62, height: 68 }
      : null,
    now: () => 1000
  });
  const pose = {
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 1,
    sceneId: 'runner',
    sessionId: 'shared',
    scenePose: 'runner-ground',
    basePose: 'run',
    transform: {
      x: 80,
      y: 70,
      vx: 0,
      vy: 0,
      direction: 1,
      rotation: 0,
      width: 62,
      height: 68,
      opacity: 1
    }
  };

  assert.equal(system.receive({
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 0,
    state: 'idle',
    direction: 1,
    space: { u: 0.1, v: 0.2 }
  }), true);
  assert.equal(system.receivePose(pose), true);
  assert.equal(system.characters.get('pet-b').presentationMode, 'desktop');
  assert.equal(system.characters.get('pet-b').x, 10);
  active = { sceneId: 'runner', sessionId: 'shared' };
  system.sync();
  assert.equal(system.characters.get('pet-b').presentationMode, 'desktop');
  assert.equal(system.characters.get('pet-b').x, 10);
  assert.equal(system.visibleCharacters().has('pet-b'), false);

  assert.equal(system.receivePose({
    ...pose,
    seq: 2,
    transform: { ...pose.transform, x: 90, y: 60 }
  }), true);
  system.update(1 / 13);
  assert.equal(system.characters.get('pet-b').x, 10);
  assert.equal(system.characters.get('pet-b').y, 20);

  assert.equal(system.applyAuthorityFrame({
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTick: 24,
    localPetId: 'pet-a',
    actors: [{
      petId: 'pet-b',
      ownerId: 'user-b',
      ackClientSeq: 1,
      state: { version: 1, sceneTick: 24 },
      pose: {
        scenePose: 'runner-air',
        basePose: 'jump',
        transform: { ...pose.transform, x: 120, y: 48 },
        collider: { radiusX: 25, radiusY: 29, offsetX: 1, offsetY: 2 }
      }
    }]
  }), true);
  assert.equal(system.characters.get('pet-b').authoritySceneTick, 24);
  assert.equal(system.characters.get('pet-b').sceneTransform.x, 120);
  assert.equal(system.characters.get('pet-b').presentationMode, 'scene');
  assert.equal(system.characters.get('pet-b').renderWidth, 62);
  assert.equal(system.characters.get('pet-b').renderHeight, 68);
  assert.deepEqual(system.characters.get('pet-b').sceneCollider,
    { radiusX: 25, radiusY: 29, offsetX: 1, offsetY: 2 });
  assert.equal(system.receivePose({
    ...pose,
    seq: 3,
    transform: { ...pose.transform, x: 500, y: 500 }
  }), true);
  system.sync();
  assert.equal(system.characters.get('pet-b').sceneTransform.x, 120);

  system.characters.get('pet-b').assetHash = 'old-asset';
  assert.equal(system.receive({
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 4,
    state: 'idle',
    direction: 1,
    assetHash: 'new-asset',
    space: { u: 0.2, v: 0.3 }
  }), true);
  assert.equal(system.characters.get('pet-b').presentationMode, 'scene');
  assert.equal(system.characters.get('pet-b').sceneTransform.x, 120);
  assert.equal(system.characters.get('pet-b').statusLabel, '正在切换宠物…');
  assert.equal(system.characters.get('pet-b').statusExpiresAt, 16000);
  assert.equal(system.leaveSession('pet-b', 'runner', 'shared'), true);
  assert.equal(poses.has('pet-b'), false);
  assert.equal(system.characters.get('pet-b').presentationMode, 'desktop');
  assert.equal(system.characters.get('pet-b').sceneId, null);
  assert.equal(system.characters.get('pet-b').state, 'idle');
  system.sync();
  assert.equal(system.characters.get('pet-b').state, 'idle');
});

test('a local simulation visitor restores its cached desktop presence after leaving Runner', () => {
  let active = { sceneId: 'default', sessionId: 'desktop-default' };
  const system = createRemoteSystem();
  system.getActiveScene = () => active;
  system.targetForRemote = (remote) => active.sceneId === 'runner'
    ? {
        x: remote.sceneTransform.x,
        y: remote.sceneTransform.y,
        vx: remote.sceneTransform.vx,
        vy: remote.sceneTransform.vy
      }
    : {
        x: remote.space.u * 100,
        y: remote.space.v * 100,
        vx: 0,
        vy: 0
      };

  assert.equal(system.receive({
    petId: 'remote-runner-visitor',
    ownerId: 'remote-runner-visitor',
    displayName: '模拟访客',
    seq: 1,
    state: 'idle',
    direction: -1,
    space: { u: 0.68, v: 0.72 }
  }), true);
  assert.equal(system.characters.get('remote-runner-visitor').presentationMode, 'desktop');
  assert.equal(system.characters.get('remote-runner-visitor').x, 68);

  active = { sceneId: 'runner', sessionId: 'runner-local' };
  assert.equal(system.applyAuthorityFrame({
    sceneId: 'runner',
    sessionId: 'runner-local',
    sceneTick: 12,
    localPetId: 'local-pet',
    actors: [{
      petId: 'remote-runner-visitor',
      ownerId: 'remote-runner-visitor',
      state: { version: 1, sceneTick: 12 },
      pose: {
        scenePose: 'runner-ground',
        basePose: 'run',
        transform: {
          x: 900,
          y: 420,
          vx: 300,
          vy: 0,
          direction: 1,
          rotation: 0,
          opacity: 1
        }
      }
    }]
  }), true);
  assert.equal(system.characters.get('remote-runner-visitor').presentationMode, 'scene');
  assert.equal(system.characters.get('remote-runner-visitor').x, 900);

  active = { sceneId: 'default', sessionId: 'desktop-default' };
  system.sync();
  const restored = system.characters.get('remote-runner-visitor');
  assert.equal(restored.presentationMode, 'desktop');
  assert.equal(restored.sceneId, null);
  assert.equal(restored.sessionId, null);
  assert.equal(restored.state, 'idle');
  assert.equal(restored.x, 68);
  assert.equal(restored.y, 72);
});

test('remote motion samples interpolate at render time and cap extrapolation', () => {
  assert.equal(INTERPOLATION_DELAY_MS, 100);
  assert.equal(MAX_EXTRAPOLATION_MS, 100);
  const samples = [{
    receivedAt: 1000,
    space: { u: 0.1, v: 0.2, velocityU: 1, velocityV: -0.5 },
    transform: {
      x: 200,
      y: 400,
      vx: 400,
      vy: 200,
      rotation: Math.PI * 1.9,
      width: 60,
      height: 68,
      opacity: 0.4
    }
  }, {
    receivedAt: 1050,
    space: { u: 0.2, v: 0.3, velocityU: 1, velocityV: -0.5 },
    transform: {
      x: 400,
      y: 500,
      vx: 400,
      vy: 200,
      rotation: Math.PI * 0.1,
      width: 60,
      height: 68,
      opacity: 1
    }
  }];

  const between = sampleMotion(samples, 1025);
  assert.ok(Math.abs(between.space.u - 0.15) < 1e-10);
  assert.ok(Math.abs(between.transform.x - 300) < 1e-10);
  assert.ok(Math.abs(between.transform.rotation - Math.PI * 2) < 1e-10);
  assert.ok(Math.abs(between.transform.opacity - 0.7) < 1e-10);

  const extrapolated = sampleMotion(samples, 1250);
  assert.ok(Math.abs(extrapolated.space.u - 0.3) < 1e-10);
  assert.ok(Math.abs(extrapolated.transform.x - 440) < 1e-10);
});

test('non-network scenes use the latest owner pose without interpolation', () => {
  let now = 1000;
  const system = createRemoteSystem({ now: () => now });
  system.getActiveScene = () => ({ sceneId: 'photo-booth', sessionId: 'shared' });
  system.isSameSceneSession = (scene, value) =>
    scene.sceneId === value.sceneId && scene.sessionId === value.sessionId;
  system.isNetworkSyncedScene = () => false;
  system.sceneRenderSize = () => ({ width: 66, height: 68 });
  system.targetForRemote = (remote) => ({
    x: remote.sceneTransform.x,
    y: remote.sceneTransform.y,
    vx: remote.sceneTransform.vx,
    vy: remote.sceneTransform.vy
  });
  const pose = (seq, u) => ({
    petId: 'pet-b',
    ownerId: 'user-b',
    seq,
    sceneId: 'photo-booth',
    sessionId: 'shared',
    scenePose: 'ski-glide',
    basePose: 'run',
    transform: {
      x: u * 100,
      y: 50,
      vx: 100,
      vy: 0,
      direction: 1,
      rotation: 0,
      width: 66,
      height: 68,
      opacity: 1
    }
  });

  system.receivePose(pose(1, 0));
  now = 1050;
  system.receivePose(pose(2, 0.5));
  now = 1100;
  system.receivePose(pose(3, 1));
  now = 1125;
  system.update(1 / 60);
  assert.equal(system.characters.get('pet-b').x, 100);

  system.update(1 / 60);
  assert.equal(system.characters.get('pet-b').x, 100);
});

test('scene hit testing inherits collider rotation and scale from the sprite parent', () => {
  const system = createRemoteSystem();
  const remote = {
    petId: 'scene-pet',
    presentationMode: 'scene',
    x: 100,
    y: 100,
    renderWidth: 64,
    renderHeight: 96,
    sceneTransform: { rotation: Math.PI / 2, scaleX: 2, scaleY: 1 },
    sceneCollider: { radiusX: 20, radiusY: 5, offsetX: 10, offsetY: 0 }
  };
  const visible = new Map([[remote.petId, remote]]);

  assert.equal(system.hitTest(100, 155, 0, visible), remote);
  assert.equal(system.hitTest(135, 120, 0, visible), null);
});

test('remote asset failure ends the pending switch and ignores stale failures', () => {
  let now = 1000;
  const system = createRemoteSystem({ now: () => now });
  system.receive({
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 1,
    state: 'idle',
    direction: 1,
    space: { u: 0.2, v: 0.3 }
  });
  const remote = system.characters.get('pet-b');
  remote.assetHash = 'old-asset';
  remote.pendingAssetHash = 'new-asset';
  remote.statusLabel = '正在切换宠物…';
  remote.statusExpiresAt = 16000;

  assert.equal(system.failAsset('pet-b', 'stale-asset'), false);
  assert.equal(remote.pendingAssetHash, 'new-asset');
  assert.equal(system.failAsset('pet-b', 'new-asset'), true);
  assert.equal(remote.pendingAssetHash, null);
  assert.equal(remote.statusLabel, '新宠物素材加载失败');
  assert.equal(remote.statusExpiresAt, 3800);
});

test('remote asset progress replaces switching status with a live percentage', () => {
  const system = createRemoteSystem();
  system.receive({
    petId: 'pet-b',
    ownerId: 'user-b',
    seq: 1,
    state: 'idle',
    direction: 1,
    space: { u: 0.2, v: 0.3 }
  });
  const remote = system.characters.get('pet-b');

  assert.equal(system.updateAssetProgress('pet-b', 'new-asset', { percent: 37.6 }), true);
  assert.equal(remote.pendingAssetHash, 'new-asset');
  assert.equal(remote.statusLabel, '正在下载 38%');
  assert.equal(remote.statusExpiresAt, null);
  assert.equal(system.updateAssetProgress('pet-b', 'stale-asset', { percent: 50 }), false);
  assert.equal(remote.statusLabel, '正在下载 38%');
});

test('initial remote asset completion clears a delayed switching status', () => {
  const remote = {
    assetHash: null,
    statusLabel: '正在切换宠物…',
    statusExpiresAt: null
  };

  completeRemoteAssetStatus(remote, {
    changedExistingAsset: false,
    skinName: '橘团',
    now: 1000
  });
  assert.equal(remote.statusLabel, null);
  assert.equal(remote.statusExpiresAt, null);

  remote.statusLabel = '正在切换宠物…';
  failRemoteAssetStatus(remote, { changedExistingAsset: false, now: 2000 });
  assert.equal(remote.statusLabel, '新宠物素材加载失败');
  assert.equal(remote.statusExpiresAt, 4800);
});

test('existing remote asset completion keeps the short switched confirmation', () => {
  const remote = {
    assetHash: 'old-asset',
    statusLabel: '正在切换宠物…',
    statusExpiresAt: null
  };

  completeRemoteAssetStatus(remote, {
    changedExistingAsset: true,
    skinName: '烟花兔',
    now: 1000
  });
  assert.equal(remote.statusLabel, '已切换为 烟花兔');
  assert.equal(remote.statusExpiresAt, 3800);
});

test('remote pet switch status is drawn above the player and stacks with playing status', () => {
  const labels = [];
  const badgeYs = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    beginPath: noop,
    roundRect: (_x, y) => badgeYs.push(y + 11),
    fill: noop,
    fillText: (label) => labels.push(label),
    measureText: () => ({ width: 80 }),
    drawImage: noop
  };
  const renderer = new PetCanvasRenderer({
    context,
    petSize: 88,
    states: {
      WALK_LEFT: 'walk-left',
      WALK_RIGHT: 'walk-right',
      PUNCHED_LEFT: 'punched-left',
      PUNCHED_RIGHT: 'punched-right',
      HEART: 'heart',
      PLAYING: 'playing'
    },
    stateLabels: { playing: '游玩中' },
    airborneStates: new Set(),
    frameFromAnimation: () => ({ width: 88, height: 88 }),
    basePoseForState: () => 'idle',
    getActiveScene: () => ({ sceneId: 'default', sessionId: 'desktop-default' }),
    isSameSceneSession: () => false,
    sceneLabelForId: () => '跳跃模式'
  });
  const now = performance.now();

  renderer.drawRemoteCharacters(new Map([['pet-b', {
    displayName: 'Beta',
    x: 100,
    y: 120,
    state: 'playing',
    sceneId: 'runner',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: null,
    basePose: 'idle',
    presentationMode: 'desktop',
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: now,
    statusLabel: '正在切换宠物…',
    statusExpiresAt: null
  }]]), now);

  assert.deepEqual(labels, ['Beta', '正在切换宠物…', '正在玩：跳跃模式']);
  assert.equal(badgeYs[1] - badgeYs[2], 26);
});

test('remote pets use their orange placeholder instead of the local animation fallback', () => {
  const placeholder = { width: 192, height: 208 };
  const drawCalls = [];
  let receivedFallback = null;
  const noop = () => {};
  const renderer = new PetCanvasRenderer({
    context: {
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      beginPath: noop,
      roundRect: noop,
      fill: noop,
      fillText: noop,
      measureText: () => ({ width: 20 }),
      drawImage: (...args) => drawCalls.push(args)
    },
    petSize: 88,
    states: {
      WALK_LEFT: 'walk-left',
      WALK_RIGHT: 'walk-right',
      PUNCHED_LEFT: 'punched-left',
      PUNCHED_RIGHT: 'punched-right',
      HEART: 'heart',
      PLAYING: 'playing'
    },
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: (_animations, _name, _elapsed, _direction, fallback) => {
      receivedFallback = fallback;
      return fallback;
    },
    basePoseForState: () => 'idle',
    getActiveScene: () => ({ sceneId: 'default', sessionId: 'desktop-default' }),
    isSameSceneSession: () => false,
    sceneLabelForId: () => ''
  });
  const now = performance.now();
  renderer.drawRemoteCharacters(new Map([['pet-placeholder', {
    displayName: 'Loading',
    x: 80,
    y: 90,
    state: 'idle',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: null,
    presentationMode: 'desktop',
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: now,
    image: placeholder,
    statusLabel: null,
    statusExpiresAt: null
  }]]), now);

  assert.equal(receivedFallback, placeholder);
  assert.equal(drawCalls[0][0], placeholder);
});

test('remote scene pets use the active scene render dimensions', () => {
  const drawCalls = [];
  const accessories = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    beginPath: noop,
    roundRect: noop,
    fill: noop,
    fillText: noop,
    measureText: () => ({ width: 20 }),
    drawImage: (...args) => drawCalls.push(args)
  };
  const renderer = new PetCanvasRenderer({
    context,
    petSize: 88,
    states: {
      WALK_LEFT: 'walk-left',
      WALK_RIGHT: 'walk-right',
      PUNCHED_LEFT: 'punched-left',
      PUNCHED_RIGHT: 'punched-right',
      HEART: 'heart',
      PLAYING: 'playing'
    },
    stateLabels: { playing: '游玩中' },
    airborneStates: new Set(),
    frameFromAnimation: () => ({ width: 192, height: 208 }),
    basePoseForState: () => 'idle',
    getActiveScene: () => ({ sceneId: 'runner', sessionId: 'shared' }),
    isSameSceneSession: () => true,
    drawSceneAccessory: (_context, remote) => accessories.push(remote.petId)
  });
  renderer.drawRemoteCharacters(new Map([['pet-b', {
    petId: 'pet-b',
    displayName: 'Beta',
    x: 100,
    y: 120,
    state: 'playing',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: 0,
    basePose: 'walk',
    presentationMode: 'scene',
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: performance.now(),
    renderWidth: 62,
    renderHeight: 68
  }]]), performance.now());

  assert.equal(drawCalls.length, 1);
  assert.deepEqual(accessories, ['pet-b']);
  assert.deepEqual(drawCalls[0].slice(1), [-31, -(198 / 208) * 68, 62, 68]);
});

test('remote scene pets do not add desktop bob to authoritative world coordinates', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'pet-canvas-renderer.js'),
    'utf8'
  );
  assert.match(source, /const bob = scenePresentation\s*\? 0/);
  assert.match(source, /centerY: remote\.y \+ bob/);
});

test('remote sprite debug descriptors reuse the rendered sprite transform and collider', () => {
  const noop = () => {};
  const renderer = new PetCanvasRenderer({
    context: {
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      drawImage: noop
    },
    petSize: 128,
    states: {},
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: (_animations, _name, _elapsed, _direction, image) => image,
    basePoseForState: () => 'idle',
    getActiveScene: () => ({ sceneId: 'runner', sessionId: 'shared' }),
    isSameSceneSession: () => true
  });
  renderer.drawBadge = noop;
  const remote = {
    petId: 'pet-b',
    x: 100,
    y: 120,
    state: 'playing',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: 0,
    presentationMode: 'scene',
    sceneTransform: { scaleX: 2, scaleY: 0.5 },
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: 0,
    renderWidth: 64,
    renderHeight: 96,
    spriteGrid: { width: 192, height: 208, anchor: { x: 0.25, y: 0.75 } },
    activeCollider: { type: 'ellipse', radiusX: 7, radiusY: 9 },
    sceneCollider: { type: 'ellipse', radiusX: 32, radiusY: 24, offsetX: 8, offsetY: -4 },
    image: { width: 192, height: 208 }
  };
  const remoteCharacters = new Map([['pet-b', remote]]);

  renderer.drawRemoteCharacters(remoteCharacters, 1000);

  const descriptors = renderer.remoteCharacterDebugDescriptors(remoteCharacters);
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].spriteNode, remote.debugSpriteDescriptor.spriteNode);
  assert.equal(descriptors[0].collider, remote.sceneCollider);
  const geometry = debugGeometryFromSprite(descriptors[0]);
  assert.deepEqual(geometry.grid.anchor, { x: 68, y: 132 });
  assert.deepEqual(geometry.collider, {
    type: 'ellipse',
    x: 116,
    y: 118,
    radiusX: 64,
    radiusY: 12,
    rotation: 0
  });
  assert.deepEqual(descriptors[0].transform, {
    x: 100,
    y: 120,
    width: 64,
    height: 96,
    rotation: 0,
    scaleX: 1,
    scaleY: 0.375
  });
});

test('renderer includes drawn remote sprites in the development sprite overlay', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer.js'),
    'utf8'
  );
  assert.match(
    source,
    /remoteCharacterDebugDescriptors\(\s*remoteCharacterSystem\.visibleCharacters\(\)\s*\)/
  );
  assert.doesNotMatch(source, /remoteCharacterDebugDescriptors\(remoteCharacters\)/);
  assert.match(source, /\[descriptor, \.\.\.remoteSprites\]/);
});

test('game scenes draw only remote pets from the active scene session', () => {
  const drawnPets = [];
  const noop = () => {};
  const activeScene = { sceneId: 'runner', sessionId: 'shared' };
  const renderer = new PetCanvasRenderer({
    context: {
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      drawImage: (image) => drawnPets.push(image.petId)
    },
    petSize: 88,
    states: {},
    stateLabels: {},
    airborneStates: new Set(),
    frameFromAnimation: (_animations, _name, _elapsed, _direction, image) => image,
    basePoseForState: () => 'idle',
    getActiveScene: () => activeScene,
    isSameSceneSession: (scene, remote) =>
      scene.sceneId === remote.sceneId && scene.sessionId === remote.sessionId
  });
  renderer.drawBadge = noop;
  const remote = (petId, overrides = {}) => ({
    petId,
    displayName: petId,
    x: 100,
    y: 120,
    state: 'playing',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: 0,
    presentationMode: 'scene',
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTransform: {},
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: 0,
    renderWidth: 62,
    renderHeight: 68,
    image: { petId, width: 192, height: 208 },
    ...overrides
  });

  renderer.drawRemoteCharacters(new Map([
    ['same-session', remote('same-session')],
    ['desktop', remote('desktop', { presentationMode: 'desktop' })],
    ['other-game', remote('other-game', { sceneId: 'ski-adventure' })],
    ['other-session', remote('other-session', { sessionId: 'another' })]
  ]), 1000);

  assert.deepEqual(drawnPets, ['same-session']);
});

test('remote playing badge names the advertised game', () => {
  const labels = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    beginPath: noop,
    roundRect: noop,
    fill: noop,
    fillText: (label) => labels.push(label),
    measureText: () => ({ width: 80 }),
    drawImage: noop
  };
  const renderer = new PetCanvasRenderer({
    context,
    petSize: 88,
    states: {
      WALK_LEFT: 'walk-left',
      WALK_RIGHT: 'walk-right',
      PUNCHED_LEFT: 'punched-left',
      PUNCHED_RIGHT: 'punched-right',
      HEART: 'heart',
      PLAYING: 'playing'
    },
    stateLabels: { playing: '游玩中' },
    airborneStates: new Set(),
    frameFromAnimation: () => ({ width: 88, height: 88 }),
    basePoseForState: () => 'idle',
    getActiveScene: () => ({ sceneId: 'default', sessionId: 'desktop-default' }),
    isSameSceneSession: () => false,
    sceneLabelForId: (sceneId) => sceneId === 'runner' ? '跳跃模式' : null
  });

  renderer.drawRemoteCharacters(new Map([['pet-b', {
    petId: 'pet-b',
    displayName: 'Beta',
    x: 100,
    y: 120,
    state: 'playing',
    sceneId: 'runner',
    sessionId: 'shared',
    direction: 1,
    hit: 0,
    opacity: 1,
    publicRotation: null,
    basePose: 'idle',
    presentationMode: 'desktop',
    animations: new Map(),
    animationElapsedOffset: 0,
    animationStartedAt: performance.now()
  }]]), performance.now());

  assert.deepEqual(labels, ['Beta', '正在玩：跳跃模式']);
});
