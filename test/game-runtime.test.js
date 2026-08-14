const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  GameModeRuntime,
  GameRegistry,
  RemoteScenePoseBuffer,
  SceneCoordinateSystem,
  SceneAvatarBinding,
  ScenePetRegistry,
  blinkOpacity,
  isSameSceneSession,
  normalizeSceneInput
} = require('../src/engine/game/runtime');
const GamePhysics = require('../src/engine/game/physics');
const {
  PlayerState: RunnerPlayerState,
  RunnerGame,
  actorLaneOffset,
  playerVisualRotation,
  runnerChunkObstacles,
  runnerObstaclesForRange,
  RUNNER_CHUNK_WIDTH,
  RESPAWN_CAMERA_HOLD_SECONDS,
  RESPAWN_CAMERA_MOVE_SECONDS,
  HIT_RECOVERY_SECONDS,
  seededRandom
} = require('../src/game/runner');
const {
  GameState: SkiGameState,
  SkiAdventureGame,
  drawSkiBoard,
  skiMountLayout,
  terrainNoise
} = require('../src/game/ski-adventure');

test('network mock visitor reuses the production RunnerGame actor', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'mock-client.js'),
    'utf8'
  );
  assert.match(source, /const \{ RunnerGame \} = require\('\.\.\/src\/game\/runner'\)/);
  assert.match(source, /runnerGame = createRunnerGame\(\)/);
  assert.match(source, /runnerGame\.releaseSceneGrabAfterPublish\(\)/);
  assert.doesNotMatch(source, /runnerPoint|runnerGrab/);
});

function localInput(game, control, phase = 'trigger') {
  return game.handleInput(
    { control, phase },
    { source: 'local', petId: 'local' }
  );
}

function scenePose(game) {
  return game.sceneAvatar.snapshot();
}

test('game modules instantiate with their own physics fallback', () => {
  childProcess.execFileSync(process.execPath, ['-e', `
    const { RunnerGame } = require('./src/game/runner');
    const { SkiAdventureGame } = require('./src/game/ski-adventure');
    const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
    new RunnerGame({ seed: 1, sessionId: 'runner-fallback', viewport }).start();
    new SkiAdventureGame({ seed: 1, sessionId: 'ski-fallback', viewport }).start();
  `], {
    cwd: path.join(__dirname, '..'),
    stdio: 'pipe'
  });
});

test('registry creates isolated game implementations', () => {
  const registry = new GameRegistry();
  registry.register('test-game', (options) => ({ options }));
  assert.equal(registry.has('test-game'), true);
  assert.equal(registry.create('test-game', { value: 7 }).options.value, 7);
  assert.throws(() => registry.register('test-game', () => ({})), /already registered/);
});

test('scene avatar binding derives the public pose from a local entity', () => {
  const player = {
    x: 40,
    y: 70,
    vx: 12,
    vy: -30,
    width: 60,
    height: 80,
    rotation: 0.25
  };
  const avatar = new SceneAvatarBinding({
    entity: player,
    scenePose: () => 'test-jump',
    basePose: () => 'jump',
    opacity: () => blinkOpacity(0.2)
  });

  assert.deepEqual(avatar.snapshot(), {
    scenePose: 'test-jump',
    basePose: 'jump',
    transform: {
      x: 70,
      y: 110,
      vx: 12,
      vy: -30,
      rotation: 0.25,
      direction: 1,
      width: 60,
      height: 80,
      opacity: 0.38
    },
    collider: {
      radiusX: 30,
      radiusY: 40,
      offsetX: 0,
      offsetY: 0
    }
  });
});

test('runtime calls an optional scene collision hook without knowing its physics engine', () => {
  const calls = [];
  const registry = new GameRegistry();
  registry.register('freeform-scene', () => ({
    resolveActorCollisions(context) {
      calls.push(context);
      return [{ kind: 'custom-contact' }];
    }
  }));
  registry.register('no-physics-scene', () => ({}));
  const runtime = new GameModeRuntime({ registry });
  runtime.start('freeform-scene', { announce: false, sessionId: 'freeform-session' });
  const localEntity = { id: 'local' };
  const candidates = new Map([['other', { id: 'other' }]]);

  assert.deepEqual(runtime.resolveActorCollisions(localEntity, candidates, { speed: 12 }), [
    { kind: 'custom-contact' }
  ]);
  assert.equal(calls[0].localEntity, localEntity);
  assert.equal(calls[0].candidates, candidates);
  assert.equal(calls[0].speed, 12);
  assert.equal(calls[0].gameId, 'freeform-scene');
  assert.equal(calls[0].sessionId, 'freeform-session');

  runtime.start('no-physics-scene', { announce: false });
  assert.deepEqual(runtime.resolveActorCollisions(localEntity, candidates), []);
});

test('scene runtime delegates network transforms to the active coordinate system', () => {
  const coordinates = new SceneCoordinateSystem({
    encodePosition: (transform) => ({
      x: transform.x - 1000,
      y: transform.y - 200,
      vx: transform.vx,
      vy: transform.vy
    }),
    decodePosition: (transform) => ({
      x: transform.x + 1000,
      y: transform.y + 200,
      vx: transform.vx,
      vy: transform.vy
    })
  });
  const registry = new GameRegistry();
  registry.register('coordinate-test', () => ({
    coordinates,
    publicPose: () => ({
      scenePose: 'test-run',
      basePose: 'run',
      transform: {
        x: 1450,
        y: 320,
        vx: 80,
        vy: -20,
        rotation: 0.1,
        direction: 1,
        width: 60,
        height: 68,
        opacity: 1
      }
    })
  }));
  const runtime = new GameModeRuntime({ registry, makeSessionId: () => 'coordinate-session' });
  runtime.start('coordinate-test', { announce: false });

  const networkPose = runtime.publicNetworkPose();
  assert.equal(networkPose.transform.x, 450);
  assert.equal(networkPose.transform.y, 120);
  assert.deepEqual(runtime.decodeRemoteTransform(networkPose), {
    ...networkPose.transform,
    x: 1450,
    y: 320,
    vx: 80,
    vy: -20
  });
});

test('runner and ski publish scene poses in world coordinates', () => {
  const viewport = () => ({ x: 1000, y: 200, width: 1200, height: 800 });
  const runner = new RunnerGame({ seed: 1, sessionId: 'runner-space', viewport });
  runner.start();
  const runnerPose = runner.sceneAvatar.snapshot();
  const runnerNetwork = runner.coordinates.encode(runnerPose.transform);
  assert.equal(runnerNetwork.x, runnerPose.transform.x);
  assert.equal(runnerNetwork.y, runnerPose.transform.y);
  assert.equal(runner.coordinates.decode(runnerNetwork).x, runnerPose.transform.x);

  const ski = new SkiAdventureGame({ seed: 1, sessionId: 'ski-space', viewport });
  ski.start();
  ski.player.x = 230000;
  const skiPose = ski.sceneAvatar.snapshot();
  const skiNetwork = ski.coordinates.encode(skiPose.transform);
  assert.equal(skiNetwork.x, 230000 + ski.player.width / 2);
  assert.equal(ski.coordinates.decode(skiNetwork).x, skiNetwork.x);
});

test('ski adventure exposes the same locally derived board for remote pets', () => {
  const shapes = [];
  const noop = () => {};
  const context = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    beginPath: noop,
    roundRect: (...args) => shapes.push(args),
    fill: noop
  };
  drawSkiBoard(context, { playerWidth: 66, playerHeight: 68 });
  assert.deepEqual(shapes[0], [-36, -4, 72, 8, 4]);
  assert.equal(shapes.length, 3);
});

test('ski rideable artwork draws every mount pose', () => {
  const ops = [];
  const record = (name) => () => ops.push(name);
  const context = {
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    scale: record('scale'),
    rotate: record('rotate'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    ellipse: record('ellipse'),
    arc: record('arc'),
    roundRect: record('roundRect'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    fill: record('fill'),
    stroke: record('stroke')
  };
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-artwork',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });

  game.drawPenguin(context, 0, 0, 1, { phase: 1, speedRatio: 0.5, pose: 'mount' });
  game.drawSledBody(context, 0, 0, 1, { phase: 1, speedRatio: 0.5 });
  game.drawYeti(context, 0, 0, 1, 'standing', { phase: 1, speedRatio: 0.5 });
  game.drawYeti(context, 0, 0, 1, 'seated', { phase: 1, speedRatio: 0.5 });
  game.drawYeti(context, 0, 0, 1, 'sliding', { phase: 1, speedRatio: 0.5 });
  game.mount = { type: 'sled', passengers: ['penguin', 'yeti'] };
  game.drawRideMount(context);

  assert.ok(ops.includes('roundRect'));
  assert.ok(ops.includes('ellipse'));
  assert.ok(ops.includes('quadraticCurveTo'));
});

test('ski sled single-passenger slot stays clear of the player center', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-sled-slot',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });

  const singlePenguin = game.sledPassengerSlot(['penguin'], 0, 'penguin');
  const singleYeti = game.sledPassengerSlot(['yeti'], 0, 'yeti');
  const leftPair = game.sledPassengerSlot(['penguin', 'yeti'], 0, 'penguin');
  const rightPair = game.sledPassengerSlot(['penguin', 'yeti'], 1, 'yeti');

  assert.ok(singlePenguin.x < -48);
  assert.ok(singleYeti.x < -48);
  assert.ok(singlePenguin.scale < 0.38);
  assert.ok(singleYeti.scale < 0.32);
  assert.ok(leftPair.x < -50);
  assert.ok(rightPair.x > 50);
});

test('ski mount layout keeps passengers behind the pet visual', () => {
  const playerHalfWidth = 33;
  const playerBottom = (layout) => 34 + layout.player.y;
  const penguinTop = (layout, passenger) => layout.group.y + passenger.y - 42 * passenger.scale;
  const seatedYetiTop = (layout, passenger) => layout.group.y + passenger.y - 44 * passenger.scale;

  const singlePenguin = skiMountLayout(
    { type: 'sled', passengers: ['penguin'] },
    { phase: 1, speedRatio: 0.4, grounded: true }
  );
  assert.equal(singlePenguin.root.kind, 'sled');
  assert.ok(singlePenguin.player.y <= -18);
  assert.ok(singlePenguin.passengers[0].x + 34 * singlePenguin.passengers[0].scale < -playerHalfWidth);
  assert.ok(penguinTop(singlePenguin, singlePenguin.passengers[0]) > playerBottom(singlePenguin));

  const singleYeti = skiMountLayout(
    { type: 'sled', passengers: ['yeti'] },
    { phase: 1, speedRatio: 0.4, grounded: true }
  );
  assert.ok(singleYeti.passengers[0].x + 38 * singleYeti.passengers[0].scale < -playerHalfWidth);
  assert.ok(seatedYetiTop(singleYeti, singleYeti.passengers[0]) > playerBottom(singleYeti));

  const mixedPair = skiMountLayout(
    { type: 'sled', passengers: ['penguin', 'yeti'] },
    { phase: 1, speedRatio: 0.4, grounded: true }
  );
  assert.equal(mixedPair.passengers.length, 2);
  assert.ok(mixedPair.passengers[0].x < -60);
  assert.ok(mixedPair.passengers[1].x > 60);

  const standingYeti = skiMountLayout({ type: 'yeti', form: 'standing' });
  const slidingYeti = skiMountLayout({ type: 'yeti', form: 'sliding', passenger: 'penguin' });
  assert.ok(standingYeti.player.y < slidingYeti.player.y);
  assert.equal(slidingYeti.passengers[0].kind, 'penguin');
});

test('runtime emits ordered session and input events', () => {
  const events = [];
  const inputs = [];
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    handleInput(input) {
      inputs.push(input);
      return true;
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    makeSessionId: () => 'session-test',
    publish: (event) => events.push(event)
  });

  runtime.start('test-game', { seed: 42 });
  runtime.input({ control: 'jump', phase: 'trigger' });

  assert.deepEqual(events.map((event) => event.kind), ['session.start', 'input']);
  assert.deepEqual(events.map((event) => event.seq), [1, 2]);
  assert.equal(events[0].sessionId, 'session-test');
  assert.deepEqual(events[1].payload, {
    control: 'jump',
    phase: 'trigger',
    clientSeq: 1,
    targetTick: 2,
    authorityPetId: 'local',
    authorityEpoch: 1
  });
  assert.deepEqual(inputs, [{ control: 'jump', phase: 'trigger' }]);
});

test('remote scene poses stay buffered until the local pet joins the same session', () => {
  const poses = new RemoteScenePoseBuffer();
  const pose = {
    petId: 'remote-pet',
    sceneId: 'ski-adventure',
    sessionId: 'shared-slope',
    seq: 4
  };

  assert.equal(poses.update(pose), true);
  assert.equal(isSameSceneSession({
    gameId: 'default',
    sessionId: 'desktop-default'
  }, pose), false);
  assert.deepEqual(poses.matching({
    gameId: 'default',
    sessionId: 'desktop-default'
  }), []);
  assert.deepEqual(poses.matching({
    gameId: 'ski-adventure',
    sessionId: 'shared-slope'
  }), [pose]);
});

test('remote scene pose buffer rejects stale poses and clears ended sessions', () => {
  const poses = new RemoteScenePoseBuffer();
  assert.equal(poses.update({
    petId: 'remote-pet',
    sceneId: 'runner',
    sessionId: 'shared-run',
    seq: 5
  }), true);
  assert.equal(poses.update({
    petId: 'remote-pet',
    sceneId: 'runner',
    sessionId: 'shared-run',
    seq: 4
  }), false);

  poses.clearSession('runner', 'shared-run');
  assert.deepEqual(poses.matching({
    gameId: 'runner',
    sessionId: 'shared-run'
  }), []);
});

test('remote scene pose buffer exposes the latest pose independently of scene matching', () => {
  const poses = new RemoteScenePoseBuffer();
  const pose = {
    petId: 'remote-pet',
    sceneId: 'runner',
    sessionId: 'shared-run',
    seq: 1
  };
  assert.equal(poses.update(pose), true);
  assert.equal(poses.get('remote-pet'), pose);
  assert.deepEqual(poses.all(), [pose]);
});

test('runtime joins a remote session with the advertised seed and session id', () => {
  const events = [];
  let createdOptions = null;
  const registry = new GameRegistry();
  registry.register('runner', (options) => {
    createdOptions = options;
    return {};
  });
  const runtime = new GameModeRuntime({
    registry,
    publish: (event) => events.push(event)
  });
  const joined = runtime.join({
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: {
      seed: 71642,
      fixedHz: 120,
      rules: {},
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  });

  assert.equal(joined, true);
  assert.equal(runtime.active.gameId, 'runner');
  assert.equal(runtime.active.sessionId, 'shared-runner');
  assert.equal(createdOptions.seed, 71642);
  assert.deepEqual(events.map((event) => event.kind), ['session.join']);
});

test('runtime restores newer authority checkpoints and rejects stale ticks', () => {
  const applied = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({
    sceneTick: 0,
    coordinates: new SceneCoordinateSystem(),
    applySceneState(snapshot) {
      applied.push(snapshot.sceneTick);
      this.sceneTick = snapshot.sceneTick;
      return true;
    },
    applyActorState: () => true
  }));
  const runtime = new GameModeRuntime({ registry });
  const startEvent = {
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: {
      seed: 71642,
      fixedHz: 120,
      rules: {},
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  };
  runtime.join(startEvent);
  const checkpoint = (sceneTick, seq) => ({
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq,
    kind: 'checkpoint',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: {
      authorityPetId: 'host-pet',
      authorityEpoch: 1,
      checkpointVersion: 1,
      sceneTick,
      world: { sceneTick },
      actors: [{
        petId: 'local',
        ownerId: 'local-owner',
        ackClientSeq: 0,
        state: { version: 1, sceneTick },
        pose: { scenePose: 'run', basePose: 'run', transform: { x: 0 } }
      }]
    }
  });

  assert.equal(runtime.receive(checkpoint(480, 2)), true);
  assert.equal(runtime.receive(checkpoint(479, 3)), false);
  assert.equal(runtime.receive(checkpoint(480, 4)), true);
  assert.equal(runtime.receive(checkpoint(600, 5)), true);
  assert.deepEqual(applied, [480, 480, 600]);
});

test('scene authority publishes checkpoints and state frames', () => {
  const events = [];
  const localFrames = [];
  let sceneTick = 12;
  let publishedGrabReleases = 0;
  const registry = new GameRegistry();
  registry.register('runner', () => ({
    sceneTick,
    coordinates: new SceneCoordinateSystem(),
    publicPose: () => ({
      scenePose: 'run',
      basePose: 'run',
      transform: { x: 1, y: 2, width: 10, height: 12 }
    }),
    exportActorState() {
      return { version: 1, sceneTick: this.sceneTick };
    },
    exportSceneState: () => ({ version: 1, sceneTick }),
    releaseSceneGrabAfterPublish() {
      publishedGrabReleases += 1;
    },
    update() {
      sceneTick += 1;
      this.sceneTick = sceneTick;
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    makeSessionId: () => 'host-session',
    publish: (event) => events.push(event),
    onAuthorityFrame: (frame) => localFrames.push(frame),
    authorityFrameIntervalSeconds: 0.2,
    checkpointIntervalSeconds: 0.2
  });
  runtime.start('runner', { seed: 1 });

  assert.deepEqual(events.map((event) => event.kind), ['session.start', 'checkpoint']);
  assert.equal(events.at(-1).payload.authorityPetId, 'local');
  assert.equal(events.at(-1).payload.sceneTick, 12);
  assert.equal(publishedGrabReleases, 1);
  assert.equal(runtime.active.latestSceneTick, 12);
  runtime.update(0.2);
  assert.deepEqual(events.slice(-2).map((event) => event.kind), [
    'authority.frame',
    'checkpoint'
  ]);
  assert.equal(events.at(-1).payload.sceneTick, 13);
  assert.equal(publishedGrabReleases, 3);
  assert.equal(runtime.active.latestSceneTick, 13);
  assert.equal(localFrames.length, 4);
  const localFrameCountBeforeEcho = localFrames.length;
  const echoedFrame = events.find((event) => event.kind === 'authority.frame');
  assert.equal(runtime.receive({
    ...echoedFrame,
    actorPetId: 'local',
    actorOwnerId: 'local-owner'
  }), false);
  assert.equal(localFrames.length, localFrameCountBeforeEcho);
});

test('runtime converges an already-started game to the advertised session', () => {
  const events = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({}));
  const runtime = new GameModeRuntime({
    registry,
    publish: (event) => events.push(event),
    makeSessionId: () => 'local-runner'
  });
  runtime.start('runner');

  assert.equal(runtime.join({
    gameId: 'runner',
    sessionId: 'canonical-runner',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'remote-pet',
    actorOwnerId: 'remote-owner',
    payload: {
      seed: 42,
      fixedHz: 120,
      rules: {},
      authorityPetId: 'remote-pet',
      authorityEpoch: 1
    }
  }), true);
  assert.equal(runtime.active.sessionId, 'canonical-runner');
  assert.deepEqual(events.map((event) => event.kind), [
    'session.start',
    'session.end',
    'session.join'
  ]);
  assert.equal(events[1].payload.reason, 'replaced');
});

test('every participant announces its own scene exit to the server', () => {
  const events = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({}));
  const runtime = new GameModeRuntime({
    registry,
    publish: (event) => events.push(event)
  });
  runtime.join({
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: {
      seed: 42,
      fixedHz: 120,
      rules: {},
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  });
  runtime.stop('user-exit');

  assert.deepEqual(events.map((event) => event.kind), [
    'session.join',
    'session.end'
  ]);
});

test('a closed remote session releases the active game without echoing a leave event', () => {
  const events = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({ stop() {} }));
  const runtime = new GameModeRuntime({
    registry,
    publish: (event) => events.push(event),
    makeSessionId: () => 'shared-runner'
  });
  runtime.start('runner', { announce: false, sessionId: 'shared-runner' });

  assert.equal(runtime.receive({
    gameId: 'runner',
    sessionId: 'shared-runner',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    seq: 1,
    kind: 'session.end',
    payload: { sessionClosed: true, reason: 'host-left' }
  }), true);
  assert.equal(runtime.active, null);
  assert.deepEqual(events, []);
});

test('scene inputs accept only structured controls', () => {
  assert.deepEqual(normalizeSceneInput({
    control: 'aim',
    phase: 'change',
    value: 0.75,
    data: { axis: 'x' }
  }), {
    control: 'aim',
    phase: 'change',
    value: 0.75,
    data: { axis: 'x' }
  });
  assert.throws(() => normalizeSceneInput('move-left-start'), /structured object/);
  assert.throws(() => normalizeSceneInput({ control: 'jump' }), /Invalid input phase/);
  assert.throws(() => normalizeSceneInput({ control: '../bad' }), /Invalid scene control/);
  assert.throws(() => normalizeSceneInput({
    control: 'pet-grab',
    phase: 'start',
    targetPetId: ''
  }), /targetPetId/);
});

test('scene pet registry tracks held controls by petId', () => {
  const pets = new ScenePetRegistry();
  pets.applyInput('pet-a', {
    control: 'move-left',
    phase: 'start'
  }, { ownerId: 'owner-a' });
  assert.equal(pets.get('pet-a').controls.has('move-left'), true);
  pets.applyInput('pet-a', {
    control: 'move-left',
    phase: 'stop'
  });
  assert.equal(pets.get('pet-a').controls.has('move-left'), false);
});

test('game physics arcade body advances deterministically under gravity', () => {
  const body = new GamePhysics.ArcadeBody({
    gravity: 1200,
    x: 10,
    y: 20,
    width: 40,
    height: 30
  });
  body.setVelocity(0, -300);
  for (let index = 0; index < 30; index += 1) body.step(1 / 120);
  const position = body.topLeft();
  const velocity = body.velocity();

  assert.equal(position.x, 10);
  assert.ok(position.y < 20);
  assert.ok(velocity.vy > -20 && velocity.vy < 20);
});

test('game physics detects rotated rectangle obstacle overlaps', () => {
  assert.equal(GamePhysics.rectanglesOverlap(
    { x: 100, y: 100, width: 60, height: 60 },
    { x: 140, y: 120, width: 80, height: 28 },
    { rotationB: Math.PI / 7 }
  ), true);
  assert.equal(GamePhysics.rectanglesOverlap(
    { x: 100, y: 100, width: 60, height: 60 },
    { x: 260, y: 120, width: 80, height: 28 },
    { rotationB: Math.PI / 7 }
  ), false);
});

test('scene authority queues remote input on the actor replica', () => {
  const received = [];
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    sceneTick: 0,
    coordinates: new SceneCoordinateSystem(),
    exportSceneState: () => ({ version: 1, sceneTick: 0 }),
    applySceneState: () => true,
    applyActorState: () => true,
    queueAuthorityInput(input, targetTick, context) {
      received.push({ input, targetTick, context });
      return true;
    }
  }));
  const runtime = new GameModeRuntime({ registry, localPetId: 'host-pet' });
  runtime.start('test-game', {
    sessionId: 'shared',
    seed: 1,
    announce: false
  });
  runtime.active.participants.add('remote-pet');
  assert.equal(runtime.receive({
    gameId: 'test-game',
    sessionId: 'shared',
    actorPetId: 'remote-pet',
    actorOwnerId: 'remote-owner',
    kind: 'input',
    seq: 1,
    payload: {
      control: 'jump',
      phase: 'trigger',
      clientSeq: 1,
      targetTick: 4,
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  }), true);
  assert.deepEqual(received[0], {
    input: { control: 'jump', phase: 'trigger' },
    targetTick: 4,
    context: {
      petId: 'remote-pet',
      sourcePetId: 'remote-pet',
      ownerId: 'remote-owner',
      clientSeq: 1
    }
  });
  assert.equal(runtime.active.authorityActors.get('remote-pet').ownerId, 'remote-owner');
  assert.equal(runtime.active.authorityActors.get('remote-pet').actorIndex, 1);
});

test('scene authority reuses only a vacant multiplayer actor lane', () => {
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    sceneTick: 0,
    exportSceneState: () => ({ version: 1, sceneTick: 0 }),
    applySceneState: () => true,
    queueAuthorityInput: () => true
  }));
  const runtime = new GameModeRuntime({ registry, localPetId: 'host-pet' });
  runtime.start('test-game', { sessionId: 'shared', seed: 1, announce: false });
  const first = runtime.ensureAuthorityActor('first');
  const second = runtime.ensureAuthorityActor('second');
  assert.equal(first.actorIndex, 1);
  assert.equal(second.actorIndex, 2);
  runtime.active.authorityActors.delete('first');
  assert.equal(runtime.ensureAuthorityActor('third').actorIndex, 1);
});

test('runner staggers multiplayer actors into deterministic horizontal lanes', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const host = new RunnerGame({ actorIndex: 0, viewport });
  const firstGuest = new RunnerGame({ actorIndex: 1, viewport });
  const secondGuest = new RunnerGame({ actorIndex: 2, viewport });
  host.start();
  firstGuest.start();
  secondGuest.start();

  assert.equal(actorLaneOffset(0), 0);
  assert.equal(actorLaneOffset(1), 14);
  assert.equal(actorLaneOffset(2), -14);
  assert.equal(host.player.x + host.player.width / 2, 640);
  assert.equal(firstGuest.player.x - host.player.x, 14);
  assert.equal(secondGuest.player.x - host.player.x, -14);

  const state = firstGuest.exportActorState();
  const restored = new RunnerGame({ actorIndex: 0, viewport });
  restored.start();
  assert.equal(restored.applyActorState(state), true);
  assert.equal(restored.actorIndex, 1);
  restored.resetPlayer();
  assert.equal(restored.player.x, firstGuest.player.x);
});

test('non-authority runtime presents one delayed authority timeline for every actor', () => {
  const presented = [];
  const presentationActors = [];
  const registry = new GameRegistry();
  registry.register('timeline-game', () => ({
    sceneTick: 0,
    presentation: {
      setActor(actor) {
        presentationActors.push(actor);
      }
    },
    update() {
      this.sceneTick += 2;
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    localPetId: 'guest-pet',
    onAuthorityFrame: (frame) => presented.push(frame)
  });
  runtime.start('timeline-game', {
    sessionId: 'timeline-session',
    authorityPetId: 'host-pet',
    announce: false
  });
  const actor = (petId, tick, x) => ({
    petId,
    ownerId: `${petId}-owner`,
    state: { version: 1, sceneTick: tick, player: { x } },
    pose: {
      scenePose: 'run',
      basePose: 'run',
      transform: { x, y: 50, vx: 120, vy: 0, rotation: 0, direction: 1,
        width: 60, height: 68, scaleX: 1, scaleY: 1, opacity: 1 }
    }
  });
  for (const tick of [0, 6, 12, 18, 24]) {
    runtime.bufferAuthorityFrame([
      actor('guest-pet', tick, tick * 2),
      actor('host-pet', tick, 100 + tick * 2)
    ], tick);
  }

  for (let frame = 0; frame < 10; frame += 1) runtime.update(1 / 60);

  assert.equal(runtime.active.presentationActors, undefined);
  assert.ok(presented.length > 0);
  assert.equal(presented.at(-1).actors.length, 2);
  assert.ok(presented.at(-1).actors[1].pose.transform.x > 100);
  assert.ok(presented.at(-1).actors[1].pose.transform.x < 148);
  assert.equal(presentationActors.at(-1).petId, 'guest-pet');
  assert.equal(runtime.publicPose().transform.x,
    presentationActors.at(-1).pose.transform.x);
});

test('scene authority routes targeted grab input to the target actor', () => {
  const received = [];
  const events = [];
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    sceneTick: 7,
    coordinates: new SceneCoordinateSystem(),
    exportSceneState: () => ({ version: 1, sceneTick: 7 }),
    applySceneState: () => true,
    applyActorState: () => true,
    queueAuthorityInput(input, targetTick, context) {
      received.push({ input, targetTick, context });
      return true;
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    localPetId: 'host-pet',
    publish: (event) => events.push(event)
  });
  runtime.start('test-game', { sessionId: 'shared', seed: 1, announce: false });
  runtime.active.participants.add('target-pet');

  assert.equal(runtime.targetInput('target-pet', {
    control: 'pet-grab',
    phase: 'change',
    data: {
      grabId: 'grab-1',
      x: 812.5,
      y: 420.25,
      anchorU: 0.5,
      anchorV: 198 / 208
    }
  }), true);
  assert.equal(received.length, 1);
  assert.equal(received[0].input.targetPetId, 'target-pet');
  assert.deepEqual(received[0].context, {
    petId: 'target-pet',
    sourcePetId: 'host-pet',
    ownerId: 'target-pet',
    clientSeq: 1
  });
  assert.equal(events.at(-1).payload.targetPetId, 'target-pet');
});

test('runner and ski scene grabs use the exact world anchor and keep the release point', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  for (const game of [new RunnerGame({ viewport }), new SkiAdventureGame({ viewport })]) {
    game.start();
    const originalPose = scenePose(game);
    const original = originalPose.transform;
    const start = {
      control: 'pet-grab',
      phase: 'start',
      data: {
        grabId: 'grab-world',
        x: 940.5,
        y: 310.25,
        anchorU: 0.25,
        anchorV: 0.75
      }
    };
    assert.equal(game.handleInput(start, { source: 'authority', petId: 'target' }), true);
    assert.equal(scenePose(game).transform.x, 940.5 + game.player.width * 0.25);
    assert.equal(scenePose(game).transform.y, 310.25 - game.player.height * 0.25);
    assert.equal(game.handleInput({
      control: 'pet-grab',
      phase: 'stop',
      data: {
        grabId: 'grab-world',
        x: 941.75,
        y: 312.5,
        anchorU: 0.25,
        anchorV: 0.75
      }
    }, { source: 'authority', petId: 'target' }), true);
    assert.equal(scenePose(game).transform.x, 941.75 + game.player.width * 0.25);
    assert.equal(scenePose(game).transform.y, 312.5 - game.player.height * 0.25);
    assert.equal(scenePose(game).scenePose, originalPose.scenePose);
    assert.equal(scenePose(game).basePose, originalPose.basePose);
    assert.notEqual(scenePose(game).transform.x, original.x);
    const released = { ...scenePose(game).transform };
    for (let index = 0; index < 6; index += 1) game.step(1 / 120);
    assert.equal(scenePose(game).transform.x, released.x);
    assert.equal(scenePose(game).transform.y, released.y);
    game.releaseSceneGrabAfterPublish();
    game.step(1 / 120);
    assert.notEqual(scenePose(game).transform.x, released.x);
  }
});

test('runner keeps the camera centered while A and D adjust forward speed', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const baseline = new RunnerGame({ seed: 11, sessionId: 'baseline', viewport });
  const movingLeft = new RunnerGame({ seed: 11, sessionId: 'left', viewport });
  const movingRight = new RunnerGame({ seed: 11, sessionId: 'right', viewport });
  for (const game of [baseline, movingLeft, movingRight]) {
    game.start();
    game.configureSimulation({ worldX: 500, obstacleCollisions: false });
  }
  assert.equal(localInput(movingLeft, 'move-left', 'start'), true);
  assert.equal(localInput(movingRight, 'move-right', 'start'), true);
  for (let index = 0; index < 120; index += 1) {
    baseline.step(1 / 120);
    movingLeft.step(1 / 120);
    movingRight.step(1 / 120);
  }

  assert.ok(movingLeft.player.x < baseline.player.x - 200);
  assert.ok(movingRight.player.x > baseline.player.x + 250);
  assert.equal(movingLeft.player.direction, 1);
  assert.equal(movingRight.player.direction, 1);
  const state = movingLeft.exportActorState();
  assert.equal(state.version, 4);
  assert.equal(state.moveLeftHeld, true);
  assert.equal(state.player.vx, 80);
  assert.equal(state.player.direction, 1);
  assert.equal(state.cameraOffset, 0);
  for (const game of [baseline, movingLeft, movingRight]) {
    assert.ok(game.player.vx > 0);
    assert.ok(Math.abs(
      game.player.x + game.player.width / 2 -
      (game.publicCamera().x + viewport().width / 2)
    ) < 1e-8);
    assert.equal(game.publicCamera().vx, game.player.vx);
  }
  assert.equal(localInput(movingLeft, 'move-right', 'start'), true);
  assert.equal(movingLeft.player.vx, 300);
});

test('runner jump changes only vertical velocity and preserves held horizontal speed', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  for (const [control, expectedVelocity] of [
    ['move-left', 80],
    ['move-right', 560]
  ]) {
    const game = new RunnerGame({ seed: 11, sessionId: control, viewport });
    game.start();
    game.configureSimulation({ worldX: 500, obstacleCollisions: false });
    assert.equal(localInput(game, control, 'start'), true);
    assert.equal(game.player.vx, expectedVelocity);

    assert.equal(localInput(game, 'jump', 'start'), true);
    assert.equal(game.player.vx, expectedVelocity);
    assert.equal(game.player.vy, -840);
    assert.equal(game.moveLeftHeld, control === 'move-left');
    assert.equal(game.moveRightHeld, control === 'move-right');

    game.step(1 / 120);
    assert.equal(game.player.vx, expectedVelocity);
  }
});

test('runner derives facing from absolute world velocity instead of the held key', () => {
  const game = new RunnerGame({
    seed: 11,
    sessionId: 'absolute-velocity-facing',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 })
  });
  game.start();
  game.configureSimulation({ worldX: 500, obstacleCollisions: false });

  assert.equal(localInput(game, 'move-left', 'start'), true);
  assert.equal(game.player.vx, 80);
  assert.equal(game.player.direction, 1);

  const authorityState = game.exportActorState();
  authorityState.player.vx = -20;
  authorityState.player.direction = 1;
  assert.equal(game.applyActorState(authorityState), true);
  assert.equal(game.player.direction, -1);

  authorityState.player.vx = 0;
  authorityState.player.direction = -1;
  assert.equal(game.applyActorState(authorityState), true);
  assert.equal(game.player.direction, -1);
});

test('runner camera brakes smoothly after impact then moves to the respawn point', () => {
  const game = new RunnerGame({
    seed: 12,
    sessionId: 'respawn-near-survivor',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    resolveRespawnWorldX: () => 1000
  });
  game.start();
  game.configureSimulation({ worldX: 500, obstacleCollisions: false });
  const cameraStartX = game.publicCamera().x;
  const cameraStartVelocity = game.publicCamera().vx;
  game.beginHit();
  const holdSteps = Math.round(RESPAWN_CAMERA_HOLD_SECONDS * 120);
  const moveSteps = Math.round(RESPAWN_CAMERA_MOVE_SECONDS * 120);
  for (let index = 0; index < holdSteps / 2; index += 1) game.step(1 / 120);
  assert.ok(game.publicCamera().x > cameraStartX);
  assert.ok(game.publicCamera().vx > 0);
  assert.ok(game.publicCamera().vx < cameraStartVelocity);
  assert.notEqual(game.player.x - game.publicCamera().x, game.playerAnchorX());

  for (let index = holdSteps / 2; index < holdSteps; index += 1) game.step(1 / 120);
  const stoppedCameraX = game.publicCamera().x;
  assert.ok(Math.abs(stoppedCameraX -
    (cameraStartX + cameraStartVelocity * RESPAWN_CAMERA_HOLD_SECONDS / 2)) < 1e-8);
  assert.ok(Math.abs(game.publicCamera().vx) < 1e-8);

  for (let index = 0; index < Math.floor(moveSteps / 2); index += 1) game.step(1 / 120);
  assert.ok(game.publicCamera().x > stoppedCameraX);
  assert.ok(game.publicCamera().vx > 0);
  while (game.hitTimer > 0) game.step(1 / 120);

  assert.equal(game.hitTimer, 0);
  assert.equal(game.player.x, 860);
  assert.equal(game.player.x - game.publicCamera().x, game.playerAnchorX());
  assert.ok(game.invincibleTimer > 2.9);
});

test('runner camera and character read the same interpolated presentation actor', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const game = new RunnerGame({
    seed: 12,
    sessionId: 'presentation-camera',
    viewport,
    resolveRespawnWorldX: () => 1000
  });
  game.start();
  game.configureSimulation({ worldX: 500, obstacleCollisions: false });
  game.beginHit();
  const state = game.exportActorState();
  state.hitTimer = HIT_RECOVERY_SECONDS - 0.5;
  const pose = scenePose(game);
  pose.transform.x = 2400;
  game.player.x = -500;
  game.presentation.setActor({ petId: 'guest', state, pose });

  const view = game.presentation.view();
  const camera = game.publicCamera();
  const progress = 0.5 / RESPAWN_CAMERA_HOLD_SECONDS;
  const expectedX = state.respawnCameraStartX +
    state.respawnCameraVelocity * RESPAWN_CAMERA_HOLD_SECONDS *
    (progress - progress * progress / 2);
  assert.equal(view.entity.x + view.entity.width / 2, 2400);
  assert.ok(Math.abs(camera.x - expectedX) < 1e-8);
  assert.ok(camera.vx < state.respawnCameraVelocity);
  assert.notEqual(camera.x, game.player.x - viewport().width / 2);
});

test('runner respawns behind the current living leader from any distance', () => {
  const game = new RunnerGame({
    seed: 14,
    sessionId: 'respawn-preserves-lead',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    resolveRespawnWorldX: () => 1000
  });
  game.start();
  game.configureSimulation({ worldX: 1400, obstacleCollisions: false });
  game.beginHit();
  while (game.hitTimer > 0) game.step(1 / 120);

  assert.equal(game.player.x, 860);
  assert.equal(game.publicCamera().x, 860 - game.playerAnchorX());

  game.configureSimulation({ worldX: -1000000, obstacleCollisions: false });
  game.invincibleTimer = 0;
  game.beginHit();
  while (game.hitTimer > 0) game.step(1 / 120);

  assert.equal(game.player.x, 860);
  assert.equal(game.publicCamera().x, 860 - game.playerAnchorX());
});

test('runner respawns one body width behind its death point when alone', () => {
  const game = new RunnerGame({
    seed: 18,
    sessionId: 'solo-respawn',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 })
  });
  game.start();
  game.configureSimulation({ worldX: 500, obstacleCollisions: false });
  game.beginHit();
  while (game.hitTimer > 0) game.step(1 / 120);

  assert.equal(game.rules().soloRespawnBehindDistance, 64);
  assert.equal(game.player.x, 436);
  assert.equal(game.player.x - game.publicCamera().x, game.playerAnchorX());
});

test('runner ignores and clears departed actors when choosing a respawn leader', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const registry = new GameRegistry();
  registry.register('runner', (options) => new RunnerGame({ ...options, viewport }));
  const runtime = new GameModeRuntime({ registry, localPetId: 'host-pet' });
  runtime.start('runner', {
    sessionId: 'departed-respawn-cache',
    seed: 19,
    announce: false
  });
  runtime.active.latestAuthorityActors.set('departed-pet', {
    state: { player: { x: -5000 }, hitTimer: 0 }
  });

  assert.equal(runtime.respawnWorldXFor('host-pet'), null);
  runtime.active.participants.add('departed-pet');
  assert.equal(runtime.respawnWorldXFor('host-pet'), -5000);
  assert.equal(runtime.receive({
    gameId: 'runner',
    sessionId: 'departed-respawn-cache',
    actorPetId: 'departed-pet',
    actorOwnerId: 'departed-owner',
    kind: 'session.end',
    seq: 1,
    payload: {}
  }), true);
  assert.equal(runtime.active.latestAuthorityActors.has('departed-pet'), false);
  assert.equal(runtime.respawnWorldXFor('host-pet'), null);
});

test('authority accepts a rejoined actor with a fresh sequence and checkpoints it immediately', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const events = [];
  const registry = new GameRegistry();
  registry.register('runner', (options) => new RunnerGame({ ...options, viewport }));
  const runtime = new GameModeRuntime({
    registry,
    localPetId: 'host-pet',
    publish: (event) => events.push(event)
  });
  runtime.start('runner', {
    sessionId: 'rejoin-sequence-reset',
    seed: 23,
    announce: false
  });
  const event = (kind, seq, payload = {}) => ({
    gameId: 'runner',
    sessionId: 'rejoin-sequence-reset',
    actorPetId: 'guest-pet',
    actorOwnerId: 'guest-owner',
    kind,
    seq,
    payload
  });

  assert.equal(runtime.receive(event('session.join', 1)), true);
  assert.equal(runtime.active.authorityActors.has('guest-pet'), true);
  assert.equal(events.at(-1).kind, 'checkpoint');

  assert.equal(runtime.receive(event('session.end', 2)), true);
  assert.equal(runtime.active.remoteEventSeq.has('guest-pet'), false);
  assert.equal(runtime.active.authorityActors.has('guest-pet'), false);

  assert.equal(runtime.receive(event('session.join', 1)), true);
  assert.equal(runtime.active.authorityActors.has('guest-pet'), true);
  assert.equal(events.filter((entry) => entry.kind === 'checkpoint').length, 2);
  assert.ok(events.at(-1).payload.actors.some((actor) => actor.petId === 'guest-pet'));
});

test('runner actor state preserves an in-progress respawn camera transition', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const host = new RunnerGame({
    seed: 15,
    sessionId: 'respawn-camera-state',
    viewport,
    resolveRespawnWorldX: () => 1200
  });
  const guest = new RunnerGame({
    seed: 15,
    sessionId: 'respawn-camera-state',
    viewport,
    resolveRespawnWorldX: () => 1200
  });
  host.start();
  guest.start();
  host.configureSimulation({ worldX: 500, obstacleCollisions: false });
  host.beginHit();
  for (let index = 0; index < 168; index += 1) host.step(1 / 120);

  const state = host.exportActorState();
  assert.equal(state.version, 4);
  assert.ok(Number.isFinite(state.cameraOffset));
  assert.ok(Number.isFinite(state.respawnCameraStartX));
  assert.equal(state.respawnCameraVelocity, host.respawnCameraVelocity);
  assert.equal(state.respawnOriginX, 500);
  assert.equal(guest.applySceneState(host.exportSceneState()), true);
  assert.equal(guest.applyActorState(state), true);
  assert.equal(guest.cameraOffset, host.cameraOffset);
  assert.equal(guest.respawnCameraStartX, host.respawnCameraStartX);
  assert.equal(guest.respawnCameraVelocity, host.respawnCameraVelocity);
  assert.equal(guest.publicCamera().x, host.publicCamera().x);
});

test('local-only runner actor is visible locally, excluded from packets, and catchable', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const published = [];
  const localFrames = [];
  const registry = new GameRegistry();
  registry.register('runner', (options) => new RunnerGame({ ...options, viewport }));
  const runtime = new GameModeRuntime({
    registry,
    localPetId: 'host-pet',
    publish: (event) => published.push(event),
    onAuthorityFrame: (frame) => localFrames.push(frame)
  });
  runtime.start('runner', { sessionId: 'chase-test', seed: 13, announce: false });
  runtime.active.game.configureSimulation({ worldX: 500, obstacleCollisions: false });
  const leader = runtime.ensureLocalSimulationActor('local-test-actor', {
    displayName: '本地测试角色',
    setup: (game) => game.configureSimulation({
      worldX: 1100,
      obstacleCollisions: false
    })
  });

  assert.ok(leader);
  assert.equal(runtime.respawnWorldXFor('host-pet'), 1100);
  const trailing = runtime.ensureLocalSimulationActor('trailing-test-actor', {
    setup: (game) => game.configureSimulation({
      worldX: 800,
      obstacleCollisions: false
    })
  });
  assert.ok(trailing);
  assert.equal(runtime.respawnWorldXFor('host-pet'), 1100);
  leader.game.hitTimer = 1;
  assert.equal(runtime.respawnWorldXFor('host-pet'), 800);
  leader.game.hitTimer = 0;
  assert.equal(runtime.input({ control: 'move-right', phase: 'start' }), true);
  for (let index = 0; index < 600; index += 1) runtime.update(1 / 120);
  assert.ok(runtime.active.game.player.x > leader.game.player.x);

  runtime.publishAuthorityFrame();
  const networkFrame = published.filter((event) => event.kind === 'authority.frame').at(-1);
  assert.deepEqual(networkFrame.payload.actors.map((actor) => actor.petId), ['host-pet']);
  const localFrame = localFrames.at(-1);
  assert.deepEqual(localFrame.actors.map((actor) => actor.petId), [
    'host-pet',
    'local-test-actor',
    'trailing-test-actor'
  ]);
  assert.equal(localFrame.actors[1].displayName, '本地测试角色');
});

test('runner actor state stays in one world across different viewport sizes', () => {
  const host = new RunnerGame({
    seed: 9,
    sessionId: 'runner-world',
    viewport: () => ({ x: 1000, y: 200, width: 1280, height: 720 })
  });
  const guest = new RunnerGame({
    seed: 9,
    sessionId: 'runner-world',
    viewport: () => ({ x: -400, y: 25, width: 900, height: 1000 })
  });
  host.start();
  guest.start();
  localInput(host, 'jump');
  for (let index = 0; index < 90; index += 1) host.step(1 / 120);

  assert.equal(guest.applyActorState(host.exportActorState()), true);
  assert.equal(guest.player.x, host.player.x);
  assert.equal(guest.player.y, host.player.y);
  assert.equal(guest.groundY(), host.groundY());
  assert.notEqual(guest.publicCamera().y, host.publicCamera().y);
  assert.equal(
    guest.player.y - guest.publicCamera().y,
    guest.viewport().height - 74 - (guest.groundY() - guest.player.y)
  );
});

test('runtime rejects duplicate or stale remote events per actor', () => {
  let receives = 0;
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    sceneTick: 0,
    exportSceneState: () => ({ version: 1, sceneTick: 0 }),
    applySceneState: () => true,
    queueAuthorityInput() {
      receives += 1;
      return true;
    }
  }));
  const runtime = new GameModeRuntime({ registry, localPetId: 'host-pet' });
  runtime.start('test-game', {
    sessionId: 'shared',
    seed: 1,
    announce: false
  });
  runtime.active.participants.add('remote-pet');
  const event = {
    gameId: 'test-game',
    sessionId: 'shared',
    actorPetId: 'remote-pet',
    kind: 'input',
    seq: 2,
    payload: {
      control: 'jump',
      phase: 'trigger',
      clientSeq: 1,
      targetTick: 1,
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  };

  assert.equal(runtime.receive(event), true);
  assert.equal(runtime.receive(event), false);
  assert.equal(runtime.receive({ ...event, seq: 1 }), false);
  assert.equal(receives, 1);
});

test('a scene can request its own exit through the runtime', () => {
  const registry = new GameRegistry();
  const exits = [];
  registry.register('self-exit', ({ requestExit }) => ({
    start() {
      this.requestExit = requestExit;
    },
    update() {
      this.requestExit('complete');
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    onExit: (event) => exits.push(event)
  });

  runtime.start('self-exit', { announce: false, sessionId: 'exit-test' });
  runtime.update(0.016);

  assert.equal(runtime.active, null);
  assert.deepEqual(exits, [{
    gameId: 'self-exit',
    sessionId: 'exit-test',
    reason: 'complete'
  }]);
});

test('runner is deterministic for a shared seed and fixed input', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const alpha = new RunnerGame({ seed: 71642, sessionId: 'a', viewport });
  const beta = new RunnerGame({ seed: 71642, sessionId: 'b', viewport });
  alpha.start();
  beta.start();
  localInput(alpha, 'jump');
  localInput(beta, 'jump');
  for (let index = 0; index < 240; index += 1) {
    alpha.update(1 / 120);
    beta.update(1 / 120);
  }
  assert.deepEqual(alpha.snapshot(), beta.snapshot());
  assert.deepEqual(alpha.obstacles, beta.obstacles);
  assert.equal(scenePose(alpha).scenePose, alpha.playerState);
  assert.ok(['jump', 'run', 'hit']
    .includes(scenePose(alpha).basePose));
  assert.equal(scenePose(alpha).transform.direction, 1);
  assert.equal(scenePose(alpha).transform.width, 62);
  assert.equal(scenePose(alpha).transform.height, 68);
  assert.deepEqual(scenePose(alpha).collider, {
    radiusX: 31,
    radiusY: 34,
    offsetX: 0,
    offsetY: 0
  });
});

test('runner obstacles are a pure function of seed and world chunks', () => {
  const seed = 71642;
  const chunkIndex = 37;
  const first = runnerChunkObstacles(seed, chunkIndex);
  const repeated = runnerChunkObstacles(seed, chunkIndex);
  const otherSeed = runnerChunkObstacles(seed + 1, chunkIndex);

  assert.deepEqual(repeated, first);
  assert.notDeepEqual(otherSeed, first);
  assert.equal(first.length, 1);
  assert.ok(first[0].x >= chunkIndex * RUNNER_CHUNK_WIDTH);
  assert.ok(first[0].x < (chunkIndex + 1) * RUNNER_CHUNK_WIDTH);

  const rangeStart = chunkIndex * RUNNER_CHUNK_WIDTH;
  const rangeEnd = (chunkIndex + 6) * RUNNER_CHUNK_WIDTH;
  const canonical = runnerObstaclesForRange(seed, rangeStart, rangeEnd);
  const overlappingView = runnerObstaclesForRange(
    seed,
    rangeStart + RUNNER_CHUNK_WIDTH,
    rangeEnd - RUNNER_CHUNK_WIDTH
  );
  assert.deepEqual(
    canonical.filter((obstacle) =>
      obstacle.x + obstacle.width >= rangeStart + RUNNER_CHUNK_WIDTH &&
      obstacle.x <= rangeEnd - RUNNER_CHUNK_WIDTH
    ),
    overlappingView
  );
});

test('runner camera follows each player instead of a shared fixed-speed timeline', () => {
  const seed = 9;
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const near = new RunnerGame({ seed, sessionId: 'near', viewport });
  const far = new RunnerGame({ seed, sessionId: 'far', viewport });
  near.start();
  far.start();
  near.configureSimulation({ worldX: 140, obstacleCollisions: false });
  far.configureSimulation({ worldX: 900, obstacleCollisions: false });
  localInput(near, 'move-right', 'start');
  localInput(far, 'move-left', 'start');
  for (let index = 0; index < 120; index += 1) {
    near.step(1 / 120);
    far.step(1 / 120);
  }

  for (const game of [near, far]) {
    assert.ok(Math.abs(
      game.player.x + game.player.width / 2 -
      (game.publicCamera().x + viewport().width / 2)
    ) < 1e-8);
    assert.equal(game.publicCamera().vx, game.player.vx);
  }
  assert.notEqual(near.publicCamera().x, far.publicCamera().x);
  const visibleStart = far.viewBounds().x;
  const visibleEnd = visibleStart + far.viewBounds().width;
  assert.deepEqual(
    far.obstacles.filter((obstacle) =>
      obstacle.x + obstacle.width >= visibleStart && obstacle.x <= visibleEnd
    ),
    runnerObstaclesForRange(seed, visibleStart, visibleEnd)
  );
});

test('runner keyboard release cuts jump height compared with trigger jump', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const shortHop = new RunnerGame({ seed: 42, sessionId: 'short-hop', viewport });
  const fullHop = new RunnerGame({ seed: 42, sessionId: 'full-hop', viewport });
  shortHop.start();
  fullHop.start();

  assert.equal(localInput(shortHop, 'jump', 'start'), true);
  assert.equal(localInput(fullHop, 'jump', 'trigger'), true);
  assert.equal(scenePose(shortHop).transform.rotation, 0);
  assert.equal(scenePose(fullHop).transform.rotation, 0);
  for (let index = 0; index < 8; index += 1) shortHop.step(1 / 120);
  assert.equal(localInput(shortHop, 'jump', 'stop'), true);

  let shortMinY = Infinity;
  let fullMinY = Infinity;
  for (let index = 0; index < 220; index += 1) {
    shortHop.step(1 / 120);
    fullHop.step(1 / 120);
    shortMinY = Math.min(shortMinY, shortHop.player.y);
    fullMinY = Math.min(fullMinY, fullHop.player.y);
  }

  assert.ok(shortMinY > fullMinY + 55);
  assert.equal(shortHop.player.grounded, true);
  assert.equal(fullHop.player.grounded, true);
});

test('runner starts in run-right presentation before walk-right fallback', () => {
  const game = new RunnerGame({
    seed: 1,
    sessionId: 'runner-initial-pose',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 })
  });
  game.start();

  assert.equal(game.playerState, RunnerPlayerState.RUN);
  assert.equal(scenePose(game).basePose, 'run');
  assert.equal(scenePose(game).transform.direction, 1);
});

test('runner keeps the player upright across the jump apex', () => {
  assert.equal(playerVisualRotation(RunnerPlayerState.JUMP_RISE), 0);
  assert.equal(playerVisualRotation(RunnerPlayerState.JUMP_FALL), 0);
  assert.notEqual(playerVisualRotation(RunnerPlayerState.HIT, 0.5), 0);
});

test('runner buffers jump inputs just before landing', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const game = new RunnerGame({ seed: 42, sessionId: 'runner-buffer', viewport });
  game.start();
  game.state = 'playing';
  const groundTop = game.groundY() - game.player.height;
  game.player.grounded = false;
  game.player.y = groundTop - 1;
  game.player.vy = 280;
  game.coyoteTimer = 0;
  game.syncPhysicsFromPlayer();

  assert.equal(localInput(game, 'jump', 'start'), true);
  assert.ok(game.jumpBufferTimer > 0);
  game.step(1 / 120);

  assert.equal(game.player.grounded, false);
  assert.ok(game.player.vy < -800);
  assert.equal(game.jumpBufferTimer, 0);
});

test('runner supports ducking under airborne obstacles', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const game = new RunnerGame({
    seed: 71642,
    sessionId: 'runner-duck',
    viewport
  });
  game.start();
  game.state = 'playing';
  game.invincibleTimer = 0;
  const airborne = runnerObstaclesForRange(
    game.seed,
    RUNNER_CHUNK_WIDTH * 4,
    RUNNER_CHUNK_WIDTH * 80
  ).find((obstacle) => obstacle.type === 'ptero' && obstacle.yOffset === 50);
  assert.ok(airborne);
  game.elapsed = Math.max(0, (airborne.x - game.playerAnchorX()) / 300);
  game.player.x = airborne.x;
  game.player.y = game.groundY() - game.player.height;
  game.syncPhysicsFromPlayer();

  assert.equal(localInput(game, 'duck', 'start'), true);
  assert.equal(game.playerState, 'runner-duck');
  assert.equal(scenePose(game).basePose, 'run');
  assert.equal(scenePose(game).transform.height, 44);
  game.step(1 / 120);
  assert.equal(game.hitCount, 0);

  assert.equal(localInput(game, 'duck', 'stop'), true);
  game.step(1 / 120);
  assert.equal(game.playerState, 'runner-hit');
  assert.equal(game.hitCount, 1);
});

test('runner feedback is visual-only state', () => {
  const game = new RunnerGame({
    seed: 4,
    sessionId: 'runner-feedback',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 })
  });
  game.start();
  localInput(game, 'jump');

  assert.ok(game.feedbackParticles.length > 0);
  assert.equal(game.snapshot().feedbackParticles, undefined);
  assert.equal(game.exportSceneState().feedbackParticles, undefined);
});

test('runner restores shared progress for a late joining client', () => {
  const host = new RunnerGame({
    seed: 71642,
    sessionId: 'shared',
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 })
  });
  const guest = new RunnerGame({
    seed: 71642,
    sessionId: 'shared',
    viewport: () => ({ x: 0, y: 0, width: 960, height: 720 })
  });
  host.start();
  guest.start();
  localInput(host, 'jump');
  for (let index = 0; index < 720; index += 1) host.update(1 / 120);
  const checkpoint = host.exportSceneState();

  assert.equal(guest.applySceneState(checkpoint), true);
  assert.equal(guest.sceneTick, host.sceneTick);
  assert.equal(guest.elapsed, host.elapsed);
  assert.equal(guest.speed, host.speed);
  assert.equal(checkpoint.version, 3);
  assert.equal(checkpoint.seed, host.seed);
  assert.equal(checkpoint.obstacles, undefined);
  assert.equal(checkpoint.randomState, undefined);
  assert.deepEqual(
    runnerObstaclesForRange(guest.seed, 50000, 56000),
    runnerObstaclesForRange(host.seed, 50000, 56000)
  );
  assert.equal(guest.state, 'playing');
  assert.ok(guest.invincibleTimer >= 3);
});

test('runner centers a late joiner behind the leader on local and authority cameras', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const registry = new GameRegistry();
  registry.register('runner', (options) => new RunnerGame({ ...options, viewport }));
  const host = new GameModeRuntime({ registry, localPetId: 'host-pet' });
  host.start('runner', {
    sessionId: 'late-join-centered',
    seed: 42,
    announce: false
  });
  host.active.game.configureSimulation({ obstacleCollisions: false });
  for (let index = 0; index < 720; index += 1) host.update(1 / 120);

  const startEvent = {
    gameId: 'runner',
    sessionId: 'late-join-centered',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: {
      seed: 42,
      fixedHz: 120,
      rules: host.active.game.rules(),
      authorityPetId: 'host-pet',
      authorityEpoch: 1
    }
  };
  const guest = new GameModeRuntime({ registry, localPetId: 'guest-pet' });
  assert.equal(guest.join(startEvent), true);
  const hostGame = host.active.game;
  const checkpoint = {
    ...startEvent,
    seq: 2,
    kind: 'checkpoint',
    payload: {
      authorityPetId: 'host-pet',
      authorityEpoch: 1,
      checkpointVersion: 1,
      sceneTick: hostGame.sceneTick,
      world: hostGame.exportSceneState(),
      actors: [{
        petId: 'host-pet',
        ownerId: 'host-owner',
        ackClientSeq: 0,
        state: hostGame.exportActorState(),
        pose: hostGame.sceneAvatar.snapshot()
      }]
    }
  };

  assert.equal(guest.receive(checkpoint), true);
  const expectedSpawnX = hostGame.player.x -
    hostGame.rules().respawnBehindDistance;
  assert.equal(guest.active.game.player.x, expectedSpawnX);
  assert.equal(
    guest.active.game.player.x + guest.active.game.player.width / 2,
    guest.active.game.publicCamera().x + viewport().width / 2
  );
  guest.update(1 / 120);
  assert.ok(guest.active.game.player.x - guest.active.game.publicCamera().x > 32);

  assert.equal(host.receive({
    gameId: 'runner',
    sessionId: 'late-join-centered',
    seq: 1,
    kind: 'session.join',
    actorPetId: 'guest-pet',
    actorOwnerId: 'guest-owner',
    payload: {}
  }), true);
  const authorityGuest = host.active.authorityActors.get('guest-pet').game;
  assert.equal(authorityGuest.player.x, expectedSpawnX);
  assert.equal(authorityGuest.cameraOffset, guest.active.game.cameraOffset);
});

test('runner ignores collisions for three seconds then animates a hit and respawns', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const game = new RunnerGame({
    seed: 71642,
    sessionId: 'runner-hit',
    viewport
  });
  game.start();
  game.state = 'playing';
  const collidingObstacle = runnerObstaclesForRange(
    game.seed,
    RUNNER_CHUNK_WIDTH,
    RUNNER_CHUNK_WIDTH * 20
  ).find((obstacle) => obstacle.type !== 'ptero');
  assert.ok(collidingObstacle);
  const placeAtObstacle = () => {
    game.player.x = collidingObstacle.x;
    game.player.y = game.groundY() - game.player.height;
    game.player.vy = 0;
    game.player.grounded = true;
    game.syncPhysicsFromPlayer();
  };

  placeAtObstacle();
  game.step(1 / 120);
  assert.equal(game.hitCount, 0);

  game.invincibleTimer = 0;
  placeAtObstacle();
  game.step(1 / 120);
  assert.equal(game.state, 'playing');
  assert.equal(game.playerState, 'runner-hit');
  assert.equal(game.hitCount, 1);
  assert.ok(game.hitTimer > 1);
  assert.equal(scenePose(game).basePose, 'hit');
  assert.equal(scenePose(game).transform.rotation, 0);

  const recoverySteps = Math.ceil(HIT_RECOVERY_SECONDS * 120) + 1;
  for (let index = 0; index < recoverySteps; index += 1) game.step(1 / 120);
  assert.equal(game.hitTimer, 0);
  assert.equal(game.playerState, 'runner-run');
  assert.ok(game.invincibleTimer > 2.8);
});

test('authority-scheduled input drives runner and ski actor replicas', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const runner = new RunnerGame({ seed: 3, sessionId: 'runner-shared', viewport });
  const ski = new SkiAdventureGame({ seed: 3, sessionId: 'ski-shared', viewport });
  runner.start();
  ski.start();
  const context = { petId: 'remote-pet' };

  assert.equal(runner.queueAuthorityInput(
    { control: 'jump', phase: 'trigger' }, 1, context
  ), true);
  assert.equal(ski.queueAuthorityInput(
    { control: 'jump', phase: 'trigger' }, 1, context
  ), true);
  runner.step(1 / 120);
  ski.step(1 / 120);
  assert.equal(runner.state, 'playing');
  assert.equal(ski.state, SkiGameState.PLAYING);
  assert.ok(runner.player.vy < 0);
  assert.ok(ski.player.vy < 0);
});

test('seeded random produces repeatable sequences', () => {
  const alpha = seededRandom(10);
  const beta = seededRandom(10);
  assert.deepEqual(
    [alpha(), alpha(), alpha()],
    [beta(), beta(), beta()]
  );
});

test('ski adventure is deterministic for a shared seed and input', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const alpha = new SkiAdventureGame({
    seed: 20260729,
    sessionId: 'ski-a',
    viewport
  });
  const beta = new SkiAdventureGame({
    seed: 20260729,
    sessionId: 'ski-b',
    viewport
  });
  alpha.start();
  beta.start();
  localInput(alpha, 'jump');
  localInput(beta, 'jump');
  for (let index = 0; index < 360; index += 1) {
    alpha.update(1 / 120);
    beta.update(1 / 120);
  }
  assert.deepEqual(alpha.snapshot(), beta.snapshot());
  assert.deepEqual(alpha.publicCamera(), beta.publicCamera());
  assert.ok(Math.abs(
    alpha.player.x - alpha.publicCamera().x -
      alpha.playerAnchorX() / alpha.publicCamera().zoom
  ) < 0.000001);
  assert.equal(scenePose(alpha).scenePose, alpha.playerState);
  assert.ok(['jump', 'run', 'dizzy', 'hit']
    .includes(scenePose(alpha).basePose));
  assert.equal(scenePose(alpha).transform.width, 66);
  assert.equal(scenePose(alpha).transform.height, 68);
  assert.equal(scenePose(alpha).gameplay.distance, Math.floor(alpha.distance));
  assert.deepEqual(scenePose(alpha).collider, {
    radiusX: 24,
    radiusY: 28,
    offsetX: 0,
    offsetY: 2
  });
});

test('ski adventure restores distance, terrain sequence and obstacles for late join', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const host = new SkiAdventureGame({
    seed: 20260729,
    sessionId: 'shared',
    viewport
  });
  const guest = new SkiAdventureGame({
    seed: 20260729,
    sessionId: 'shared',
    viewport
  });
  host.start();
  guest.start();
  localInput(host, 'jump');
  for (let index = 0; index < 960; index += 1) host.update(1 / 120);
  const checkpoint = host.exportSceneState();

  assert.equal(guest.applySceneState(checkpoint), true);
  assert.equal(guest.sceneTick, host.sceneTick);
  assert.equal(guest.distance, host.distance);
  assert.equal(guest.elapsed, host.elapsed);
  assert.equal(guest.nextObstacleX, host.nextObstacleX);
  assert.equal(guest.random.getState(), host.random.getState());
  assert.deepEqual(guest.obstacles, host.obstacles);
  assert.equal(guest.state, SkiGameState.PLAYING);
  assert.ok(guest.invincibleTimer >= 3);
});

test('ski terrain is stable and seed-dependent', () => {
  assert.equal(terrainNoise(7, 420), terrainNoise(7, 420));
  assert.notEqual(terrainNoise(7, 420), terrainNoise(8, 420));
});

test('ski terrain height is stable in world space and descends as world x advances', () => {
  const game = new SkiAdventureGame({
    seed: 7,
    sessionId: 'ski-slope',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  const height = game.terrainY(420);
  game.distance = 1200;
  assert.equal(game.terrainY(420), height);
  assert.ok(game.terrainY(1620) > height + 250);
});

test('ski adventure speed responds to shared terrain slope within bounds', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-speed',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  localInput(game, 'jump');
  assert.equal(game.speed, 520);
  for (let index = 0; index < 120; index += 1) game.update(1 / 120);
  assert.notEqual(game.speed, 520);
  assert.ok(game.speed >= 390);
  assert.ok(game.speed <= 710);
});

test('ski adventure awards spins and perfect landings without changing shared checkpoints', () => {
  const game = new SkiAdventureGame({
    seed: 12,
    sessionId: 'ski-tricks',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  const slope = game.terrainSlope(game.player.x);
  game.completedFlips = 1;
  game.player.rotation = slope + 0.05;
  game.resolveLanding(slope);

  assert.equal(game.playerState, 'ski-land');
  assert.equal(game.lastLanding.kind, 'perfect');
  assert.equal(game.combo, 1);
  assert.ok(game.trickScore > 150);
  assert.ok(game.speedPulse > 0);
  assert.ok(game.boostTimer > 0);
  assert.ok(game.stuntShieldTimer > 0);
  assert.equal(game.stuntBreaks, 1);
  assert.equal(game.score, game.worldScore() + game.trickScore);
  const localTrickScore = game.trickScore;
  const localSpeedPulse = game.speedPulse;

  const checkpoint = {
    ...game.exportSceneState(),
    score: game.worldScore(),
    distance: game.distance + 200,
    sceneTick: game.sceneTick + 20
  };
  assert.equal(game.applySceneState(checkpoint), true);
  assert.equal(game.trickScore, localTrickScore);
  assert.equal(game.speedPulse, localSpeedPulse);
  assert.equal(game.score, game.worldScore() + game.trickScore);
  assert.equal(game.exportSceneState().speedPulse, undefined);
  assert.equal(game.exportSceneState().boostTimer, undefined);
  assert.equal(game.exportSceneState().mount, undefined);
});

test('ski feedback is visual-only state', () => {
  const game = new SkiAdventureGame({
    seed: 13,
    sessionId: 'ski-feedback',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  const slope = game.terrainSlope(game.player.x);
  game.completedFlips = 1;
  game.player.rotation = slope;
  game.resolveLanding(slope);

  assert.ok(game.feedbackParticles.length > 0);
  assert.ok(game.floatingTexts.length > 0);
  assert.equal(game.snapshot().feedbackParticles, undefined);
  assert.equal(game.exportSceneState().floatingTexts, undefined);
});

test('ski starts moving immediately and space only jumps', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-auto-start',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.nextObstacleX = 100000;
  const initialDistance = game.distance;
  for (let index = 0; index < 120; index += 1) game.update(1 / 120);
  assert.equal(game.state, SkiGameState.PLAYING);
  assert.ok(game.distance > initialDistance + 400);
  assert.ok(Math.abs(
    game.player.x - game.publicCamera().x -
      Math.min(175, 1200 * 0.2) / game.publicCamera().zoom
  ) < 0.000001);

  assert.equal(localInput(game, 'jump', 'start'), true);
  for (let index = 0; index < 18; index += 1) game.step(1 / 120);
  assert.equal(game.flipDirection, 0);
  assert.ok(game.player.rotation >= 0);
  assert.equal(localInput(game, 'jump', 'stop'), true);
});

test('ski uses one-button space hold for backward flips and ignores rotate inputs', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-space-flip',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.nextObstacleX = 100000;

  assert.equal(localInput(game, 'jump', 'start'), true);
  assert.equal(localInput(game, 'rotate-backward', 'start'), false);
  assert.equal(localInput(game, 'rotate-forward', 'start'), false);
  assert.equal(game.flipDirection, 0);
  let maxFlips = 0;
  let minY = Infinity;
  for (let index = 0; index < 300; index += 1) {
    if (index === 155) localInput(game, 'jump', 'stop');
    game.step(1 / 120);
    minY = Math.min(minY, game.player.y);
    maxFlips = Math.max(maxFlips, game.completedFlips);
    if (game.player.grounded && index > 5) break;
  }

  assert.ok(maxFlips >= 1);
  assert.ok(Number.isFinite(minY));
  assert.notEqual(game.lastLanding.kind, 'bad-landing');
  assert.ok(game.trickScore >= 120);
});

test('ski air physics does not clamp against a top ceiling', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-no-ceiling',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  game.player.grounded = false;
  game.player.y = 8;
  game.player.vy = -180;
  game.syncPhysicsFromPlayer();

  game.step(1 / 120);

  assert.ok(game.player.y < 8);
  assert.ok(game.player.vy < 0);
  assert.ok(game.cameraOffsetY > 0);
});

test('ski accepts coyote jumps and buffers early jump inputs', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const coyote = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-coyote',
    viewport
  });
  coyote.start();
  coyote.state = SkiGameState.PLAYING;
  coyote.nextObstacleX = 100000;
  coyote.player.grounded = false;
  coyote.coyoteTimer = 0.06;

  assert.equal(localInput(coyote, 'jump'), true);
  assert.equal(coyote.player.grounded, false);
  assert.ok(coyote.player.vy < -700);
  assert.equal(coyote.jumpBufferTimer, 0);

  const buffered = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-buffer',
    viewport
  });
  buffered.start();
  buffered.state = SkiGameState.PLAYING;
  buffered.nextObstacleX = 100000;
  const groundTop = buffered.terrainY(buffered.player.x) - buffered.player.height;
  buffered.player.grounded = false;
  buffered.player.y = groundTop - 8;
  buffered.player.vy = 260;
  buffered.coyoteTimer = 0;

  assert.equal(localInput(buffered, 'jump'), true);
  assert.ok(buffered.jumpBufferTimer > 0);
  buffered.step(1 / 120);
  assert.equal(buffered.player.grounded, false);
  assert.ok(buffered.player.vy < -700);
  assert.equal(buffered.jumpBufferTimer, 0);
});

test('ski slope takeoff adds pop and landing compression feedback', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-pop',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  game.step(1 / 120);
  const takeoffSlope = game.terrainSlope(game.player.x);
  assert.ok(takeoffSlope > 0.2);

  assert.equal(localInput(game, 'jump', 'trigger'), true);
  assert.ok(game.player.vy < -game.rules().jumpSpeed);
  assert.ok(game.speedPulse > 0);

  for (let index = 0; index < 360; index += 1) {
    game.step(1 / 120);
    if (game.player.grounded && index > 5) break;
  }

  assert.equal(game.player.grounded, true);
  assert.ok(game.landingCompression > 0);
  assert.ok(game.landingCompressionTimer > 0);
  assert.equal(game.exportSceneState().landingCompression, undefined);
});

test('ski terrain does not locally climb upward across the playfield', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-no-uphill',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  for (let x = 0; x < 1180; x += 20) {
    const left = game.terrainY(x);
    const right = game.terrainY(x + 20);
    assert.ok(right >= left);
  }
});

test('ski terrain exposes deterministic jump-drop and scene feature rules', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-features',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  const rules = game.rules();
  assert.equal(rules.version, 9);
  assert.equal(rules.terrainVersion, 4);
  assert.equal(rules.slopeJumpBoost, 110);
  assert.equal(rules.gravityProfile.apex, 1260);
  assert.ok(rules.features.includes('jump-drop'));
  assert.ok(rules.features.includes('cave'));
  assert.ok(rules.features.includes('bridge'));
  assert.ok(rules.features.includes('roof'));
  assert.ok(rules.features.includes('perfect-flip-boost'));
  assert.deepEqual(rules.obstacles, ['rock', 'snowbank', 'crevasse']);
  assert.ok(rules.rideables.includes('penguin'));
  assert.ok(rules.scenery.includes('tree'));

  let steepestDrop = 0;
  for (let x = 0; x < 5000; x += 20) {
    const delta = game.terrainY(x + 20) - game.terrainY(x);
    steepestDrop = Math.max(steepestDrop, delta);
  }
  assert.ok(steepestDrop > 18);
});

test('ski terrain baseline starts above the middle of the scene', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-height',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  assert.ok(game.terrainY(0) < 350);
});

test('ski hazards shatter and trigger crash recovery without resetting progress', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 7,
    sessionId: 'ski-collision',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  const worldX = game.player.x;
  game.obstacles = [{
    id: 1,
    kind: 'rock',
    worldX,
    width: 38,
    height: 76
  }];
  game.step(1 / 120);
  assert.equal(game.state, SkiGameState.PLAYING);
  assert.equal(game.deathCount, 1);
  assert.ok(game.deathTimer > 1.5);
  assert.equal(game.clearedObstacles.has(1), true);

  const crashDistance = game.distance;
  const deathY = game.player.y;
  for (let index = 0; index < 100; index += 1) game.update(1 / 120);
  assert.ok(game.player.y > deathY);
  assert.ok(game.player.rotation > 1);
  for (let index = 0; index < 110; index += 1) game.update(1 / 120);
  assert.ok(game.distance > crashDistance + 600);
  assert.equal(game.deathTimer, 0);
  assert.ok(game.invincibleTimer > 0);
  assert.equal(game.playerState, 'ski-glide');
  assert.equal(game.player.grounded, true);
  assert.ok(Math.abs(
    game.player.x - game.publicCamera().x -
      Math.min(175, viewport().width * 0.2) / game.publicCamera().zoom
  ) < 0.000001);

  game.obstacles = [{
    id: 3,
    kind: 'rock',
    worldX: game.player.x,
    width: 46,
    height: 120
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 1);
});

test('ski trees are scenery and do not collide with the player', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 7,
    sessionId: 'ski-tree-scenery',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  game.invincibleTimer = 0;
  game.obstacles = [{
    id: 1,
    kind: 'tree',
    worldX: game.player.x,
    width: 64,
    height: 120
  }];

  game.step(1 / 120);

  assert.equal(game.deathCount, 0);
  assert.equal(game.deathTimer, 0);
  assert.equal(game.clearedObstacles.has(1), false);
});

test('ski snowbanks and crevasses are hazards while jumps can clear gaps', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 7,
    sessionId: 'ski-new-obstacles',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  game.invincibleTimer = 0;
  const worldX = game.player.x;

  game.obstacles = [{
    id: 1,
    kind: 'snowbank',
    worldX,
    width: 70,
    height: 68
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 1);
  assert.ok(game.deathTimer > 1);
  assert.equal(game.playerState, 'ski-hit');
  assert.equal(game.clearedObstacles.has(1), true);

  for (let index = 0; index < 260; index += 1) game.step(1 / 120);
  game.invincibleTimer = 0;
  game.obstacles = [{
    id: 2,
    kind: 'crevasse',
    worldX: game.player.x,
    width: 82,
    height: 80
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 2);

  game.deathTimer = 0;
  game.invincibleTimer = 0;
  game.resetPlayer();
  game.state = SkiGameState.PLAYING;
  game.obstacles = [{
    id: 3,
    kind: 'crevasse',
    worldX: game.player.x + 280,
    width: 82,
    height: 40
  }];
  localInput(game, 'jump');
  for (let index = 0; index < 44; index += 1) game.step(1 / 120);
  assert.equal(game.deathCount, 2);
});

test('ski rideables stack as local mount lives and do not enter shared checkpoints', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 17,
    sessionId: 'ski-mounts',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;

  game.obstacles = [{
    id: 1,
    kind: 'sled',
    worldX: game.player.x,
    width: 96,
    height: 42
  }];
  game.step(1 / 120);
  assert.deepEqual(game.mountSummary(), {
    type: 'sled',
    passengers: [],
    lives: 1
  });
  assert.equal(game.clearedObstacles.has(1), true);

  game.obstacles = [{
    id: 2,
    kind: 'penguin',
    worldX: game.player.x,
    width: 44,
    height: 44
  }, {
    id: 3,
    kind: 'yeti',
    worldX: game.player.x + 4,
    width: 68,
    height: 78
  }];
  game.step(1 / 120);
  game.step(1 / 120);
  assert.deepEqual(game.mountSummary(), {
    type: 'sled',
    passengers: ['penguin', 'yeti'],
    lives: 3
  });

  game.obstacles = [{
    id: 4,
    kind: 'rock',
    worldX: game.player.x,
    width: 46,
    height: 36
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 0);
  assert.deepEqual(game.mountSummary(), {
    type: 'sled',
    passengers: ['penguin'],
    lives: 2
  });
  assert.equal(game.exportSceneState().mount, undefined);
  assert.equal(game.snapshot().mount.type, 'sled');
});

test('ski standing yeti only jumps, then first hit turns it into a flipping mount', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 18,
    sessionId: 'ski-yeti',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  game.mount = { type: 'yeti', form: 'standing', passenger: null };

  assert.equal(localInput(game, 'jump', 'start'), true);
  for (let index = 0; index < 80; index += 1) game.step(1 / 120);
  assert.equal(game.backflipHeld, false);
  assert.equal(game.completedFlips, 0);

  game.deathTimer = 0;
  game.invincibleTimer = 0;
  game.resetPlayer();
  game.mount = { type: 'yeti', form: 'standing', passenger: null };
  game.state = SkiGameState.PLAYING;
  game.obstacles = [{
    id: 1,
    kind: 'rock',
    worldX: game.player.x,
    width: 46,
    height: 36
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 0);
  assert.deepEqual(game.mountSummary(), {
    type: 'yeti',
    form: 'sliding',
    passenger: null,
    lives: 1
  });
  assert.equal(game.canBackflip(), true);
});

test('ski perfect backflip shield shatters one hazard and then expires', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1200, height: 700 });
  const game = new SkiAdventureGame({
    seed: 19,
    sessionId: 'ski-perfect-shield',
    viewport
  });
  game.start();
  game.state = SkiGameState.PLAYING;
  game.nextObstacleX = 100000;
  const slope = game.terrainSlope(game.player.x);
  game.completedFlips = 1;
  game.player.rotation = slope;
  game.resolveLanding(slope);

  assert.ok(game.boostTimer > 0);
  assert.equal(game.stuntBreaks, 1);
  game.obstacles = [{
    id: 1,
    kind: 'rock',
    worldX: game.player.x,
    width: 46,
    height: 36
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 0);
  assert.equal(game.stuntBreaks, 0);
  assert.equal(game.boostTimer, 0);
  assert.equal(game.clearedObstacles.has(1), true);
});
