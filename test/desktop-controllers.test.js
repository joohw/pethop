const test = require('node:test');
const assert = require('node:assert/strict');
const createDesktopSimulation = require('../src/desktop-simulation');
const createPetStateMachine = require('../src/pet-state-machine');
const createSlingshotController = require('../src/slingshot-controller');
const createInteractionController = require('../src/interaction-controller');
const createPublisher = require('../src/desktop-snapshot-publisher');
const stateModel = require('../src/pet-state-model');
const physics = require('../src/engine/scene/physics');
const { basePoseForState, hitPoseStates } = require('../src/desktop-pose');
const { canTransitionPetState } = require('../src/pet-state-profile');

const noop = () => {};
const { State } = stateModel;

function simulation() {
  const pet = { x: 200, y: 300, direction: 1, vx: 0, vy: 0, rotation: 0, squish: 0 };
  const remote = { presentationMode: 'desktop', x: 100 };
  const coordinates = {
    selectedDisplay: () => ({ width: 1000, height: 1000 }),
    displays: () => [],
    movePointToDisplay(body, { u, v }) {
      body.x = u * 1000;
      body.y = v * 1000;
    },
    clampPetToSelectedDisplay: noop
  };
  const motion = createDesktopSimulation({
    pet, coordinates, launchAnchorPoint: { ...pet }, physics,
    stateModel, createPetStateMachine, createSlingshotController, createInteractionController,
    basePoseForState, hitPoseStates, canTransitionPetState,
    sprites: { states: {}, syncActivePetCollider: noop, hoverInteractionPaused: () => false },
    sceneRuntime: { active: { sceneId: 'default' }, resolveActorCollisions: () => [] },
    remoteCharacterSystem: { characters: new Map([['actor', remote]]), visibleCharacters: () => [] },
    canvasPhysics: {
      shouldStopAfterBounce: (contacts, velocity) => contacts.bottom && velocity.vx < 55,
      advance: (dt, tick) => tick(dt), resolveBounds: noop
    },
    syncWorldCamera: noop, resetDesktopInteractionMode: noop, cancelPointer: noop,
    syncPetCursor: noop, traceRemoteGrab: noop, showHint: noop,
    REMOTE_SLINGSHOT_MAX_DURATION_MS: 5000
  });
  const send = (action, phase, u, grabId = 'grab') => motion.interactions.applyInteraction({
    targetLocal: true, actorPetId: 'actor', grabId, action, phase, space: { u, v: 0.3 }
  });
  return { pet, coordinates, motion, send };
}

test('remote release stays authoritative until the publisher actually sends it', () => {
  const { pet, coordinates, motion, send } = simulation();
  send('grab', 'start', 0.2);
  send('grab', 'stop', 0.7, 'unrelated');
  assert.equal(motion.interactions.grabbed, true);
  send('grab', 'stop', 0.45);
  motion.updateDefaultDesktop(1 / 120);
  assert.equal(pet.x, 450);
  let sent;
  const publisher = createPublisher({
    pet, coordinates, motion, petCollider: { radiusX: 24, radiusY: 24 },
    world: { width: 1000, height: 1000 },
    publishSnapshot: value => { sent = value; },
    desktopPublishScheduler: { observeTopology: () => true, shouldPublish: ({ now }) => now > 0 }
  });
  publisher.publishNetworkSnapshot(0);
  assert.equal(sent, undefined);
  assert.equal(motion.interactions.pendingRemoteGrabSpace.u, 0.45);
  publisher.publishNetworkSnapshot(1);
  assert.equal(sent.space.u, 0.45);
  assert.equal(motion.interactions.pendingRemoteGrabSpace, null);
});

test('remote slingshot hands off to flight and walks back to the original anchor', () => {
  const { pet, motion, send } = simulation();
  send('slingshot', 'start', 0.2);
  send('slingshot', 'change', 0.1);
  motion.updateDefaultDesktop(1 / 120);
  send('slingshot', 'stop', 0.1);
  assert.equal(motion.interactions.grabbed, false);
  assert.equal(motion.slingshot.flying, true);
  assert.ok(pet.vx > 0);
  assert.equal(motion.interactions.pendingRemoteGrabSpace, null);
  motion.slingshot.advanceFlight({
    integrate: noop, resolveBounds: () => ({ right: true }), shouldStopAfterBounce: () => true
  }, 1 / 120);
  assert.equal(motion.fsm.state, State.SLING_MOVING);
  motion.slingshot.updateSlingshotReturn(1);
  assert.equal(motion.slingshot.active, false);
  assert.equal(motion.fsm.state, State.IDLE);
  assert.equal(pet.x, 200);
});

test('short remote pulls cancel without launch and local cancellation clears tool lock', () => {
  const { motion, send } = simulation();
  send('slingshot', 'start', 0.2);
  send('slingshot', 'stop', 0.201);
  assert.equal(motion.slingshot.active, false);
  motion.slingshot.startDefaultSlingshot();
  assert.equal(motion.fsm.state, State.SLING_READY);
  motion.slingshot.cancelSlingshot();
  assert.equal(motion.fsm.state, State.IDLE);
  assert.equal(motion.slingshot.active, false);
});
