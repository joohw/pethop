(() => {
  'use strict';

  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d', { alpha: true });
  const hint = document.getElementById('hint');
  const hudRoot = document.getElementById('hud-root');
  const hudPanelLayer = document.getElementById('hud-panel-layer');
  const desktopMockMode = Boolean(window.desktopPet.isDesktopMock);
  const requestRenderFrame = desktopMockMode
    ? (callback) => setTimeout(() => callback(performance.now()), 1000 / 60)
    : (callback) => requestAnimationFrame(callback);
  let localPetId = 'local';
  const presentation = {
    localDisplayName: '我的宠物',
    desktopUpdateStatus: { available: false, installing: false },
    updatePromptBounds: null
  };
  const PET_RADIUS = 58;
  // Grid pixels describe animation geometry; packages normalize visible occupancy.
  // Keep the shared desktop cell stable so switching pets does not resize the world.
  const PET_SIZE = 128;
  const PET_RENDER_HEIGHT = PET_SIZE;
  const PET_RENDER_WIDTH = PET_SIZE * 192 / 208;
  const PET_COLLIDER_PADDING = 2;
  const GRAVITY = 920;
  const SLINGSHOT_CONFIG = window.PetCanvasPhysics.SLINGSHOT_CONFIG;
  const REMOTE_SLINGSHOT_MAX_DURATION_MS = 5000;

  const { State, stateLabels, groups: stateGroups } = window.PetStateModel;
  const airborneStates = stateGroups.airborne;
  const aimingStates = stateGroups.aiming;
  const { basePoseForState, hitPoseStates } = window.PetDesktopPose;

  const world = new window.PetSceneWorld.World({
    x: 0,
    y: 0,
    width: window.innerWidth,
    height: window.innerHeight,
    selectedDisplayId: null,
    primary: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
    displays: [{
      index: 0,
      role: 'primary',
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
      scaleFactor: 1
    }]
  });
  let dpr = Math.max(1, window.devicePixelRatio || 1);
  let hudView = null;
  let hudModel = null;
  let hudPanelHost = null;
  let receivedDesktopBounds = false;
  const petCollider = {
    radiusX: PET_RADIUS,
    radiusY: PET_RADIUS,
    offsetX: 0,
    offsetY: 0
  };
  const initialPetPoint = desktopMockMode ? { x: 320, y: 423 } : { x: 94, y: 423 };
  const launchAnchorPoint = { ...initialPetPoint };
  const pet = {
    x: initialPetPoint.x,
    y: initialPetPoint.y,
    prevX: initialPetPoint.x,
    prevY: initialPetPoint.y,
    vx: 0,
    vy: 0,
    rotation: 0,
    flightAge: 0,
    squish: 0,
    direction: 1,
    idleCountdown: 4,
    walkCountdown: 0,
    reactionAirborne: false,
    wallClingCountdown: 0,
    wallClingAirborne: false
  };

  // World transforms and sprite colliders are queried by the simulation only after setup.
  let motion;
  let input;
  const coordinates = window.createDesktopCoordinates({
    world, pet, petCollider, PET_SIZE,
    movementBounds: window.PetScreenSpace.movementBounds,
    shapeFor: body => canvasPhysics.shapeFor(body)
  });
  const { selectedDisplay, targetForRemote, clampPetToSelectedDisplay,
    pointToNetworkSpace, networkSpaceToPoint, relativePositionInDisplay,
    movePointToDisplay, runCoordinateMappingSelfTest } = coordinates;
  const sprites = window.createDesktopSprites({
    window, pet, petCollider, getMotion: () => motion, getInput: () => input,
    targetForRemote, clampPetToSelectedDisplay, basePoseForState,
    PET_SIZE, PET_RENDER_WIDTH, PET_RENDER_HEIGHT, PET_COLLIDER_PADDING
  });
  const { sprite, remoteFallbackSprite, frameFromAnimation, applyRemoteAsset,
    applyPetProfile, syncActivePetCollider, syncRemoteActiveCollider, localPhysicsShapeFor } = sprites;

  const remoteCharacterSystem = new window.PetCharacterSystem.RemoteCharacterPresentationSystem({
    poseBuffer: new window.PetSceneRuntime.RemoteCharacterPoseBuffer(),
    defaultImage: remoteFallbackSprite,
    defaultCollider: petCollider,
    petSize: PET_SIZE,
    sceneRenderSize: () => null,
    statePlaying: State.PLAYING,
    basePoseForState,
    targetForRemote,
    applyAsset: applyRemoteAsset,
    getActiveScene: () => sceneRuntime.active,
    isSameSceneSession: window.PetSceneRuntime.isSameSceneSession,
    isNetworkSyncedScene: () => false
  });
  const remoteCharacters = remoteCharacterSystem.characters;

  const sceneRegistry = new window.PetSceneRuntime.SceneRegistry();
  const desktopSceneCoordinates = new window.PetSceneRuntime.SceneCoordinateSystem({
    encodePosition: (transform) => {
      const space = pointToNetworkSpace(
        Number(transform?.x) || 0,
        Number(transform?.y) || 0,
        Number(transform?.vx) || 0,
        Number(transform?.vy) || 0
      );
      return {
        x: space.u,
        y: space.v,
        vx: space.velocityU,
        vy: space.velocityV
      };
    },
    decodePosition: (transform) => networkSpaceToPoint({
      u: transform.x,
      v: transform.y,
      velocityU: transform.vx,
      velocityV: transform.vy
    })
  });
  sceneRegistry.register('default', () => new window.PetDefaultScene.DefaultDesktopScene({
    update: dt => motion.updateDefaultDesktop(dt),
    draw: () => drawing.drawDefaultDesktop(),
    publicPose: () => drawing.defaultDesktopPublicPose(),
    coordinates: desktopSceneCoordinates,
    resolveActorCollisions: ({ localEntity, candidates, velocityOverride }) =>
      canvasPhysics?.resolveObstacles(
        localEntity,
        candidates,
        velocityOverride || null
      ) || []
  }));
  const sceneRuntime = new window.PetSceneRuntime.SceneRuntime({
    registry: sceneRegistry,
    publish: () => {},
    localPetId,
    onAuthorityFrame: () => {}
  });
  const petCanvasRenderer = new window.PetCanvasRenderer.PetCanvasRenderer({
    context: ctx,
    petSize: PET_SIZE,
    petWidth: PET_RENDER_WIDTH,
    petHeight: PET_RENDER_HEIGHT,
    states: State,
    stateLabels,
    airborneStates,
    frameFromAnimation,
    basePoseForState,
    getActiveScene: () => sceneRuntime.active,
    isSameSceneSession: window.PetSceneRuntime.isSameSceneSession,
    drawSceneAccessory: () => null
  });
  const worldCamera = new window.PetCanvasEngine.CanvasCamera();
  const worldCanvas = new window.PetCanvasEngine.CanvasViewport({
    camera: worldCamera,
    getViewport: () => window.PetScreenSpace.movementBounds(selectedDisplay())
  });

  function syncWorldCamera() {
    const viewport = window.PetScreenSpace.movementBounds(selectedDisplay());
    const sceneCamera = sceneRuntime.publicCamera();
    worldCamera.setOrigin(
      sceneCamera ? sceneCamera.x : viewport.x,
      sceneCamera ? sceneCamera.y : viewport.y
    );
  }

  const canvasPhysics = new window.PetCanvasPhysics.CanvasPhysicsEngine({
    canvas: worldCanvas,
    getShape: localPhysicsShapeFor,
    collider: petCollider,
    fixedHz: 120,
    gravity: GRAVITY,
    restitution: SLINGSHOT_CONFIG.restitution,
    onImpact: speed => motion.noteImpact(speed)
  });

  motion = window.createDesktopSimulation({
    pet, petCollider, launchAnchorPoint, sprites, coordinates, sceneRuntime, remoteCharacterSystem,
    canvasPhysics, physics: window.PetCanvasPhysics, movementBounds: window.PetScreenSpace.movementBounds,
    stateModel: window.PetStateModel, hitPoseStates, basePoseForState,
    canTransitionPetState: window.PetStateProfile.canTransitionPetState,
    createPetStateMachine: window.createPetStateMachine,
    createSlingshotController: window.createSlingshotController,
    createInteractionController: window.createInteractionController,
    getLocalPetId: () => localPetId,
    traceRemoteGrab, showHint, syncWorldCamera,
    resetDesktopInteractionMode: () => input.resetDesktopInteractionMode(),
    syncPetCursor: () => input.syncPetCursor(),
    cancelPointer: () => input.cancelPointer(),
    GRAVITY, REMOTE_SLINGSHOT_MAX_DURATION_MS
  });
  const { fsm, interactions, slingshot, runFsmSelfTest, ballisticSelfTestPassed } = motion;
  const { interactionParticles, applyInteraction, clearObservedRemoteSlingshots } = interactions;
  const { resetSlingshot, startDefaultSlingshot } = slingshot;
  input = window.bindDesktopInput({
    window, pet, petCollider, motion, coordinates, sceneRuntime, canvasPhysics, remoteCharacters,
    remoteCharacterAt, presentation, hudRoot, hudPanelLayer, getHudModel: () => hudModel,
    desktopMockMode, showHint, traceRemoteGrab, PET_SIZE, REMOTE_SLINGSHOT_MAX_DURATION_MS
  });
  const { activeDesktopTool, isDesktopInteractionLocked, reportClientToolState, remoteGrab,
    setDesktopInteractionModeById, handleClientProviderCommand } = input;
  const drawing = window.createDesktopDrawing({
    pet, petCollider, motion, sprites, presentation, remoteGrab, launchAnchorPoint, hint,
    ctx, world, petCanvasRenderer, sceneRuntime, remoteCharacterSystem, syncWorldCamera,
    State, aimingStates, PET_RENDER_WIDTH, PET_RENDER_HEIGHT
  });
  const { prepareSceneDraw, isLaunchState } = drawing;
  sceneRuntime.start('default', { announce: false, sessionId: 'desktop-default' });

  const spriteEngine = new window.PetAnimation.SpriteEngine({
    isDebugEnabled: () => world.developmentMode === true,
    getSprites: () => {
      const pose = sceneRuntime.publicPose();
      const remoteSprites = petCanvasRenderer.remoteCharacterDebugDescriptors(
        remoteCharacterSystem.visibleCharacters()
      );
      const spriteGeometry = pose?.transform ? {
        transform: pose.transform,
        grid: sprites.grid,
        anchor: sprites.grid.anchor
      } : null;
      if (sceneRuntime.active?.sceneId === 'default') {
        const descriptor = petCanvasRenderer.localSpriteDebugDescriptor(
          canvasPhysics.shapeFor(pet),
          sprites.grid
        );
        return descriptor ? [descriptor, ...remoteSprites] : remoteSprites;
      }
      return spriteGeometry
        ? [{ ...spriteGeometry, collider: pose.collider }, ...remoteSprites]
        : remoteSprites;
    },
    drawDebugSprite: (geometry, enabled) =>
      petCanvasRenderer.drawDevelopmentSpriteGeometry(geometry, enabled)
  });

  const fsmSelfTestPassed = runFsmSelfTest();
  window.__petDebug = {
    frames: 0,
    spriteLoaded: false,
    stateMachine: true,
    selfTestPassed: fsmSelfTestPassed,
    stateCount: Object.values(State).length,
    launchObjectVisible: false,
    stateActionLaunch: true,
    state: fsm.state,
    transitionCount: 0,
    launchPoint: { x: launchAnchorPoint.x, y: launchAnchorPoint.y },
    remoteGrabEvents: []
  };

  function traceRemoteGrab(stage, details = {}) {
    if (world.developmentMode !== true) return;
    const entry = {
      stage,
      at: Math.round(performance.now() * 1000) / 1000,
      ...details
    };
    window.__petDebug.remoteGrabEvents.push(entry);
    window.__petDebug.remoteGrabEvents = window.__petDebug.remoteGrabEvents.slice(-80);
    console.info(`[remote-grab] ${JSON.stringify(entry)}`);
  }

  const coordinateMappingSelfTestPassed = runCoordinateMappingSelfTest();
  window.__petDebug.coordinateMappingSelfTestPassed = coordinateMappingSelfTestPassed;

  let hintTimer = null;

  function showHint(message, duration = 2800) {
    if (hintTimer) clearTimeout(hintTimer);
    hint.textContent = message;
    hint.style.left = '50%';
    hint.style.top = '24px';
    hint.classList.add('show');
    hintTimer = setTimeout(() => {
      hint.classList.remove('show');
      hintTimer = null;
    }, duration);
  }

  function runCollisionEngineSelfTest() {
    const engine = new window.PetCanvasPhysics.CanvasPhysicsEngine({
      canvas: { worldBounds: () => ({ x: -1000, y: -1000, width: 2000, height: 2000 }) },
      getShape: (body) => ({ x: body.x, y: body.y, radiusX: 40, radiusY: 46 }),
      collider: { radiusX: 40, radiusY: 46 },
      onImpact: () => {}
    });
    const local = { x: 0, y: 0, vx: 160, vy: 0, direction: 1 };
    const remote = new Map([['remote', {
      petId: 'remote',
      x: 70,
      y: 0,
      vx: -160,
      vy: 0,
      hit: 0
    }]]);
    const contacts = engine.resolveObstacles(local, remote);
    return contacts.length === 1 &&
      local.x < 0 &&
      local.vx < 160 &&
      engine.collisionCount === 1;
  }

  const collisionEngineSelfTestPassed = runCollisionEngineSelfTest();
  syncActivePetCollider();

  const publisher = window.createDesktopSnapshotPublisher({
    pet, petCollider, motion, world, coordinates,
    publishSnapshot: window.desktopPet.publishSnapshot,
    desktopPublishScheduler: new window.PetNetworkPublishPolicy.NetworkPublishScheduler()
  });

  function receiveRemoteCharacter(snapshot, options = {}) {
    const received = remoteCharacterSystem.receive(snapshot, options);
    if (received) {
      const remote = remoteCharacters.get(snapshot.petId);
      syncRemoteActiveCollider(remote);
      remoteGrab.confirmRelease(snapshot, remote);
    }
    return received;
  }

  function remoteCharacterAt(x, y) {
    return remoteCharacterSystem.hitTest(x, y);
  }

  function resize() {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    positionHud();
  }

  function positionHud() {
    const display = selectedDisplay();
    const movement = window.PetScreenSpace.movementBounds(display);
    const workArea = display?.workArea;
    const anchorArea = workArea && workArea.width > 0 && workArea.height > 0
      ? workArea
      : movement;
    if (!anchorArea || !Number.isFinite(anchorArea.x) || !Number.isFinite(anchorArea.y) ||
        !(anchorArea.width > 0) || !(anchorArea.height > 0)) return;
    if (hudPanelLayer) {
      hudPanelLayer.style.left = `${anchorArea.x}px`;
      hudPanelLayer.style.top = `${anchorArea.y}px`;
      hudPanelLayer.style.width = `${anchorArea.width}px`;
      hudPanelLayer.style.height = `${anchorArea.height}px`;
    }
    if (hudView) {
      hudView.setAnchor(
        anchorArea.x + anchorArea.width / 2,
        anchorArea.y + anchorArea.height - 18,
        anchorArea.width - 24
      );
    }
  }

  function applyClientSnapshot(snapshot) {
    const { petId, displayName } = snapshot.identity;
    if (displayName.trim()) presentation.localDisplayName = displayName.trim();
    if (petId && petId !== localPetId) {
      localPetId = petId;
      sceneRuntime.setLocalPetId(petId);
    }
    presentation.desktopUpdateStatus = snapshot.update;
    if (!presentation.desktopUpdateStatus.available) presentation.updatePromptBounds = null;
    const toolId = snapshot?.tools?.activeId;
    if (typeof toolId !== 'string' || !window.PetClientTools.isClientToolId(toolId)) return;
    if (activeDesktopTool().id === toolId) return;
    setDesktopInteractionModeById(toolId);
  }

  function updateRemotePresentations(dt, now) {
    remoteCharacterSystem.update(dt);
    // Remote scene poses arrive through the global multiplayer playback path.
    // Refresh their resolved animation in every scene, not only during the
    // default desktop physics tick.
    for (const remote of remoteCharacters.values()) syncRemoteActiveCollider(remote);
    remoteGrab.previewRemoteGrab();

    for (let index = interactionParticles.length - 1; index >= 0; index -= 1) {
      const particle = interactionParticles[index];
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 18 * dt;
      if (particle.age >= particle.life) interactionParticles.splice(index, 1);
    }
  }

  function updateDebugFrame() {
    window.__petDebug.frames += 1;
    window.__petDebug.spriteLoaded = sprite.complete && sprite.naturalWidth > 0;
    window.__petDebug.state = fsm.state;
    window.__petDebug.sceneId = sceneRuntime.active?.sceneId || null;
    window.__petDebug.sceneContext = sceneRuntime.activeContext();
    window.__petDebug.transitionCount = fsm.transitionCount;
    window.__petDebug.launchObjectVisible = slingshot.active && isLaunchState(fsm.state);
    window.__petDebug.slingshotActive = slingshot.active;
    window.__petDebug.slingshotFlightModel = 'ballistic';
    window.__petDebug.slingshotReturnMode = 'walk';
    window.__petDebug.ballisticSelfTestPassed = ballisticSelfTestPassed;
    window.__petDebug.trajectoryGuideVisible = false;
    window.__petDebug.launchPoint = { x: launchAnchorPoint.x, y: launchAnchorPoint.y };
    window.__petDebug.pet = { x: pet.x, y: pet.y };
    window.__petDebug.remotePetCount = remoteCharacters.size;
    window.__petDebug.remoteCharacters = [...remoteCharacters.values()].map((remote) => ({
      petId: remote.petId,
      x: remote.x,
      y: remote.y,
      presentationMode: remote.presentationMode,
      authoritySessionId: remote.authoritySessionId,
      authoritySceneTick: remote.authoritySceneTick,
      positionSource: remote.presentationMode === 'scene'
        ? (remote.authoritySessionId ? 'authority-frame' : 'owner-pose')
        : 'desktop-snapshot',
      scenePose: remote.scenePose || null,
      basePose: remote.basePose || null,
      animationName: remote.animationName || null,
      animationCount: remote.animations?.size || 0,
      space: remote.space ? { u: remote.space.u, v: remote.space.v } : null
    }));
    window.__petDebug.petCollisionEngine = true;
    window.__petDebug.collisionEngineSelfTestPassed = collisionEngineSelfTestPassed;
    window.__petDebug.petCollisionCount = canvasPhysics.collisionCount;
    window.__petDebug.desktopUpdatePromptVisible = Boolean(presentation.updatePromptBounds);
    window.__petDebug.activeTool = activeDesktopTool().id;
    window.__petDebug.toolLocked = isDesktopInteractionLocked();
    reportClientToolState();
  }

  function drawDevelopmentDisplayBoundary() {
    const visible = petCanvasRenderer.drawDevelopmentDisplayBoundary(
      window.PetScreenSpace.movementBounds(selectedDisplay()),
      world.developmentMode === true,
      { width: window.innerWidth, height: window.innerHeight }
    );
    window.__petDebug.developmentDisplayBoundaryVisible = visible;
  }

  const renderEngine = new window.PetRenderEngine.CanvasRenderEngine({
    context: ctx,
    canvas: worldCanvas,
    runtime: sceneRuntime,
    getBounds: () => world.bounds,
    updateGlobal: updateRemotePresentations,
    beforeDraw: prepareSceneDraw,
    requestFrame: requestRenderFrame,
    afterFrame: () => {
      drawDevelopmentDisplayBoundary();
      updateDebugFrame();
    }
  });
  renderEngine.registerBranch({
    id: 'desktop',
    matches: (activeScene) => activeScene?.sceneId === 'default',
    afterDraw: ({ now }) => publisher.publishNetworkSnapshot(now)
  });
  renderEngine.registerOverlay({
    id: 'sprite-colliders',
    draw: (frame) => {
      const count = spriteEngine.drawDebug(frame);
      window.__petDebug.developmentCollisionEllipseCount = count;
      window.__petDebug.developmentCollisionEllipseVisible = count > 0;
    }
  });

  const clientChannel = window.petClient;
  const subscriptions = [];
  let disposed = false;
  subscriptions.push(window.desktopPet.onDesktopBounds((value) => {
    const wasMounted = slingshot.active &&
      (fsm.state === State.SLING_READY || fsm.state === State.SLING_MOVING);
    const hadDesktopBounds = receivedDesktopBounds;
    const previousDisplay = hadDesktopBounds ? selectedDisplay() : null;
    const petRelativePosition = previousDisplay
      ? relativePositionInDisplay(pet, previousDisplay)
      : null;
    world.update(value);
    publisher.invalidateTopology();
    receivedDesktopBounds = true;
    resize();
    if (hadDesktopBounds) {
      const nextDisplay = selectedDisplay();
      movePointToDisplay(pet, petRelativePosition, nextDisplay);
      pet.prevX = pet.x;
      pet.prevY = pet.y;
    }
    clampPetToSelectedDisplay();
    if (wasMounted) resetSlingshot(false);
    remoteCharacterSystem.retargetAll();
  }));

  subscriptions.push(window.desktopPet.onPetProfile(applyPetProfile));
  subscriptions.push(window.desktopPet.onCommand((command) => {
    if (command === 'default:slingshot:start') {
      startDefaultSlingshot();
    }
  }));

  subscriptions.push(window.desktopPet.onRemotePet(receiveRemoteCharacter));
  subscriptions.push(window.desktopPet.onRemotePetAssetFailed((failure) => {
    if (failure) remoteCharacterSystem.failAsset(failure.petId, failure.assetHash);
  }));
  subscriptions.push(window.desktopPet.onRemotePetAssetProgress((progress) => {
    if (progress) {
      remoteCharacterSystem.updateAssetProgress(progress.petId, progress.assetHash, progress);
    }
  }));
  subscriptions.push(window.desktopPet.onRemotePetRemoved((petId) => {
    remoteGrab.forget(petId);
    clearObservedRemoteSlingshots(petId);
    remoteCharacterSystem.remove(petId);
  }));
  subscriptions.push(window.desktopPet.onPetInteraction(applyInteraction));
  subscriptions.push(window.desktopPet.onRemoteInteractionCommand(({ targetPetId, action }) => {
    window.desktopPet.sendInteraction(targetPetId, action);
  }));

  subscriptions.push(window.desktopPet.registerClientProvider(handleClientProviderCommand));
  subscriptions.push(clientChannel.subscribe((snapshot) => applyClientSnapshot(snapshot)));
  clientChannel.snapshot().then(snapshot => {
    if (!disposed) applyClientSnapshot(snapshot);
  }).catch((error) => {
    console.error(`CLIENT_SNAPSHOT_FAILED ${error.message}`);
  });
  if (hudRoot) {
    hudModel = new window.PetHudModel.HudModel({ client: clientChannel });
    hudView = new window.PetHud.PetHudView({ root: hudRoot, model: hudModel });
    positionHud();
    if (hudPanelLayer) {
      const toolbarSize = new ResizeObserver(() => {
        const clearance = hudPanelLayer.getBoundingClientRect().bottom - hudRoot.getBoundingClientRect().top;
        hudPanelLayer.style.setProperty('--hud-clearance', `${Math.max(0, clearance)}px`);
      });
      toolbarSize.observe(hudRoot);
      subscriptions.push(() => toolbarSize.disconnect());
      hudPanelHost = new window.PetHudPanelHost.HudPanelHost({
        root: hudPanelLayer,
        model: hudModel
      });
    }
    hudModel.start().catch((error) => {
      console.error(`HUD_START_FAILED ${error.message}`);
    });
  }
  reportClientToolState(true);

  window.addEventListener('pagehide', () => {
    disposed = true;
    renderEngine.stop();
    clearTimeout(hintTimer);
    window.removeEventListener('resize', resize);
    input.dispose();
    hudPanelHost?.dispose();
    hudView?.dispose();
    hudModel?.dispose();
    for (const unsubscribe of subscriptions) unsubscribe();
  }, { once: true });
  window.addEventListener('resize', resize);
  resize();
  clampPetToSelectedDisplay();
  pet.prevX = pet.x;
  pet.prevY = pet.y;
  renderEngine.start();
})();
