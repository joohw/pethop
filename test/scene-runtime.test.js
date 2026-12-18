const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  CharacterPoseBinding,
  RemoteCharacterPoseBuffer,
  SceneCharacterRegistry,
  SceneCoordinateSystem,
  SceneRegistry,
  SceneRuntime,
  blinkOpacity,
  isSameSceneSession,
  normalizeSceneInput
} = require('../src/engine/scene/runtime');

function localInput(game, control, phase = 'trigger') {
  return game.handleInput(
    { control, phase },
    { source: 'local', petId: 'local' }
  );
}

function scenePose(game) {
  return game.characterPose.snapshot();
}

test('network mock slingshot uses the shared production motion lifecycle', () => {
  const mockSource = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'mock-client.js'),
    'utf8'
  );
  assert.match(mockSource, /require\('\.\.\/src\/engine\/scene\/physics'\)/);
  assert.match(mockSource, /advanceSlingshotFlight\([\s\S]*?slingshotPhysics/);
  assert.match(mockSource, /advanceSlingshotReturn\([\s\S]*?reaction\.anchor/);
  assert.match(mockSource, /slingshotLaunchVelocity\(anchor, body\)/);
  assert.match(mockSource, /now >= reaction\.until[\s\S]*?beginSlingshotFlight\(reaction, reaction\.space\)/);
  assert.match(mockSource, /message\.event\.phase === 'stop'[\s\S]*?beginSlingshotFlight\(reaction, message\.event\.space\)/);
  assert.doesNotMatch(mockSource, /SLING_LAUNCH_MULTIPLIER|Math\.pow\(0\.99/);
});

function localInput(game, control, phase = 'trigger') {
  return game.handleInput(
    { control, phase },
    { source: 'local', petId: 'local' }
  );
}

function scenePose(game) {
  return game.characterPose.snapshot();
}

test('scene coordinator exposes one explicit authority context for the active scene', () => {
  const registry = new SceneRegistry();
  registry.register('default', () => ({}));
  registry.register('runner', () => ({}));
  const runtime = new SceneRuntime({ registry, localPetId: 'local-pet' });

  runtime.start('default', { sessionId: 'desktop-default', announce: false });
  assert.deepEqual(runtime.activeContext(), {
    key: 'default:desktop-default',
    sceneId: 'default',
    sessionId: 'desktop-default',
    authorityMode: 'owner',
    authorityPetId: null,
    authorityEpoch: 0,
    lifecycle: 'active'
  });

  runtime.start('runner', {
    sessionId: 'shared-runner',
    authorityPetId: 'host-pet',
    authorityEpoch: 3,
    announce: false
  });
  assert.deepEqual(runtime.activeContext(), {
    key: 'runner:shared-runner',
    sceneId: 'runner',
    sessionId: 'shared-runner',
    authorityMode: 'session-host',
    authorityPetId: 'host-pet',
    authorityEpoch: 3,
    lifecycle: 'active'
  });
});

test('registry creates isolated game implementations', () => {
  const registry = new SceneRegistry();
  registry.register('test-game', (options) => ({ options }));
  assert.equal(registry.has('test-game'), true);
  assert.equal(registry.create('test-game', { value: 7 }).options.value, 7);
  assert.throws(() => registry.register('test-game', () => ({})), /already registered/);
});

test('character pose binding derives the public pose from a local entity', () => {
  const player = {
    x: 40,
    y: 70,
    vx: 12,
    vy: -30,
    width: 60,
    height: 80,
    rotation: 0.25
  };
  const poseBinding = new CharacterPoseBinding({
    entity: player,
    scenePose: () => 'test-jump',
    basePose: () => 'jump',
    opacity: () => blinkOpacity(0.2)
  });

  assert.deepEqual(poseBinding.snapshot(), {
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
  const registry = new SceneRegistry();
  registry.register('freeform-scene', () => ({
    resolveActorCollisions(context) {
      calls.push(context);
      return [{ kind: 'custom-contact' }];
    }
  }));
  registry.register('no-physics-scene', () => ({}));
  const runtime = new SceneRuntime({ registry });
  runtime.start('freeform-scene', { announce: false, sessionId: 'freeform-session' });
  const localEntity = { id: 'local' };
  const candidates = new Map([['other', { id: 'other' }]]);

  assert.deepEqual(runtime.resolveActorCollisions(localEntity, candidates, { speed: 12 }), [
    { kind: 'custom-contact' }
  ]);
  assert.equal(calls[0].localEntity, localEntity);
  assert.equal(calls[0].candidates, candidates);
  assert.equal(calls[0].speed, 12);
  assert.equal(calls[0].sceneId, 'freeform-scene');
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
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({ registry, makeSessionId: () => 'coordinate-session' });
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

test('runtime emits ordered session and input events', () => {
  const events = [];
  const inputs = [];
  const registry = new SceneRegistry();
  registry.register('test-game', () => ({
    handleInput(input) {
      inputs.push(input);
      return true;
    }
  }));
  const runtime = new SceneRuntime({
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
  const poses = new RemoteCharacterPoseBuffer();
  const pose = {
    petId: 'remote-pet',
    sceneId: 'ski-adventure',
    sessionId: 'shared-slope',
    seq: 4
  };

  assert.equal(poses.update(pose), true);
  assert.equal(isSameSceneSession({
    sceneId: 'default',
    sessionId: 'desktop-default'
  }, pose), false);
  assert.deepEqual(poses.matching({
    sceneId: 'default',
    sessionId: 'desktop-default'
  }), []);
  assert.deepEqual(poses.matching({
    sceneId: 'ski-adventure',
    sessionId: 'shared-slope'
  }), [pose]);
});

test('remote scene pose buffer rejects stale poses and clears ended sessions', () => {
  const poses = new RemoteCharacterPoseBuffer();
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
    sceneId: 'runner',
    sessionId: 'shared-run'
  }), []);
});

test('remote scene pose buffer exposes the latest pose independently of scene matching', () => {
  const poses = new RemoteCharacterPoseBuffer();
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
  const registry = new SceneRegistry();
  registry.register('runner', (options) => {
    createdOptions = options;
    return {};
  });
  const runtime = new SceneRuntime({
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
  assert.equal(runtime.active.sceneId, 'runner');
  assert.equal(runtime.active.sessionId, 'shared-runner');
  assert.equal(createdOptions.seed, 71642);
  assert.deepEqual(events.map((event) => event.kind), ['session.join']);
});

test('runtime restores newer authority checkpoints and rejects stale ticks', () => {
  const applied = [];
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({ registry });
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
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({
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
  const registry = new SceneRegistry();
  registry.register('runner', () => ({}));
  const runtime = new SceneRuntime({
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
  const registry = new SceneRegistry();
  registry.register('runner', () => ({}));
  const runtime = new SceneRuntime({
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
  const registry = new SceneRegistry();
  registry.register('runner', () => ({ stop() {} }));
  const runtime = new SceneRuntime({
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

test('scene character registry tracks held controls by petId', () => {
  const characters = new SceneCharacterRegistry();
  characters.applyInput('pet-a', {
    control: 'move-left',
    phase: 'start'
  }, { ownerId: 'owner-a' });
  assert.equal(characters.get('pet-a').controls.has('move-left'), true);
  characters.applyInput('pet-a', {
    control: 'move-left',
    phase: 'stop'
  });
  assert.equal(characters.get('pet-a').controls.has('move-left'), false);
});

test('scene authority queues remote input on the actor replica', () => {
  const received = [];
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({ registry, localPetId: 'host-pet' });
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
  const registry = new SceneRegistry();
  registry.register('test-game', () => ({
    sceneTick: 0,
    exportSceneState: () => ({ version: 1, sceneTick: 0 }),
    applySceneState: () => true,
    queueAuthorityInput: () => true
  }));
  const runtime = new SceneRuntime({ registry, localPetId: 'host-pet' });
  runtime.start('test-game', { sessionId: 'shared', seed: 1, announce: false });
  const first = runtime.ensureAuthorityActor('first');
  const second = runtime.ensureAuthorityActor('second');
  assert.equal(first.actorIndex, 1);
  assert.equal(second.actorIndex, 2);
  runtime.active.authorityActors.delete('first');
  assert.equal(runtime.ensureAuthorityActor('third').actorIndex, 1);
});

test('non-authority runtime presents one delayed authority timeline for every actor', () => {
  const presented = [];
  const presentationActors = [];
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({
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
  const registry = new SceneRegistry();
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
  const runtime = new SceneRuntime({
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

test('runtime rejects duplicate or stale remote events per actor', () => {
  let receives = 0;
  const registry = new SceneRegistry();
  registry.register('test-game', () => ({
    sceneTick: 0,
    exportSceneState: () => ({ version: 1, sceneTick: 0 }),
    applySceneState: () => true,
    queueAuthorityInput() {
      receives += 1;
      return true;
    }
  }));
  const runtime = new SceneRuntime({ registry, localPetId: 'host-pet' });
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
  const registry = new SceneRegistry();
  const exits = [];
  registry.register('self-exit', ({ requestExit }) => ({
    start() {
      this.requestExit = requestExit;
    },
    update() {
      this.requestExit('complete');
    }
  }));
  const runtime = new SceneRuntime({
    registry,
    onExit: (event) => exits.push(event)
  });

  runtime.start('self-exit', { announce: false, sessionId: 'exit-test' });
  runtime.update(0.016);

  assert.equal(runtime.active, null);
  assert.deepEqual(exits, [{
    sceneId: 'self-exit',
    sessionId: 'exit-test',
    reason: 'complete'
  }]);
});
