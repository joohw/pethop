'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createDesktopDrawing = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createDesktopDrawing({
  pet, petCollider, motion, sprites, presentation, remoteGrab, launchAnchorPoint, hint,
  ctx, world, petCanvasRenderer, sceneRuntime, remoteCharacterSystem, syncWorldCamera,
  State, aimingStates, PET_RENDER_WIDTH, PET_RENDER_HEIGHT
}) {
  const { fsm, slingshot } = motion;
  const { launchAnchor } = slingshot;
  const { interactionParticles, observedRemoteSlingshots } = motion.interactions;
  const { displayBasePoseForState, displayPoseAge, desktopPoseForState, poseForState,
    hoverInteractionPaused, resolveLocalPose } = sprites;
  const { characters: remoteCharacters } = remoteCharacterSystem;

  function defaultDesktopPublicPose() {
    const basePose = displayBasePoseForState(fsm.state);
    const motionPaused = hoverInteractionPaused();
    return {
      scenePose: desktopPoseForState(fsm.state),
      basePose,
      transform: {
        x: pet.x,
        y: pet.y,
        vx: motionPaused ? 0 : pet.vx,
        vy: motionPaused ? 0 : pet.vy,
        rotation: poseForState(performance.now()).rotation,
        direction: pet.direction,
        width: PET_RENDER_WIDTH,
        height: PET_RENDER_HEIGHT,
        opacity: 1
      }
    };
  }

  function drawDefaultDesktop() {
    const now = performance.now();
    drawLaunchStates();
    drawRemoteCharacters(now);
    drawPet(now);
    drawInteractionParticles();
  }

  function positionHintAboveLaunchPoint() {
    const hintWidth = Math.max(120, hint.offsetWidth);
    const hintHeight = Math.max(32, hint.offsetHeight);
    const halfWidth = Math.min(hintWidth / 2, world.width / 2 - 12);
    const x = Math.max(
      halfWidth + 12,
      Math.min(world.width - halfWidth - 12, launchAnchorPoint.x)
    );
    const y = Math.max(10, launchAnchorPoint.y - 120 - hintHeight);
    hint.style.left = `${x}px`;
    hint.style.top = `${y}px`;
  }

  function isLaunchState(state) {
    return state === State.SLING_READY ||
      aimingStates.has(state);
  }

  function drawStateSlingshot(anchor, petPosition, state, alpha = 0.82) {
    const baseX = anchor.x;
    const baseY = anchor.y + 66;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';

    if (aimingStates.has(state)) {
      ctx.strokeStyle = '#4f2b1c';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(baseX - 25, baseY - 76);
      ctx.lineTo(petPosition.x, petPosition.y + 4);
      ctx.lineTo(baseX + 25, baseY - 76);
      ctx.stroke();
    }

    ctx.strokeStyle = '#6b321c';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(baseX, baseY + 17);
    ctx.lineTo(baseX, baseY - 47);
    ctx.moveTo(baseX, baseY - 40);
    ctx.lineTo(baseX - 28, baseY - 82);
    ctx.moveTo(baseX, baseY - 40);
    ctx.lineTo(baseX + 28, baseY - 82);
    ctx.stroke();

    ctx.strokeStyle = '#c56c32';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(baseX - 4, baseY + 18);
    ctx.lineTo(baseX - 4, baseY - 42);
    ctx.moveTo(baseX - 5, baseY - 43);
    ctx.lineTo(baseX - 29, baseY - 82);
    ctx.moveTo(baseX + 4, baseY - 43);
    ctx.lineTo(baseX + 29, baseY - 82);
    ctx.stroke();
    ctx.restore();
  }

  function activeRemoteSlingshot(remote) {
    const gesture = remoteGrab.current;
    if (gesture?.action === 'slingshot' &&
        gesture.mode === 'desktop' && gesture.targetPetId === remote.petId) {
      return {
        anchor: gesture.startPoint,
        state: aimingStates.has(remote.state) ? remote.state : State.AIM_UP
      };
    }
    const now = performance.now();
    for (const [key, observed] of observedRemoteSlingshots) {
      const actor = remoteCharacters.get(observed.actorPetId);
      if (now >= observed.expiresAt ||
          (actor && actor.presentationMode !== 'desktop') ||
          !remoteCharacters.has(observed.targetPetId)) {
        observedRemoteSlingshots.delete(key);
        continue;
      }
      if (observed.targetPetId === remote.petId) {
        return {
          anchor: observed.anchor,
          state: aimingStates.has(remote.state) ? remote.state : observed.state
        };
      }
    }
    return null;
  }

  function drawLaunchStates() {
    for (const remote of remoteCharacters.values()) {
      const slingshot = activeRemoteSlingshot(remote);
      if (slingshot) {
        drawStateSlingshot(slingshot.anchor, remote, slingshot.state, 0.62);
      }
    }
    if (slingshot.active && isLaunchState(fsm.state)) {
      positionHintAboveLaunchPoint();
      drawStateSlingshot(launchAnchorPoint, pet, fsm.state, 0.88);
    }
  }

  function drawPet(now) {
    const basePose = displayBasePoseForState(fsm.state);
    const image = resolveLocalPose(
      desktopPoseForState(fsm.state),
      basePose,
      displayPoseAge()
    );
    const pose = poseForState(now);
    petCanvasRenderer.drawLocalPet({
      image,
      pet,
      pose,
      grid: sprites.grid,
      collider: sprites.shape || petCollider,
      displayName: presentation.localDisplayName,
      showName: sceneRuntime.active?.sceneId === 'default'
    });
    if (sceneRuntime.active?.sceneId === 'default') {
      presentation.updatePromptBounds = presentation.desktopUpdateStatus.available
        ? petCanvasRenderer.drawLocalUpdatePrompt(
            presentation.desktopUpdateStatus,
            pet.x,
            pet.y + pose.bob
          )
        : null;
    }
  }

  function drawRemoteCharacters(now) {
    petCanvasRenderer.drawRemoteCharacters(remoteCharacterSystem.visibleCharacters(), now);
  }

  function drawInteractionParticles() {
    petCanvasRenderer.drawHeartParticles(interactionParticles);
  }

  function prepareSceneDraw() {
    syncWorldCamera();
    if (slingshot.active && fsm.state === State.SLING_READY) {
      const anchor = launchAnchor();
      pet.x = anchor.x;
      pet.y = anchor.y;
    }
  }

  return {
    defaultDesktopPublicPose, drawDefaultDesktop, prepareSceneDraw, isLaunchState
  };
});
