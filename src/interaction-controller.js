'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createInteractionController = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createInteractionController({
  pet, petCollider, fsm, State, airborneStates, hitPoseStates, coordinates, remoteCharacters,
  physics, slingshot, launchAnchorPoint, getLocalPetId, isDesktop, traceRemoteGrab,
  resetDesktopInteractionMode, syncPetCursor, resetSettleTime, REMOTE_SLINGSHOT_MAX_DURATION_MS
}) {
  const { selectedDisplay, displayForRemote, mapNetworkSpaceToDisplay, movePointToDisplay } = coordinates;
  const { SLINGSHOT_CONFIG } = physics;
  const { launch } = slingshot;
  const PUNCH_KNOCKBACK_DURATION = 0.34;
  const PUNCH_RETURN_SPEED = 72;
  let punchReturnTarget = null;
  let remoteGrab = null;
  const observedRemoteSlingshots = new Map();
  let pendingRemoteGrabSpace = null;
  const interactionParticles = [];
  function hitReactionActive() {
    return Boolean(punchReturnTarget) || hitPoseStates.has(fsm.state);
  }

  function exclusiveReactionActive() {
    return hitReactionActive() || fsm.state === State.HEART;
  }

  function spawnHearts(x, y) {
    for (let index = 0; index < 7; index += 1) {
      interactionParticles.push({
        kind: 'heart',
        x: x + (Math.random() - 0.5) * 42,
        y: y - 15 + Math.random() * 18,
        vx: (Math.random() - 0.5) * 26,
        vy: -35 - Math.random() * 42,
        age: 0,
        life: 0.9 + Math.random() * 0.55,
        size: 12 + Math.random() * 8
      });
    }
  }

  function observedSlingshotKey(event) {
    return `${event.targetPetId}:${event.grabId}`;
  }

  function clearObservedRemoteSlingshots(petId) {
    for (const [key, gesture] of observedRemoteSlingshots) {
      if (gesture.targetPetId === petId || gesture.actorPetId === petId) {
        observedRemoteSlingshots.delete(key);
      }
    }
  }

  function observeRemoteSlingshot(event, target) {
    if (event.actorPetId === getLocalPetId() || target.presentationMode !== 'desktop') return;
    const key = observedSlingshotKey(event);
    if (event.phase === 'stop') {
      observedRemoteSlingshots.delete(key);
      return;
    }
    const display = displayForRemote(target);
    const point = mapNetworkSpaceToDisplay(
      event.space,
      display,
      target.collider || petCollider
    );
    if (event.phase === 'start') {
      clearObservedRemoteSlingshots(event.targetPetId);
      observedRemoteSlingshots.set(key, {
        targetPetId: event.targetPetId,
        actorPetId: event.actorPetId,
        grabId: event.grabId,
        anchor: { x: point.x, y: point.y },
        state: State.AIM_UP,
        expiresAt: performance.now() + REMOTE_SLINGSHOT_MAX_DURATION_MS
      });
      return;
    }
    const gesture = observedRemoteSlingshots.get(key);
    if (!gesture || event.phase !== 'change') return;
    const intendedX = gesture.anchor.x - point.x;
    gesture.state = Math.abs(intendedX) < 18
      ? State.AIM_UP
      : intendedX < 0 ? State.AIM_LEFT : State.AIM_RIGHT;
  }

  function applyInteraction(event) {
    if (!event) return;
    if (event.targetLocal) {
      if (exclusiveReactionActive()) return;
      if (event.action === 'heart' || event.action === 'punch') {
        const actor = remoteCharacters.get(event.actorPetId);
        applyLocalDesktopInteraction(event.action, actor?.x, 'remote');
      } else if ((event.action === 'grab' || event.action === 'slingshot') &&
          isDesktop()) {
        const actor = remoteCharacters.get(event.actorPetId);
        if (!actor || actor.presentationMode !== 'desktop') return;
        if (event.phase === 'start' && !remoteGrab) {
          traceRemoteGrab('owner-receive-start', {
            actorPetId: event.actorPetId,
            space: { u: Number(event.space?.u), v: Number(event.space?.v) },
            petBefore: { x: pet.x, y: pet.y }
          });
          punchReturnTarget = null;
          remoteGrab = {
            action: event.action,
            actorPetId: event.actorPetId,
            grabId: event.grabId,
            ...(event.action === 'slingshot' ? { startedAt: performance.now() } : {}),
            startSpace: event.space,
            space: event.space
          };
          if (event.action === 'slingshot') slingshot.beginRemotePull(event.space);
          else slingshot.deactivate();
          pet.vx = 0;
          pet.vy = 0;
          pet.rotation = 0;
          const holdState = slingshot.active ? State.SLING_READY : State.DRAG_HOLD;
          if (fsm.state === holdState) {
            fsm.age = 0;
            fsm.reason = `remote-${event.action}`;
          } else {
            fsm.transition(holdState, `remote-${event.action}`);
          }
        } else if (remoteGrab &&
            remoteGrab.action === event.action &&
            remoteGrab.actorPetId === event.actorPetId &&
            remoteGrab.grabId === event.grabId) {
          if (event.phase === 'change') remoteGrab.space = event.space;
          else if (event.phase === 'stop') {
            traceRemoteGrab('owner-receive-stop', {
              actorPetId: event.actorPetId,
              space: { u: Number(event.space?.u), v: Number(event.space?.v) },
              petBefore: { x: pet.x, y: pet.y }
            });
            remoteGrab.space = event.space;
            if (remoteGrab.action === 'slingshot') {
              finishReceivedRemoteSlingshot('remote-slingshot-release');
            } else {
              finishReceivedRemoteGrab('remote-grab-release');
            }
          }
        }
      }
      return;
    }
    const target = remoteCharacters.get(event.targetPetId);
    if (!target) return;
    if (event.action === 'slingshot') observeRemoteSlingshot(event, target);
    if (event.action === 'heart') spawnHearts(target.x, target.y);
    if (event.action === 'punch') target.hit = 1;
  }

  function applyLocalDesktopInteraction(action, actorX, source = 'local') {
    if (exclusiveReactionActive()) return false;
    if (action === 'heart') {
      spawnHearts(pet.x, pet.y);
      pet.reactionAirborne = airborneStates.has(fsm.state);
      fsm.transition(State.HEART, `${source}-heart`);
      // Local input resets the one-shot tool and syncs the cursor immediately
      // after this call. Only incoming reactions need a separate refresh.
      if (source === 'remote') syncPetCursor();
      return true;
    }
    if (action !== 'punch') return false;
    const punchedLeft = Number.isFinite(actorX) && actorX > pet.x;
    punchReturnTarget = { x: pet.x, y: pet.y };
    slingshot.deactivate();
    pet.flightAge = 0;
    pet.vx = punchedLeft ? -520 : 520;
    pet.vy = 0;
    resetSettleTime();
    pet.squish = 0;
    const punchState = punchedLeft ? State.PUNCHED_LEFT : State.PUNCHED_RIGHT;
    if (fsm.state === punchState) {
      fsm.age = 0;
      fsm.reason = `${source}-punch`;
    } else {
      fsm.transition(punchState, `${source}-punch`);
    }
    syncPetCursor();
    return true;
  }

  function finishReceivedRemoteGrab(reason) {
    if (!remoteGrab) return false;
    movePointToDisplay(pet, remoteGrab.space, selectedDisplay());
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pendingRemoteGrabSpace = {
      u: remoteGrab.space.u,
      v: remoteGrab.space.v
    };
    remoteGrab = null;
    pet.vx = 0;
    pet.vy = 0;
    traceRemoteGrab('owner-apply-stop', {
      reason,
      space: { u: pendingRemoteGrabSpace.u, v: pendingRemoteGrabSpace.v },
      petAfter: { x: pet.x, y: pet.y }
    });
    fsm.transition(State.IDLE, reason);
    return true;
  }

  function finishReceivedRemoteSlingshot(reason) {
    if (!remoteGrab || remoteGrab.action !== 'slingshot') return false;
    movePointToDisplay(pet, remoteGrab.space, selectedDisplay());
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    const velocity = physics.slingshotLaunchVelocity(
      launchAnchorPoint,
      pet
    );
    pendingRemoteGrabSpace = null;
    remoteGrab = null;
    pet.vx = 0;
    pet.vy = 0;
    pet.rotation = 0;
    if (velocity.distance > SLINGSHOT_CONFIG.minimumPull) {
      launch(velocity.vx, velocity.vy);
    } else {
      pet.x = launchAnchorPoint.x;
      pet.y = launchAnchorPoint.y;
      pet.prevX = pet.x;
      pet.prevY = pet.y;
      slingshot.deactivate();
      fsm.transition(State.IDLE, `${reason}-cancelled`);
      resetDesktopInteractionMode();
    }
    return true;
  }

  function updateRemoteGrab(dt) {
    if (!remoteGrab) return false;
    const actor = remoteCharacters.get(remoteGrab.actorPetId);
    if (!actor || actor.presentationMode !== 'desktop') {
      return remoteGrab.action === 'slingshot'
        ? finishReceivedRemoteSlingshot('remote-slingshot-disconnected')
        : finishReceivedRemoteGrab('remote-grab-disconnected');
    }
    if (remoteGrab.action === 'slingshot' &&
        performance.now() - remoteGrab.startedAt >= REMOTE_SLINGSHOT_MAX_DURATION_MS) {
      return finishReceivedRemoteSlingshot('remote-slingshot-timeout');
    }
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vx = 0;
    pet.vy = 0;
    movePointToDisplay(pet, remoteGrab.space, selectedDisplay());
    pet.direction = actor.x < pet.x ? -1 : 1;
    if (remoteGrab.action === 'slingshot') {
      const intendedX = launchAnchorPoint.x - pet.x;
      if (Math.abs(intendedX) < 18) {
        fsm.transition(State.AIM_UP, 'remote-slingshot-vertical');
      } else {
        pet.direction = intendedX < 0 ? -1 : 1;
        fsm.transition(
          intendedX < 0 ? State.AIM_LEFT : State.AIM_RIGHT,
          'remote-slingshot-horizontal'
        );
      }
    }
    return true;
  }

  function updatePunchReaction(dt) {
    if (!punchReturnTarget) {
      fsm.transition(State.IDLE, 'punch-return-missing');
      resetDesktopInteractionMode();
      return;
    }
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vy = 0;
    pet.y = punchReturnTarget.y;
    pet.x += pet.vx * dt;
    pet.vx *= Math.pow(0.94, dt * 60);
    if (fsm.age < PUNCH_KNOCKBACK_DURATION) return;
    pet.vx = 0;
    const dx = punchReturnTarget.x - pet.x;
    if (Math.abs(dx) < 0.5) {
      pet.x = punchReturnTarget.x;
      punchReturnTarget = null;
      fsm.transition(State.IDLE, 'punch-returned');
      resetDesktopInteractionMode();
      return;
    }
    fsm.transition(dx < 0 ? State.WALK_LEFT : State.WALK_RIGHT, 'punch-return-start');
    resetDesktopInteractionMode();
  }

  function movePunchReturn(dt) {
    if (!punchReturnTarget) return false;
    const dx = punchReturnTarget.x - pet.x;
    const step = PUNCH_RETURN_SPEED * dt;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vx = 0;
    pet.vy = 0;
    pet.y = punchReturnTarget.y;
    if (Math.abs(dx) <= step || Math.abs(dx) < 0.5) {
      pet.x = punchReturnTarget.x;
      punchReturnTarget = null;
      fsm.transition(State.IDLE, 'punch-returned');
      resetDesktopInteractionMode();
      return true;
    }
    pet.direction = dx < 0 ? -1 : 1;
    pet.x += pet.direction * step;
    return true;
  }

  return {
    exclusiveReactionActive, applyInteraction, applyLocalDesktopInteraction,
    updateRemoteGrab, updatePunchReaction, movePunchReturn,
    clearObservedRemoteSlingshots, interactionParticles, observedRemoteSlingshots,
    get recovering() { return Boolean(punchReturnTarget); },
    get grabbed() { return Boolean(remoteGrab); },
    get pendingRemoteGrabSpace() { return pendingRemoteGrabSpace; },
    releaseRemoteGrab() { remoteGrab = null; },
    markGrabPublished() { pendingRemoteGrabSpace = null; }
  };
});
