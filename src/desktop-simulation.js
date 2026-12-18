'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createDesktopSimulation = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createDesktopSimulation({
  pet, petCollider, launchAnchorPoint, sprites, coordinates, sceneRuntime, remoteCharacterSystem,
  canvasPhysics, physics, movementBounds, stateModel, hitPoseStates, basePoseForState,
  canTransitionPetState, createPetStateMachine, createSlingshotController, createInteractionController,
  getLocalPetId, traceRemoteGrab, showHint,
  syncWorldCamera, resetDesktopInteractionMode, syncPetCursor, cancelPointer,
  GRAVITY, REMOTE_SLINGSHOT_MAX_DURATION_MS
}) {
  const HEART_REACTION_DURATION = 1.15;
  let settleTime = 0;
  const resetSettleTime = () => { settleTime = 0; };
  let testingFlight = false;

  const { State, stateLabels, groups } = stateModel;
  const { airborne: airborneStates, aiming: aimingStates, dragging: draggingStates,
    wallCling: wallClingStates } = groups;
  const { SLINGSHOT_CONFIG } = physics;
  const { selectedDisplay, movePointToDisplay } = coordinates;
  const { syncActivePetCollider, hoverInteractionPaused } = sprites;
  const { fsm } = createPetStateMachine({
    pet, stateModel, basePoseForState, canTransitionPetState,
    getProfileStates: () => sprites.states,
    isRecovering: () => interactions.recovering,
    isFlying: () => testingFlight || slingshot.flying,
    releaseRemoteGrab: () => interactions.releaseRemoteGrab(),
    syncActivePetCollider, HEART_REACTION_DURATION
  });

  const slingshot = createSlingshotController({
    pet, fsm, State, physics, launchAnchorPoint, coordinates, showHint,
    resetDesktopInteractionMode, cancelPointer, resetSettleTime
  });
  const interactions = createInteractionController({
    pet, petCollider, fsm, State, airborneStates, hitPoseStates, coordinates,
    remoteCharacters: remoteCharacterSystem.characters, physics, slingshot,
    launchAnchorPoint, getLocalPetId, isDesktop: () => sceneRuntime.active?.sceneId === 'default',
    traceRemoteGrab, resetDesktopInteractionMode, syncPetCursor, resetSettleTime,
    REMOTE_SLINGSHOT_MAX_DURATION_MS
  });

  function runFsmSelfTest() {
    const results = [];
    fsm.transition(State.DRAG_HOLD, 'self-test');
    fsm.setDragDirection(-8, 0);
    results.push(fsm.state === State.DRAG_LEFT);
    fsm.setDragDirection(8, 0);
    results.push(fsm.state === State.DRAG_RIGHT);
    fsm.setDragDirection(0, -8);
    results.push(fsm.state === State.DRAG_UP);
    fsm.setDragDirection(0, 8);
    results.push(fsm.state === State.DRAG_DOWN);
    pet.vx = -100;
    pet.vy = -100;
    fsm.syncAirborne();
    results.push(fsm.state === State.FLY_RISE_LEFT);
    pet.vy = 100;
    fsm.syncAirborne();
    results.push(fsm.state === State.FLY_FALL_LEFT);
    testingFlight = true;
    for (const [vx, vy, expected] of [
      [-200, 40, State.FLY_LEFT],
      [200, 40, State.FLY_RIGHT],
      [-40, -200, State.FLY_LEFT],
      [40, 200, State.FLY_RIGHT],
      [-0.001, -200, State.FLY_LEFT],
      [0.001, 200, State.FLY_RIGHT]
    ]) {
      pet.vx = vx;
      pet.vy = vy;
      fsm.syncAirborne();
      results.push(fsm.state === expected);
    }
    testingFlight = false;
    fsm.transition(State.PUNCHED_LEFT, 'self-test');
    results.push(fsm.state === State.PUNCHED_LEFT);
    fsm.transition(State.PUNCHED_RIGHT, 'self-test');
    results.push(fsm.state === State.PUNCHED_RIGHT);
    fsm.transition(State.HEART, 'self-test');
    results.push(fsm.state === State.HEART);
    fsm.transition(State.WALL_CLING_LEFT, 'self-test');
    results.push(fsm.state === State.WALL_CLING_LEFT);
    fsm.transition(State.WALL_CLING_RIGHT, 'self-test');
    results.push(fsm.state === State.WALL_CLING_RIGHT);
    fsm.transition(State.PLAYING, 'self-test');
    results.push(fsm.state === State.PLAYING);
    results.push(Object.values(State).every((state) => Boolean(stateLabels[state])));
    pet.vx = 0;
    pet.vy = 0;
    fsm.transition(State.IDLE, 'self-test-complete');
    return results.every(Boolean);
  }

  function noteImpact(speed) {
    if (slingshot.flying) {
      pet.squish = Math.min(1, Math.max(pet.squish, speed / 900));
      return;
    }
    if (speed > 700) {
      pet.squish = Math.min(1, Math.max(pet.squish, speed / 900));
      fsm.transition(State.DIZZY, 'heavy-collision');
    } else if (speed > 150) {
      pet.squish = 0;
      fsm.transition(State.IMPACT, 'collision');
    }
  }

  function shouldStopSlingshotAfterBounce(contacts, vx, vy) {
    return canvasPhysics.shouldStopAfterBounce(
      contacts,
      { vx, vy },
      SLINGSHOT_CONFIG.stopSpeed
    );
  }

  const ballisticSelfTestPassed =
    shouldStopSlingshotAfterBounce(
      { left: false, right: false, top: false, bottom: true },
      33,
      44
    ) &&
    !shouldStopSlingshotAfterBounce(
      { left: false, right: false, top: false, bottom: false },
      0,
      0
    ) &&
    !shouldStopSlingshotAfterBounce(
      { left: true, right: false, top: false, bottom: false },
      56,
      0
    );

  function updateAirborne(dt) {
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.flightAge += dt;
    const slingshotFlight = slingshot.flying;
    let canvasContacts;
    if (slingshotFlight) {
      const result = slingshot.advanceFlight(canvasPhysics, dt);
      if (result.stopped) return;
      canvasContacts = result.contacts;
    } else {
      canvasPhysics.integrate(pet, dt, {
        gravity: GRAVITY,
        velocityDampingAt60Hz: 1,
        horizontalDampingAt60Hz: 0.997
      });
      canvasContacts = canvasPhysics.resolveBounds(pet);
    }
    if (!slingshotFlight &&
        sceneRuntime.active?.sceneId === 'default' &&
        (canvasContacts.left || canvasContacts.right)) {
      pet.wallClingAirborne = true;
      fsm.transition(
        canvasContacts.left ? State.WALL_CLING_LEFT : State.WALL_CLING_RIGHT,
        'airborne-screen-edge'
      );
      settleTime = 0;
      return;
    }

    if (fsm.state === State.HEART) {
      if (fsm.age > HEART_REACTION_DURATION) fsm.syncAirborne();
    } else if (fsm.state === State.IMPACT) {
      if (fsm.age > 0.13) fsm.syncAirborne();
    } else {
      fsm.syncAirborne();
    }

    if (!slingshotFlight) {
      const speed = Math.hypot(pet.vx, pet.vy);
      if (speed < 70) settleTime += dt;
      else settleTime = 0;
      if (settleTime > 1.15 || pet.flightAge > 18) {
        fsm.transition(State.LANDING, 'flight-settled');
      }
    }
  }

  function updateGrounded(dt) {
    if (wallClingStates.has(fsm.state)) {
      pet.wallClingCountdown -= dt;
      if (pet.wallClingCountdown <= 0) {
        const away = fsm.state === State.WALL_CLING_LEFT ? 1 : -1;
        if (pet.wallClingAirborne) {
          pet.vx = away * 115;
          pet.vy = 35;
          pet.flightAge = 0;
          pet.wallClingAirborne = false;
          fsm.syncAirborne();
        } else {
          fsm.transition(away < 0 ? State.WALK_LEFT : State.WALK_RIGHT, 'wall-cling-release');
        }
      }
    } else if (fsm.state === State.LANDING && fsm.age > 0.42) {
      if (Math.random() < 0.52) fsm.transition(State.IDLE, 'landing-complete');
      else fsm.transition(Math.random() < 0.5 ? State.WALK_LEFT : State.WALK_RIGHT, 'landing-walk');
    } else if (fsm.state === State.IDLE) {
      pet.idleCountdown -= dt;
      if (pet.idleCountdown <= 0) {
        if (Math.random() < 0.18) fsm.transition(State.SLEEP, 'idle-sleep');
        else fsm.transition(Math.random() < 0.5 ? State.WALK_LEFT : State.WALK_RIGHT, 'idle-wander');
      }
    } else if (fsm.state === State.SLEEP && fsm.age > 6) {
      fsm.transition(State.IDLE, 'sleep-complete');
    } else if (fsm.state === State.DIZZY && fsm.age > 1.8) {
      fsm.transition(State.IDLE, 'dizzy-complete');
    } else if (fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT) {
      if (interactions.movePunchReturn(dt)) return;
      const display = selectedDisplay();
      const movement = movementBounds(display);
      const shape = canvasPhysics.shapeFor(pet);
      const left = movement.x + shape.radiusX - (shape.x - pet.x);
      const right = movement.x + movement.width - shape.radiusX - (shape.x - pet.x);
      pet.walkCountdown -= dt;
      pet.x += pet.direction * 36 * dt;
      if (pet.x <= left || pet.x >= right) {
        pet.x = Math.max(left, Math.min(right, pet.x));
        pet.wallClingAirborne = false;
        fsm.transition(
          pet.direction < 0 ? State.WALL_CLING_LEFT : State.WALL_CLING_RIGHT,
          'walk-screen-edge'
        );
      } else if (pet.walkCountdown <= 0) {
        if (Math.random() < 0.48) fsm.transition(State.IDLE, 'walk-rest');
        else fsm.transition(pet.direction < 0 ? State.WALK_RIGHT : State.WALK_LEFT, 'walk-turn');
      }
    }
  }

  function updateDefaultDesktop(dt) {
    syncWorldCamera();
    canvasPhysics.advance(dt, updateDefaultDesktopTick);
  }

  function updateDefaultDesktopTick(dt) {
    const { pendingRemoteGrabSpace, grabbed: remoteGrab } = interactions;
    if (pendingRemoteGrabSpace) {
      pet.prevX = pet.x;
      pet.prevY = pet.y;
      movePointToDisplay(pet, pendingRemoteGrabSpace, selectedDisplay());
      pet.vx = 0;
      pet.vy = 0;
      syncActivePetCollider();
      return;
    }
    if (!remoteGrab && hoverInteractionPaused()) {
      pet.prevX = pet.x;
      pet.prevY = pet.y;
      syncActivePetCollider();
      return;
    }

    const walkingBeforeUpdate = fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT;
    const walkingDirection = pet.direction;
    const punchRecoveringBeforeUpdate = interactions.recovering;
    const grabActiveBeforeUpdate = Boolean(remoteGrab);
    const heartActiveBeforeUpdate = fsm.state === State.HEART;
    fsm.tick(dt);
    syncActivePetCollider();
    pet.squish = Math.max(0, pet.squish - dt * 4.7);
    if (remoteGrab) {
      interactions.updateRemoteGrab(dt);
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      interactions.updatePunchReaction(dt);
    } else if (fsm.state === State.HEART) {
      if (pet.reactionAirborne) updateAirborne(dt);
      else if (fsm.age > HEART_REACTION_DURATION) {
        fsm.transition(State.IDLE, 'heart-complete');
      }
    } else if (airborneStates.has(fsm.state)) updateAirborne(dt);
    else if (fsm.state === State.SLING_MOVING) slingshot.updateSlingshotReturn(dt);
    else if (!aimingStates.has(fsm.state) && !draggingStates.has(fsm.state) &&
      fsm.state !== State.SLING_READY && fsm.state !== State.SLING_MOVING) {
      updateGrounded(dt);
    }
    if (heartActiveBeforeUpdate && fsm.state !== State.HEART) {
      resetDesktopInteractionMode();
    }

    const contacts = punchRecoveringBeforeUpdate || grabActiveBeforeUpdate
      ? []
      : sceneRuntime.resolveActorCollisions(
        pet,
        remoteCharacterSystem.visibleCharacters(),
        {
          velocityOverride: walkingBeforeUpdate
            ? { vx: walkingDirection * 36, vy: 0 }
            : null
        }
      );
    if (walkingBeforeUpdate && contacts.length > 0 &&
        fsm.state !== State.IMPACT &&
        fsm.state !== State.PUNCHED_LEFT &&
        fsm.state !== State.PUNCHED_RIGHT) {
      const strongestContact = contacts.reduce((best, contact) =>
        contact.impactSpeed > best.impactSpeed ? contact : best
      );
      const moveAway = strongestContact.nx < 0 ? -1 : 1;
      fsm.transition(moveAway < 0 ? State.WALK_LEFT : State.WALK_RIGHT, 'pet-collision');
    }
    canvasPhysics.resolveBounds(pet);
  }

  return {
    fsm, runFsmSelfTest, ballisticSelfTestPassed, noteImpact, updateDefaultDesktop,
    slingshot, interactions
  };
});
