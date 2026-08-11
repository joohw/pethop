const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GameModeRuntime,
  GameRegistry,
  RemoteScenePoseBuffer,
  ScenePetRegistry,
  isSameSceneSession,
  normalizeSceneInput
} = require('../src/game-runtime');
const GamePhysics = require('../src/game-physics');
const { RunnerGame, seededRandom } = require('../src/runner-game');
const {
  GameState: SkiGameState,
  SkiAdventureGame,
  terrainNoise
} = require('../src/ski-adventure-game');

function localInput(game, control, phase = 'trigger') {
  return game.handleInput(
    { control, phase },
    { source: 'local', petId: 'local' }
  );
}

test('registry creates isolated game implementations', () => {
  const registry = new GameRegistry();
  registry.register('test-game', (options) => ({ options }));
  assert.equal(registry.has('test-game'), true);
  assert.equal(registry.create('test-game', { value: 7 }).options.value, 7);
  assert.throws(() => registry.register('test-game', () => ({})), /already registered/);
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
    phase: 'trigger'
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
    payload: { seed: 71642 }
  });

  assert.equal(joined, true);
  assert.equal(runtime.active.gameId, 'runner');
  assert.equal(runtime.active.sessionId, 'shared-runner');
  assert.equal(createdOptions.seed, 71642);
  assert.deepEqual(events.map((event) => event.kind), ['session.join']);
});

test('runtime restores newer server scene checkpoints and rejects stale ticks', () => {
  const applied = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({
    applySceneState(snapshot) {
      applied.push(snapshot.sceneTick);
      return true;
    }
  }));
  const runtime = new GameModeRuntime({ registry });
  const startEvent = {
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq: 1,
    kind: 'session.start',
    actorPetId: 'host-pet',
    actorOwnerId: 'host-owner',
    payload: { seed: 71642 }
  };
  runtime.join(startEvent);
  const checkpoint = (sceneTick, seq) => ({
    gameId: 'runner',
    sessionId: 'shared-runner',
    seq,
    kind: 'state',
    actorPetId: 'server:relay',
    actorOwnerId: 'server:relay',
    payload: {
      scope: 'scene',
      authority: 'server',
      version: 1,
      sceneTick,
      snapshot: { sceneTick }
    }
  });

  assert.equal(runtime.receive(checkpoint(480, 2)), true);
  assert.equal(runtime.receive(checkpoint(479, 3)), false);
  assert.equal(runtime.receive(checkpoint(480, 4)), false);
  assert.equal(runtime.receive(checkpoint(600, 5)), true);
  assert.deepEqual(applied, [480, 600]);
});

test('scene creator never exposes checkpoints and accepts server authority', () => {
  const applied = [];
  const registry = new GameRegistry();
  registry.register('runner', () => ({
    exportSceneState: () => ({ version: 1, sceneTick: 12 }),
    applySceneState: (snapshot) => {
      applied.push(snapshot.sceneTick);
      return true;
    }
  }));
  const runtime = new GameModeRuntime({
    registry,
    makeSessionId: () => 'host-session'
  });
  runtime.start('runner', { seed: 1, announce: false });

  assert.equal(runtime.sceneStatePayload, undefined);
  assert.equal(runtime.receive({
    gameId: 'runner',
    sessionId: 'host-session',
    seq: 1,
    kind: 'state',
    actorPetId: 'server:relay',
    actorOwnerId: 'server:relay',
    payload: {
      scope: 'scene',
      authority: 'server',
      version: 1,
      sceneTick: 20,
      snapshot: { sceneTick: 20 }
    }
  }), true);
  assert.deepEqual(applied, [20]);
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
    payload: { seed: 42 }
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
    payload: { seed: 42 }
  });
  runtime.stop('user-exit');

  assert.deepEqual(events.map((event) => event.kind), [
    'session.join',
    'session.end'
  ]);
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

test('runtime routes remote input to a scene with actor context', () => {
  const received = [];
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    handleInput(input, context) {
      received.push({ input, petId: context.petId, source: context.source });
      return true;
    }
  }));
  const runtime = new GameModeRuntime({ registry });
  runtime.start('test-game', {
    sessionId: 'shared',
    seed: 1,
    announce: false
  });
  assert.equal(runtime.receive({
    gameId: 'test-game',
    sessionId: 'shared',
    actorPetId: 'remote-pet',
    actorOwnerId: 'remote-owner',
    kind: 'input',
    seq: 1,
    payload: {
      control: 'jump',
      phase: 'trigger'
    }
  }), true);
  assert.deepEqual(received[0], {
    input: { control: 'jump', phase: 'trigger' },
    petId: 'remote-pet',
    source: 'remote'
  });
  assert.equal(runtime.active.pets.get('remote-pet').ownerId, 'remote-owner');
});

test('runtime rejects duplicate or stale remote events per actor', () => {
  let receives = 0;
  const registry = new GameRegistry();
  registry.register('test-game', () => ({
    handleInput() {
      receives += 1;
      return true;
    }
  }));
  const runtime = new GameModeRuntime({ registry });
  runtime.start('test-game', {
    sessionId: 'shared',
    seed: 1,
    announce: false
  });
  const event = {
    gameId: 'test-game',
    sessionId: 'shared',
    actorPetId: 'remote-pet',
    kind: 'input',
    seq: 2,
    payload: { control: 'jump', phase: 'trigger' }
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
  assert.equal(alpha.publicPose().scenePose, alpha.playerState);
  assert.ok(['move-up', 'move-down', 'move-right', 'hit']
    .includes(alpha.publicPose().basePose));
  assert.equal(alpha.publicPose().transform.width, 62);
  assert.equal(alpha.publicPose().transform.height, 68);
});

test('runner keyboard release cuts jump height compared with trigger jump', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const shortHop = new RunnerGame({ seed: 42, sessionId: 'short-hop', viewport });
  const fullHop = new RunnerGame({ seed: 42, sessionId: 'full-hop', viewport });
  shortHop.start();
  fullHop.start();
  shortHop.spawnDistance = 100000;
  fullHop.spawnDistance = 100000;

  assert.equal(localInput(shortHop, 'jump', 'start'), true);
  assert.equal(localInput(fullHop, 'jump', 'trigger'), true);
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

test('runner buffers jump inputs just before landing', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const game = new RunnerGame({ seed: 42, sessionId: 'runner-buffer', viewport });
  game.start();
  game.state = 'playing';
  game.spawnDistance = 100000;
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
  game.spawnDistance = 100000;
  game.obstacles = [{
    id: 1,
    type: 'ptero',
    variant: 0,
    x: game.player.x,
    y: game.groundY() - 80,
    width: 64,
    height: 30,
    yOffset: 50
  }];

  assert.equal(localInput(game, 'duck', 'start'), true);
  assert.equal(game.playerState, 'runner-duck');
  assert.equal(game.publicPose().basePose, 'move-down');
  assert.equal(game.publicPose().transform.height, 44);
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
  assert.equal(guest.obstacleSerial, host.obstacleSerial);
  assert.deepEqual(
    guest.exportSceneState().obstacles.map((obstacle) => obstacle.u),
    checkpoint.obstacles.map((obstacle) => obstacle.u)
  );
  assert.equal(guest.state, 'playing');
  assert.ok(guest.invincibleTimer >= 3);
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
  game.spawnDistance = 100000;
  const collidingObstacle = () => ({
    id: 1,
    x: game.player.x,
    y: game.player.y,
    width: game.player.width,
    height: game.player.height
  });

  game.obstacles = [collidingObstacle()];
  game.step(1 / 120);
  assert.equal(game.hitCount, 0);

  game.obstacles = [];
  for (let index = 0; index < 360; index += 1) game.step(1 / 120);
  assert.equal(game.invincibleTimer, 0);

  game.obstacles = [collidingObstacle()];
  game.step(1 / 120);
  assert.equal(game.state, 'playing');
  assert.equal(game.playerState, 'runner-hit');
  assert.equal(game.hitCount, 1);
  assert.ok(game.hitTimer > 1);
  assert.equal(game.publicPose().basePose, 'hit');

  for (let index = 0; index < 140; index += 1) game.step(1 / 120);
  assert.equal(game.hitTimer, 0);
  assert.equal(game.playerState, 'runner-run');
  assert.ok(game.invincibleTimer > 2.8);
});

test('remote input starts runner and ski shared scene simulation', () => {
  const viewport = () => ({ x: 0, y: 0, width: 1280, height: 720 });
  const runner = new RunnerGame({ seed: 3, sessionId: 'runner-shared', viewport });
  const ski = new SkiAdventureGame({ seed: 3, sessionId: 'ski-shared', viewport });
  runner.start();
  ski.start();
  const context = { source: 'remote', petId: 'remote-pet' };

  assert.equal(runner.handleInput({ control: 'jump', phase: 'trigger' }, context), true);
  assert.equal(ski.handleInput({ control: 'jump', phase: 'trigger' }, context), true);
  assert.equal(runner.state, 'playing');
  assert.equal(ski.state, SkiGameState.PLAYING);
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
  assert.equal(alpha.publicPose().scenePose, alpha.playerState);
  assert.ok(['move-up', 'move-down', 'move-right', 'dizzy', 'hit']
    .includes(alpha.publicPose().basePose));
  assert.ok(alpha.publicPose().transform.width <= 66);
  assert.ok(alpha.publicPose().transform.width > 55);
  assert.ok(alpha.publicPose().transform.height <= 68);
  assert.ok(alpha.publicPose().transform.height > 57);
  assert.equal(alpha.publicPose().gameplay.distance, Math.floor(alpha.distance));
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

test('ski terrain projects the same world height downhill from left to right', () => {
  const game = new SkiAdventureGame({
    seed: 7,
    sessionId: 'ski-slope',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  const left = game.terrainY(420, 0);
  const right = game.terrainY(420, 1200);
  assert.ok(right > left + 470);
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
  const slope = game.terrainSlope(game.distance + game.player.screenX, game.player.screenX);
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
  const slope = game.terrainSlope(game.distance + game.player.screenX, game.player.screenX);
  game.completedFlips = 1;
  game.player.rotation = slope;
  game.resolveLanding(slope);

  assert.ok(game.feedbackParticles.length > 0);
  assert.ok(game.floatingTexts.length > 0);
  assert.equal(game.snapshot().feedbackParticles, undefined);
  assert.equal(game.exportSceneState().floatingTexts, undefined);
});

test('ski ignores horizontal movement controls and uses jump hold for backflips', () => {
  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-backflip',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.nextObstacleX = 100000;
  const initialX = game.player.screenX;
  assert.equal(localInput(game, 'move-right', 'start'), false);
  assert.equal(localInput(game, 'move-left', 'start'), false);
  for (let index = 0; index < 120; index += 1) game.update(1 / 120);
  assert.equal(game.player.screenX, initialX);

  assert.equal(localInput(game, 'jump', 'start'), true);
  for (let index = 0; index < 28; index += 1) game.step(1 / 120);
  const heldRotation = game.player.rotation;
  assert.ok(heldRotation > -0.2);
  assert.ok(game.jumpHoldTime > 0.2);
  assert.equal(game.backflipHeld, true);

  assert.equal(localInput(game, 'jump', 'stop'), true);
  for (let index = 0; index < 28; index += 1) game.step(1 / 120);
  assert.ok(game.player.rotation > heldRotation);
  assert.equal(game.backflipHeld, false);
  assert.equal(game.jumpHoldTime, 0);
});

test('ski tap jumps without backflip while long holds can complete one', () => {
  const tap = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-tap-jump',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  tap.start();
  tap.nextObstacleX = 100000;
  assert.equal(localInput(tap, 'jump', 'start'), true);
  for (let index = 0; index < 12; index += 1) tap.step(1 / 120);
  assert.equal(localInput(tap, 'jump', 'stop'), true);
  assert.ok(tap.player.rotation >= 0);
  for (let index = 0; index < 240; index += 1) {
    tap.step(1 / 120);
    if (tap.player.grounded) break;
  }
  assert.equal(tap.completedFlips, 0);
  assert.notEqual(tap.lastLanding.kind, 'bad-landing');

  const game = new SkiAdventureGame({
    seed: 9,
    sessionId: 'ski-full-backflip',
    viewport: () => ({ x: 0, y: 0, width: 1200, height: 700 })
  });
  game.start();
  game.nextObstacleX = 100000;

  assert.equal(localInput(game, 'jump', 'start'), true);
  let maxFlips = 0;
  let minY = Infinity;
  for (let index = 0; index < 300; index += 1) {
    if (index === 125) localInput(game, 'jump', 'stop');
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
  const area = viewport();
  const worldX = buffered.distance + buffered.player.screenX - area.x;
  const groundTop = buffered.terrainY(worldX, buffered.player.screenX) - buffered.player.height;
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
  const area = viewport();
  const playerWorldX = game.distance + game.player.screenX - area.x;
  const takeoffSlope = game.terrainSlope(playerWorldX, game.player.screenX);
  assert.ok(takeoffSlope > 0.2);

  assert.equal(localInput(game, 'jump', 'trigger'), true);
  assert.ok(game.player.vy < -790);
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
    const left = game.terrainY(x, x);
    const right = game.terrainY(x + 20, x + 20);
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
  assert.equal(rules.version, 6);
  assert.equal(rules.terrainVersion, 4);
  assert.equal(rules.slopeJumpBoost, 160);
  assert.equal(rules.gravityProfile.apex, 1120);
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
    const screenX = x % 1200;
    if (screenX > 1170) continue;
    const delta = game.terrainY(x + 20, screenX + 20) -
      game.terrainY(x, screenX);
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
  assert.ok(game.terrainY(0, 0) < 350);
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
  const worldX = game.distance + game.player.screenX;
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
  assert.equal(game.player.screenX, viewport().x + Math.min(175, viewport().width * 0.2));

  game.obstacles = [{
    id: 3,
    kind: 'rock',
    worldX: game.distance + game.player.screenX,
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
    worldX: game.distance + game.player.screenX,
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
  const worldX = game.distance + game.player.screenX;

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
    worldX: game.distance + game.player.screenX,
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
    worldX: game.distance + game.player.screenX + 280,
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
    worldX: game.distance + game.player.screenX,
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
    worldX: game.distance + game.player.screenX,
    width: 44,
    height: 44
  }, {
    id: 3,
    kind: 'yeti',
    worldX: game.distance + game.player.screenX + 4,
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
    worldX: game.distance + game.player.screenX,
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
    worldX: game.distance + game.player.screenX,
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
  const slope = game.terrainSlope(game.distance + game.player.screenX, game.player.screenX);
  game.completedFlips = 1;
  game.player.rotation = slope;
  game.resolveLanding(slope);

  assert.ok(game.boostTimer > 0);
  assert.equal(game.stuntBreaks, 1);
  game.obstacles = [{
    id: 1,
    kind: 'rock',
    worldX: game.distance + game.player.screenX,
    width: 46,
    height: 36
  }];
  game.step(1 / 120);
  assert.equal(game.deathCount, 0);
  assert.equal(game.stuntBreaks, 0);
  assert.equal(game.boostTimer, 0);
  assert.equal(game.clearedObstacles.has(1), true);
});
