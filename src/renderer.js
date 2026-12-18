(() => {
  'use strict';

  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d', { alpha: true });
  const hint = document.getElementById('hint');
  const sprite = new Image();
  sprite.src = '../assets/pet.png';
  const remoteFallbackSprite = createRemotePlaceholder();
  const desktopMockMode = Boolean(window.desktopPet.isDesktopMock);
  const requestRenderFrame = desktopMockMode
    ? (callback) => setTimeout(() => callback(performance.now()), 1000 / 60)
    : (callback) => requestAnimationFrame(callback);
  let localDisplayName = '我的宠物';
  let localPetId = 'local';
  let desktopUpdateStatus = {
    available: false,
    latestVersion: null,
    installing: false,
    phase: null,
    percent: null
  };
  let updatePromptBounds = null;
  let localAnimations = new Map();
  let localPetStates = {};
  let localSpriteGrid = {
    width: 192,
    height: 208,
    anchor: { x: 0.5, y: 198 / 208 }
  };
  let canvasPhysics = null;
  let localPetActor2D = null;
  let localPetCollisionShape2D = null;
  let localProfileLoadToken = 0;
  const localPoseColliders = new Map();
  const { buildAnimationSet, loadAnimationSet } = window.PetAnimation;
  const { NETWORK_GAME_IDS, gameLabel } = window.PetGameCatalog;

  function createRemotePlaceholder() {
    const placeholder = document.createElement('canvas');
    placeholder.width = 192;
    placeholder.height = 208;
    const placeholderContext = placeholder.getContext('2d', { alpha: true });
    const fill = placeholderContext.createLinearGradient(58, 38, 132, 178);
    fill.addColorStop(0, '#ffb13b');
    fill.addColorStop(0.48, '#ff8a24');
    fill.addColorStop(1, '#ed6416');
    placeholderContext.fillStyle = fill;
    placeholderContext.beginPath();
    placeholderContext.moveTo(96, 28);
    placeholderContext.bezierCurveTo(65, 28, 45, 65, 40, 112);
    placeholderContext.bezierCurveTo(35, 160, 57, 184, 96, 184);
    placeholderContext.bezierCurveTo(135, 184, 157, 160, 152, 112);
    placeholderContext.bezierCurveTo(147, 65, 127, 28, 96, 28);
    placeholderContext.closePath();
    placeholderContext.fill();
    const shine = placeholderContext.createLinearGradient(66, 48, 92, 104);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    placeholderContext.fillStyle = shine;
    placeholderContext.beginPath();
    placeholderContext.ellipse(73, 76, 13, 28, 0.45, 0, Math.PI * 2);
    placeholderContext.fill();
    return placeholder;
  }

  function frameFromAnimation(
    animations,
    name,
    elapsed = 0,
    direction = 1,
    fallbackImage = null
  ) {
    return window.PetAnimation.frameFromAnimation(
      animations,
      name,
      elapsed,
      direction,
      fallbackImage || localAnimations.get('idle-right')?.frames[0] ||
        localAnimations.get('idle')?.frames[0] || sprite
    );
  }

  function resolveLocalPose(
    sceneAnimation,
    baseAnimation,
    elapsed = performance.now() / 1000,
    direction = pet.direction
  ) {
    const animation = window.PetStateProfile.resolvePetPoseAnimation(
      localPetStates,
      localAnimations,
      sceneAnimation,
      baseAnimation,
      'idle'
    );
    return frameFromAnimation(localAnimations, animation, elapsed, direction);
  }

  function resolveActiveScenePose(sceneAnimation, baseAnimation, elapsed) {
    const direction = Number(gameRuntime.publicPose()?.transform?.direction) < 0 ? -1 : 1;
    return resolveLocalPose(sceneAnimation, baseAnimation, elapsed, direction);
  }

  const PET_RADIUS = 58;
  // Grid pixels describe animation geometry; packages normalize visible occupancy.
  // Keep the shared desktop cell stable so switching pets does not resize the world.
  const PET_SIZE = 128;
  const PET_RENDER_HEIGHT = PET_SIZE;
  const PET_RENDER_WIDTH = PET_SIZE * 192 / 208;
  const PET_COLLIDER_PADDING = 2;
  const GRAVITY = 920;
  const SLINGSHOT_CONFIG = window.PetCanvasPhysics.SLINGSHOT_CONFIG;
  const MAX_PULL = SLINGSHOT_CONFIG.maxPull;
  const PUNCH_KNOCKBACK_DURATION = 0.34;
  const PUNCH_RETURN_SPEED = 72;
  const HEART_REACTION_DURATION = 1.15;
  const REMOTE_SLINGSHOT_MAX_DURATION_MS = 5000;
  const REMOTE_GRAB_SEND_INTERVAL_MS = 50;

  const { State, stateLabels, groups: stateGroups } = window.PetStateModel;
  const airborneStates = stateGroups.airborne;
  const slingshotFlightStates = stateGroups.slingshotFlight;
  const aimingStates = stateGroups.aiming;
  const wallClingStates = stateGroups.wallCling;
  const draggingStates = stateGroups.dragging;
  const hitPoseStates = new Set([
    State.IMPACT, State.PUNCHED_LEFT, State.PUNCHED_RIGHT
  ]);

  let desktop = {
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
  };
  let dpr = Math.max(1, window.devicePixelRatio || 1);
  let interactive = false;
  let petPackageDragActive = false;
  let petPackageInstallPending = false;
  let pointerMode = null;
  let dragOffset = { x: 0, y: 0 };
  let previousPointer = { x: 0, y: 0 };
  let settleTime = 0;
  let petHovered = false;
  let petHoverStartedAt = 0;
  let updatePromptHovered = false;
  let remoteHovered = null;
  let networkSequence = 0;
  let receivedDesktopBounds = false;
  const desktopPublishScheduler = new window.PetNetworkPublishPolicy.NetworkPublishScheduler();
  const scenePublishScheduler = new window.PetNetworkPublishPolicy.NetworkPublishScheduler();
  let networkTopology = null;
  let networkTopologyDirty = true;
  let slingshotActive = false;
  let slingshotLaunched = false;
  let punchReturnTarget = null;
  let remoteGrab = null;
  let remoteGrabGesture = null;
  let remoteGrabTimer = null;
  let remoteGrabChangeTimer = null;
  let releasedRemoteGrabPreview = null;
  const observedRemoteSlingshots = new Map();
  let pendingRemoteGrabSpace = null;
  const desktopInteractionModes = [
    { action: 'grab', label: '抓取', instruction: '按住拖动' },
    { action: 'punch', label: '捶打', instruction: '左键锤一下' },
    { action: 'heart', label: '爱心', instruction: '左键送爱心' },
    { action: 'slingshot', label: '弹弓', instruction: '左键拖动瞄准' }
  ];
  let desktopInteractionModeIndex = 0;
  let interactionWheelDelta = 0;
  let interactionWheelResetTimer = null;

  const NETWORK_SYNCED_GAME_IDS = new Set(NETWORK_GAME_IDS);
  const advertisedGameSessions = new Map();
  const advertisedSceneStates = new Map();
  const interactionParticles = [];
  const petCollider = {
    radiusX: PET_RADIUS,
    radiusY: PET_RADIUS,
    offsetX: 0,
    offsetY: 0
  };
  const remotePetSystem = new window.PetRemoteSystem.RemotePetPresentationSystem({
    poseBuffer: new window.PetGameRuntime.RemoteScenePoseBuffer(),
    defaultImage: remoteFallbackSprite,
    defaultCollider: petCollider,
    petSize: PET_SIZE,
    sceneRenderSize: (sceneId) => {
      const pose = gameRuntime.publicPose();
      if (pose?.sceneId !== sceneId) return null;
      return {
        width: Number(pose.transform?.width),
        height: Number(pose.transform?.height)
      };
    },
    statePlaying: State.PLAYING,
    basePoseForState,
    targetForRemote,
    applyAsset: applyRemoteAsset,
    getActiveScene: () => gameRuntime.active,
    isSameSceneSession: window.PetGameRuntime.isSameSceneSession,
    isNetworkSyncedScene: (sceneId) => NETWORK_SYNCED_GAME_IDS.has(sceneId)
  });
  const remotePets = remotePetSystem.pets;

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

  class PetStateMachine {
    constructor() {
      this.state = State.IDLE;
      this.previous = null;
      this.age = 0;
      this.reason = 'startup';
      this.transitionCount = 0;
    }

    transition(next, reason = '') {
      if (!stateLabels[next]) throw new Error(`Unknown pet state: ${next}`);
      if (next === this.state) return;
      const fromProfileState = basePoseForState(this.state);
      const toProfileState = basePoseForState(next);
      if (!window.PetStateProfile.canTransitionPetState(
        localPetStates,
        fromProfileState,
        toProfileState
      )) return false;
      if (punchReturnTarget &&
          reason !== 'local-punch' &&
          reason !== 'remote-punch' &&
          reason !== 'punch-return-start') {
        return false;
      }
      if (this.state === State.HEART &&
          this.age <= HEART_REACTION_DURATION &&
          reason !== 'self-test' && reason !== 'self-test-complete') {
        return false;
      }
      const remoteInteractionTransition = reason.startsWith('remote-grab') ||
        reason.startsWith('remote-slingshot');
      if (remoteGrab && !remoteInteractionTransition) remoteGrab = null;
      this.previous = this.state;
      this.state = next;
      this.age = 0;
      this.reason = reason;
      this.transitionCount += 1;
      syncActivePetCollider();

      if (next === State.IDLE) {
        pet.idleCountdown = 2.2 + Math.random() * 5.5;
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
      } else if (next === State.WALK_LEFT || next === State.WALK_RIGHT) {
        pet.direction = next === State.WALK_LEFT ? -1 : 1;
        pet.walkCountdown = 2.2 + Math.random() * 5.5;
        pet.vx = 0;
        pet.vy = 0;
      } else if (next === State.LANDING) {
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
        pet.squish = 1;
      } else if (next === State.DIZZY || next === State.SLEEP) {
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
      } else if (wallClingStates.has(next)) {
        pet.direction = next === State.WALL_CLING_LEFT ? -1 : 1;
        pet.wallClingCountdown = 1.4 + Math.random() * 1.8;
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
      } else if (next === State.SLING_READY) {
        pet.direction = 1;
        pet.rotation = 0;
      }
    }

    tick(dt) {
      this.age += dt;
    }

    setDragDirection(dx, dy) {
      const threshold = 1.4;
      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) {
        this.transition(State.DRAG_HOLD, 'pointer-hold');
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        pet.direction = dx < 0 ? -1 : 1;
        this.transition(dx < 0 ? State.DRAG_LEFT : State.DRAG_RIGHT, 'pointer-horizontal');
      } else {
        this.transition(dy < 0 ? State.DRAG_UP : State.DRAG_DOWN, 'pointer-vertical');
      }
    }

    syncAirborne() {
      if (slingshotActive && slingshotLaunched) {
        if (pet.vx !== 0) pet.direction = pet.vx < 0 ? -1 : 1;
        this.transition(
          pet.direction < 0 ? State.FLY_LEFT : State.FLY_RIGHT,
          'slingshot-horizontal-direction'
        );
        return;
      }
      pet.direction = pet.vx < 0 ? -1 : 1;
      if (pet.vy < -35) {
        this.transition(pet.vx < 0 ? State.FLY_RISE_LEFT : State.FLY_RISE_RIGHT, 'velocity-rising');
      } else {
        this.transition(pet.vx < 0 ? State.FLY_FALL_LEFT : State.FLY_FALL_RIGHT, 'velocity-falling');
      }
    }
  }

  const fsm = new PetStateMachine();
  const gameRegistry = new window.PetGameRuntime.GameRegistry();
  const desktopSceneCoordinates = new window.PetGameRuntime.SceneCoordinateSystem({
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
  gameRegistry.register('default', () => new window.PetDefaultScene.DefaultDesktopScene({
    update: updateDefaultDesktop,
    draw: drawDefaultDesktop,
    publicPose: defaultDesktopPublicPose,
    coordinates: desktopSceneCoordinates,
    resolveActorCollisions: ({ localEntity, candidates, velocityOverride }) =>
      canvasPhysics?.resolveObstacles(
        localEntity,
        candidates,
        velocityOverride || null
      ) || []
  }));
  gameRegistry.register('runner', (options) => new window.PetRunnerGame.RunnerGame({
    ...options,
    viewport: () => window.PetScreenSpace.movementBounds(selectedDisplay()),
    sprite,
    resolvePose: resolveActiveScenePose,
    onFinish: options.authorityReplica ? () => {} : (result) => gameRuntime.publishSceneEvent(
      'player.hit', {
      score: result.score,
      elapsed: result.elapsed,
      hitCount: result.hitCount
      }
    )
  }));
  gameRegistry.register('ski-adventure', (options) =>
    new window.PetSkiAdventure.SkiAdventureGame({
      ...options,
      viewport: () => selectedDisplay(),
      sprite,
      resolvePose: resolveActiveScenePose,
      onPlayerDeath: options.authorityReplica ? () => {} : (result) =>
        gameRuntime.publishSceneEvent('player.death', {
        score: result.score,
        distance: result.distance,
        deathCount: result.deathCount
        })
    })
  );
  const gameRuntime = new window.PetGameRuntime.SceneCoordinator({
    registry: gameRegistry,
    publish: (event) => {
      if (NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
        if (event.kind === 'session.start') {
          advertisedGameSessions.set(event.gameId, event);
        }
      }
      window.desktopPet.sendGameEvent(event);
    },
    localPetId,
    onAuthorityFrame: applyAuthorityFrame,
    onExit: () => restoreDefaultScene('scene-exit')
  });
  let developmentSceneBot = null;
  gameRuntime.start('default', { announce: false, sessionId: 'desktop-default' });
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
    getActiveScene: () => gameRuntime.active,
    isSameSceneSession: window.PetGameRuntime.isSameSceneSession,
    drawSceneAccessory: (context, remote) =>
      gameRuntime.drawRemoteAccessory(context, remote),
    sceneLabelForId: gameLabel
  });
  const worldCamera = new window.PetCanvasEngine.CanvasCamera();
  const worldCanvas = new window.PetCanvasEngine.CanvasViewport({
    camera: worldCamera,
    getViewport: () => window.PetScreenSpace.movementBounds(selectedDisplay())
  });

  function syncWorldCamera() {
    const viewport = window.PetScreenSpace.movementBounds(selectedDisplay());
    const sceneCamera = gameRuntime.publicCamera();
    worldCamera.setOrigin(
      sceneCamera ? sceneCamera.x : viewport.x,
      sceneCamera ? sceneCamera.y : viewport.y
    );
  }

  function loadImageSource(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.addEventListener('load', () => resolve(image), { once: true });
      image.addEventListener('error', () => reject(new Error('宠物帧解码失败')), { once: true });
      image.src = source;
    });
  }
  const spriteEngine = new window.PetAnimation.SpriteEngine({
    isDebugEnabled: () => desktop.developmentMode === true,
    getSprites: () => {
      const pose = gameRuntime.publicPose();
      const remoteSprites = petCanvasRenderer.remoteSpriteDebugDescriptors(
        remotePetSystem.visiblePets()
      );
      const spriteGeometry = pose?.transform ? {
        transform: pose.transform,
        grid: localSpriteGrid,
        anchor: localSpriteGrid.anchor
      } : null;
      if (gameRuntime.active?.gameId === 'default') {
        const descriptor = petCanvasRenderer.localSpriteDebugDescriptor(
          canvasPhysics.shapeFor(pet),
          localSpriteGrid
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

  function isSpecialSceneActive() {
    return Boolean(gameRuntime.active && gameRuntime.active.gameId !== 'default');
  }

  function isKeyboardGameActive() {
    return isSpecialSceneActive();
  }

  function restoreDefaultScene(reason = 'scene-exit') {
    developmentSceneBot = null;
    pointerMode = null;
    slingshotActive = false;
    slingshotLaunched = false;
    window.desktopPet.clearPose();
    fsm.transition(State.IDLE, reason);
    gameRuntime.start('default', { announce: false, sessionId: 'desktop-default' });
    syncRemoteScenePresentations();
    window.desktopPet.setGameInputMode(false);
    syncPetCursor();
    setInteractive(petHovered || Boolean(remoteHovered));
  }

  function attachDevelopmentSceneBot() {
    const gameId = gameRuntime.active?.gameId;
    if (desktop.simulatedPlayersEnabled !== true ||
        (gameId !== 'runner' && gameId !== 'ski-adventure') ||
        !gameRuntime.isAuthority()) return false;
    const petId = `development-${gameId}-bot`;
    const actor = gameRuntime.ensureLocalSimulationActor(petId, {
      displayName: '模拟玩家',
      setup: gameId === 'ski-adventure'
        ? (game) => {
            game.player.x += 180;
            game.player.y = game.terrainY(game.player.x) - game.player.height;
            game.syncPhysicsFromPlayer();
          }
        : undefined
    });
    if (!actor) return false;
    developmentSceneBot = {
      actor,
      gameId,
      petId,
      sessionId: gameRuntime.active.sessionId,
      started: false,
      nextJumpAt: 0,
      rotateStopAt: 0,
      rotateDirection: 1
    };
    return true;
  }

  function updateDevelopmentSceneBot(now) {
    const bot = developmentSceneBot;
    const active = gameRuntime.active;
    if (!bot || !active || active.gameId !== bot.gameId ||
        active.sessionId !== bot.sessionId) return;
    const game = bot.actor.game;
    if (!bot.started) {
      if (active.game.state !== 'playing') return;
      if (bot.gameId === 'runner') {
        game.configureSimulation?.({
          worldX: Number(active.game.player?.x) + 180,
          obstacleCollisions: false
        });
      }
      bot.started = true;
      bot.nextJumpAt = now + 500;
    }
    if (bot.rotateStopAt > 0 && now >= bot.rotateStopAt) {
      const control = bot.rotateDirection < 0 ? 'rotate-backward' : 'rotate-forward';
      game.handleInput?.({ control, phase: 'stop' }, {
        source: 'simulation',
        petId: bot.petId
      });
      bot.rotateStopAt = 0;
      bot.rotateDirection *= -1;
    }
    if (now < bot.nextJumpAt || !game.player?.grounded ||
        game.hitTimer > 0 || game.deathTimer > 0) return;
    game.handleInput?.({ control: 'jump', phase: 'trigger' }, {
      source: 'simulation',
      petId: bot.petId
    });
    if (bot.gameId === 'ski-adventure') {
      const control = bot.rotateDirection < 0 ? 'rotate-backward' : 'rotate-forward';
      game.handleInput?.({ control, phase: 'start' }, {
        source: 'simulation',
        petId: bot.petId
      });
      bot.rotateStopAt = now + 260;
    }
    bot.nextJumpAt = now + (bot.gameId === 'runner' ? 1200 : 1600);
  }

  function startGameMode(gameId, options = {}) {
    finishRemoteGrabGesture();
    pointerMode = null;
    setPetHovered(false);
    syncPetCursor();
    setInteractive(true);
    window.desktopPet.setGameInputMode(true);
    if (NETWORK_SYNCED_GAME_IDS.has(gameId)) {
      fsm.transition(State.PLAYING, `game-enter:${gameId}`);
    }
    const advertisedSession = NETWORK_SYNCED_GAME_IDS.has(gameId)
      ? advertisedGameSessions.get(gameId)
      : null;
    const requestedSessionId = options.joinSessionId || null;
    if (advertisedSession &&
        !options.sessionId &&
        (!requestedSessionId || advertisedSession.sessionId === requestedSessionId)) {
      if (gameRuntime.active?.gameId === advertisedSession.gameId &&
          gameRuntime.active?.sessionId === advertisedSession.sessionId) {
        syncRemoteScenePresentations();
        attachDevelopmentSceneBot();
        return;
      }
      if (gameRuntime.join(advertisedSession)) {
        applyAdvertisedSceneState(advertisedSession);
        syncRemoteScenePresentations();
        attachDevelopmentSceneBot();
        return;
      }
    }
    gameRuntime.start(gameId, options);
    syncRemoteScenePresentations();
    attachDevelopmentSceneBot();
  }

  function joinRemoteGame({ targetPetId, gameId, sessionId } = {}) {
    if (!NETWORK_SYNCED_GAME_IDS.has(gameId) ||
        typeof targetPetId !== 'string' ||
        typeof sessionId !== 'string') return;
    const remote = remotePets.get(targetPetId);
    const advertisedSession = advertisedGameSessions.get(gameId);
    if (!remote ||
        remote.sceneId !== gameId ||
        remote.sessionId !== sessionId ||
        advertisedSession?.sessionId !== sessionId) {
      showHint('这个游戏会话已经结束或暂时无法加入');
      return;
    }
    startGameMode(gameId, { joinSessionId: sessionId });
  }

  function stopGameMode(reason = 'user-exit') {
    if (!gameRuntime.active || gameRuntime.active.gameId === 'default') return;
    gameRuntime.stop(reason);
    restoreDefaultScene('game-exit');
  }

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
    slingshotActive = true;
    slingshotLaunched = true;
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
    slingshotActive = false;
    slingshotLaunched = false;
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
    if (desktop.developmentMode !== true) return;
    const entry = {
      stage,
      at: Math.round(performance.now() * 1000) / 1000,
      ...details
    };
    window.__petDebug.remoteGrabEvents.push(entry);
    window.__petDebug.remoteGrabEvents = window.__petDebug.remoteGrabEvents.slice(-80);
    console.info(`[remote-grab] ${JSON.stringify(entry)}`);
  }

  function displays() {
    return Array.isArray(desktop.displays) && desktop.displays.length
      ? desktop.displays
      : [{
          index: 0,
          role: 'primary',
          x: desktop.primary.x,
          y: desktop.primary.y,
          width: desktop.primary.width,
          height: desktop.primary.height,
          scaleFactor: 1
        }];
  }

  function displayAtPoint(x, y) {
    return displays().find((display) =>
      x >= display.x && x < display.x + display.width &&
      y >= display.y && y < display.y + display.height
    ) || displays()[0];
  }

  function selectedDisplay() {
    return displays().find((display) =>
      String(display.id) === String(desktop.selectedDisplayId)
    ) || displays().find((display) => display.role === 'primary') || displays()[0];
  }

  function relativePositionInDisplay(point, display, collider = petCollider) {
    return window.PetScreenSpace.pointToRelative(point, display, collider, PET_SIZE / 2);
  }

  function displayForRemote(remote) {
    return displays().find((display) => String(display.id) === String(remote?.targetDisplayId)) ||
      selectedDisplay();
  }

  function movePointToDisplay(point, relativePosition, display, collider = petCollider) {
    Object.assign(
      point,
      window.PetScreenSpace.relativeToPoint(
        relativePosition,
        display,
        collider,
        PET_SIZE / 2
      )
    );
  }

  function measureImageCollider(image) {
    if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
    const outlineCanvas = document.createElement('canvas');
    outlineCanvas.width = image.naturalWidth;
    outlineCanvas.height = image.naturalHeight;
    const outlineContext = outlineCanvas.getContext('2d', { willReadFrequently: true });
    outlineContext.drawImage(image, 0, 0);
    const pixels = outlineContext.getImageData(
      0,
      0,
      outlineCanvas.width,
      outlineCanvas.height
    ).data;
    let left = outlineCanvas.width;
    let top = outlineCanvas.height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < outlineCanvas.height; y += 1) {
      for (let x = 0; x < outlineCanvas.width; x += 1) {
        if (pixels[(y * outlineCanvas.width + x) * 4 + 3] <= 8) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < left || bottom < top) return null;

    const scaleX = PET_RENDER_WIDTH / outlineCanvas.width;
    const scaleY = PET_RENDER_HEIGHT / outlineCanvas.height;
    return {
      radiusX: Math.min(
        PET_RENDER_WIDTH / 2,
        (right - left + 1) * scaleX / 2 + PET_COLLIDER_PADDING
      ),
      radiusY: Math.min(
        PET_RENDER_HEIGHT / 2,
        (bottom - top + 1) * scaleY / 2 + PET_COLLIDER_PADDING
      ),
      offsetX: ((left + right + 1) / 2 - outlineCanvas.width / 2) * scaleX,
      offsetY: ((top + bottom + 1) / 2 - outlineCanvas.height / 2) * scaleY
    };
  }

  function updatePetColliderFromSprite() {
    const measured = measureImageCollider(sprite);
    if (!measured) return;
    localPoseColliders.set('single-image-fallback', measured);
    rebuildPetCollider();
  }

  function updateLocalPoseCollider(pose, image) {
    const measured = measureImageCollider(image);
    if (!measured) return;
    localPoseColliders.set(pose, measured);
    rebuildPetCollider();
  }

  function rebuildPetCollider() {
    const merged = window.PetScreenSpace.mergeColliders(
      [...localPoseColliders.values()],
      petCollider
    );
    if (!merged) return;
    Object.assign(petCollider, merged);
    localPetCollisionShape2D?.setShape(petCollider);
    clampPetToSelectedDisplay();
  }

  function ensureLocalPetActor2D() {
    if (localPetActor2D && localPetCollisionShape2D) return localPetActor2D;
    const { Actor2D, CollisionShape2D } = window.PetSceneGraph;
    localPetActor2D = new Actor2D({ name: 'local-pet', body: pet });
    localPetCollisionShape2D = localPetActor2D.add(new CollisionShape2D({
      name: 'collision',
      shape: petCollider
    }));
    return localPetActor2D;
  }

  function localPhysicsShapeFor(body) {
    const actor = ensureLocalPetActor2D();
    const pose = poseForState(performance.now());
    actor.bindBody(body).syncBodyPosition({ yOffset: pose.bob });
    actor.rotation = pose.rotation;
    actor.scaleX = pose.flip ? -pose.sx : pose.sx;
    actor.scaleY = pose.sy;
    return localPetCollisionShape2D.worldShape();
  }

  function syncActivePetCollider() {
    if (!canvasPhysics) return;
    ensureLocalPetActor2D();
    const profileState = displayBasePoseForState(fsm.state);
    const animationName = window.PetStateProfile.animationForPetState(
      localPetStates,
      profileState,
      profileState || 'idle',
      pet.direction
    );
    const collisionState = window.PetAnimation.collisionStateFromAnimation(
      localAnimations,
      animationName,
      displayPoseAge(),
      pet.direction,
      localPetStates?.[profileState]?.collider || window.PetStateProfile.DEFAULT_COLLIDER
    );
    localPetCollisionShape2D.enabled = collisionState.enabled;
    if (collisionState.shape) localPetCollisionShape2D.setShape(window.PetStateProfile.scalePetCollider(
      collisionState.shape,
      PET_RENDER_WIDTH,
      PET_RENDER_HEIGHT
    ));
  }

  function syncRemoteActiveCollider(remote) {
    if (!remote) return;
    const basePose = remote.basePose || basePoseForState(remote.state);
    const scenePose = remote.presentationMode === 'scene'
      ? remote.scenePose
      : null;
    // Resolve the exact same scene-first pose contract as the local player.
    // The resolved name drives both the sprite and its active collision shape.
    remote.animationName = window.PetStateProfile.resolvePetPoseAnimation(
      remote.profileStates,
      remote.animations,
      scenePose,
      basePose,
      'idle'
    );
    const colliderState = remote.profileStates?.[scenePose] ||
      remote.profileStates?.[basePose] ||
      remote.profileStates?.idle;
    const animationElapsed = remote.animationElapsedOffset +
      (performance.now() - remote.animationStartedAt) / 1000;
    const collisionState = window.PetAnimation.collisionStateFromAnimation(
      remote.animations,
      remote.animationName,
      animationElapsed,
      remote.direction,
      colliderState?.collider || window.PetStateProfile.DEFAULT_COLLIDER
    );
    remote.activeCollider = collisionState.shape
      ? window.PetStateProfile.scalePetCollider(
        collisionState.shape,
        PET_RENDER_WIDTH,
        PET_RENDER_HEIGHT
      )
      : null;
  }

  function clampPetToSelectedDisplay() {
    const display = selectedDisplay();
    const movement = window.PetScreenSpace.movementBounds(display);
    const shape = canvasPhysics.shapeFor(pet);
    const minX = movement.x + shape.radiusX;
    const maxX = movement.x + movement.width - shape.radiusX;
    const minY = movement.y + shape.radiusY;
    const maxY = movement.y + movement.height - shape.radiusY;
    const targetX = Math.max(minX, Math.min(maxX, shape.x));
    const targetY = Math.max(minY, Math.min(maxY, shape.y));
    pet.x += targetX - shape.x;
    pet.y += targetY - shape.y;
  }

  function travelBounds(display, collider) {
    return window.PetScreenSpace.travelBounds(display, collider, PET_SIZE / 2);
  }

  function pointToNetworkSpace(x, y, vx, vy) {
    // Local pets are owned by the selected display. Do not infer the display
    // from virtual-desktop coordinates: gaps and macOS display origins can
    // otherwise select a different screen.
    const display = selectedDisplay();
    const travel = travelBounds(display, petCollider);
    return {
      displayIndex: display.index,
      displayRole: display.role,
      displayWidth: display.width,
      displayHeight: display.height,
      petWidth: petCollider.radiusX * 2,
      petHeight: petCollider.radiusY * 2,
      u: Math.max(0, Math.min(1, (x - travel.minX) / travel.width)),
      v: Math.max(0, Math.min(1, (y - travel.minY) / travel.height)),
      velocityU: vx / travel.width,
      velocityV: vy / travel.height
    };
  }

  function mapNetworkSpaceToDisplay(space, display, collider) {
    return window.PetScreenSpace.mapNetworkSpace(
      space,
      display,
      collider,
      PET_SIZE / 2
    );
  }

  function networkSpaceToPoint(space, targetDisplayId = null, collider = petCollider) {
    const available = displays();
    let display = targetDisplayId === null
      ? null
      : available.find((candidate) => candidate.id === targetDisplayId);
    if (!display) {
      display = available.find((candidate) =>
        candidate.role === space.displayRole && candidate.index === space.displayIndex
      );
    }
    if (!display && space.displayRole === 'primary') {
      display = available.find((candidate) => candidate.role === 'primary');
    }
    if (!display) {
      const secondary = available.filter((candidate) => candidate.role === 'secondary');
      display = secondary[Math.min(Number(space.displayIndex) || 0, secondary.length - 1)] ||
        available.find((candidate) => candidate.role === 'primary') ||
        available[0];
    }
    return mapNetworkSpaceToDisplay(space, display, collider);
  }

  function targetForRemote(remote) {
    const sameSceneSession = remote.presentationMode === 'scene' &&
      remote.sceneTransform &&
      gameRuntime.active?.gameId === remote.sceneId &&
      gameRuntime.active?.sessionId === remote.sessionId;
    if (sameSceneSession) {
      const transform = gameRuntime.decodeRemoteTransform({
        sceneId: remote.sceneId,
        sessionId: remote.sessionId,
        transform: remote.sceneTransform
      });
      if (transform) return transform;
    }
    return networkSpaceToPoint(
        remote.space,
        remote.targetDisplayId,
        remote.collider
      );
  }

  function runCoordinateMappingSelfTest() {
    const sourceDisplay = { x: 0, y: 0, width: 1440, height: 900 };
    const targetDisplay = { x: 0, y: 0, width: 1920, height: 1080 };
    const collider = { radiusX: 38, radiusY: 42, offsetX: 3, offsetY: -2 };
    const sourceTravel = travelBounds(sourceDisplay, collider);
    const targetTravel = travelBounds(targetDisplay, collider);
    const mapped = mapNetworkSpaceToDisplay({
      u: 1,
      v: 1,
      velocityU: 0.25,
      velocityV: -0.5
    }, targetDisplay, collider);
    return sourceTravel.width === sourceDisplay.width - collider.radiusX * 2 &&
      sourceTravel.height === sourceDisplay.height - collider.radiusY * 2 &&
      Math.abs(mapped.x - (targetTravel.minX + targetTravel.width)) < 0.001 &&
      Math.abs(mapped.y - (targetTravel.minY + targetTravel.height)) < 0.001 &&
      Math.abs(mapped.vx - targetTravel.width * 0.25) < 0.001 &&
      Math.abs(mapped.vy + targetTravel.height * 0.5) < 0.001;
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

  function spriteGridForRuntimeProfile(runtimePet) {
    const profileSprite = runtimePet?.sprite || {};
    const anchorX = Number(profileSprite.anchor?.x);
    const anchorY = Number(profileSprite.anchor?.y);
    return {
      width: Math.max(1, Number(profileSprite.cellWidth) || 192),
      height: Math.max(1, Number(profileSprite.cellHeight) || 208),
      anchor: {
        x: Math.max(0, Math.min(1, Number.isFinite(anchorX) ? anchorX : 0.5)),
        y: Math.max(0, Math.min(1, Number.isFinite(anchorY) ? anchorY : 198 / 208))
      }
    };
  }

  function applyRemoteAsset(remote, asset) {
    if (!asset?.dataUrl || asset.hash === remote.assetHash) return false;
    const assetHash = asset.hash;
    const changedExistingAsset = Boolean(remote.assetHash);
    remote.pendingAssetHash = assetHash;
    if (changedExistingAsset) {
      remote.statusLabel = '正在切换宠物…';
      remote.statusExpiresAt = performance.now() + 15000;
    }
    const runtimeProfile = window.PetStateProfile.canonicalRuntimeProfile(asset.profile);
    const loadAnimations = asset.mimeType === 'application/zip'
      ? loadAnimationSet(runtimeProfile, loadImageSource)
      : loadImageSource(asset.dataUrl).then((image) => {
        remote.image = image;
        return buildAnimationSet(image, runtimeProfile);
      });
    loadAnimations.then((animations) => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.assetHash = assetHash;
      remote.pendingAssetHash = null;
      remote.animations = animations;
      remote.profileStates = runtimeProfile?.states || {};
      remote.spriteGrid = spriteGridForRuntimeProfile(runtimeProfile);
      const colliders = [...remote.animations.values()]
        .flatMap((animation) => animation.frames)
        .map((frame) => measureImageCollider(frame))
        .filter(Boolean);
      remote.collider = window.PetScreenSpace.mergeColliders(colliders) || {
        radiusX: PET_SIZE / 2,
        radiusY: PET_SIZE / 2,
        offsetX: 0,
        offsetY: 0
      };
      syncRemoteActiveCollider(remote);
      const corrected = targetForRemote(remote);
      remote.x = corrected.x;
      remote.y = corrected.y;
      remote.targetX = corrected.x;
      remote.targetY = corrected.y;
      remote.vx = corrected.vx;
      remote.vy = corrected.vy;
      window.PetRemoteSystem.completeRemoteAssetStatus(remote, {
        changedExistingAsset,
        skinName: asset.profile?.name,
        now: performance.now()
      });
    }).catch(() => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.pendingAssetHash = null;
      window.PetRemoteSystem.failRemoteAssetStatus(remote, {
        changedExistingAsset,
        now: performance.now()
      });
    });
    return true;
  }

  function receiveRemotePet(snapshot, options = {}) {
    const received = remotePetSystem.receive(snapshot, options);
    if (received) {
      const remote = remotePets.get(snapshot.petId);
      syncRemoteActiveCollider(remote);
      const preview = releasedRemoteGrabPreview;
      const newerThanPreview = preview?.mode !== 'scene' && preview &&
        preview.targetPetId === snapshot.petId &&
        Number(snapshot.seq) > preview.afterSeq;
      const authoritativeRelease = newerThanPreview && (
        preview.action === 'slingshot' || (
          Math.abs(Number(snapshot.space?.u) - preview.space.u) < 0.0001 &&
          Math.abs(Number(snapshot.space?.v) - preview.space.v) < 0.0001
        )
      );
      if (authoritativeRelease) {
        remote.motionSamples = remote.motionSamples.slice(-1);
        const anchor = targetForRemote(remote);
        remote.x = anchor.x;
        remote.y = anchor.y;
        remote.targetX = anchor.x;
        remote.targetY = anchor.y;
        traceRemoteGrab('initiator-confirm-snapshot', {
          petId: snapshot.petId,
          seq: Number(snapshot.seq),
          space: { u: Number(snapshot.space?.u), v: Number(snapshot.space?.v) },
          point: { x: anchor.x, y: anchor.y }
        });
        releasedRemoteGrabPreview = null;
      }
    }
    return received;
  }

  function applyPetProfile(profile) {
    if (!profile?.pet?.dataUrl) return;
    const loadToken = ++localProfileLoadToken;
    localPoseColliders.clear();
    const runtimePet = window.PetStateProfile.canonicalRuntimeProfile(profile.pet);
    localPetStates = runtimePet.states || {};
    localSpriteGrid = spriteGridForRuntimeProfile(runtimePet);
    syncActivePetCollider();
    if (profile.formatVersion === 4 || profile.formatVersion === 5) {
      loadAnimationSet(runtimePet, loadImageSource).then((animations) => {
        if (loadToken !== localProfileLoadToken) return;
        localAnimations = animations;
        for (const [name, animation] of localAnimations) {
          for (const [index, frame] of animation.frames.entries()) {
            updateLocalPoseCollider(`${name}:${index}`, frame);
          }
        }
        window.__petDebug.spriteLoaded = true;
      }).catch(() => {
        if (loadToken === localProfileLoadToken) window.__petDebug.spriteLoaded = false;
      });
      return;
    }
    sprite.addEventListener('load', () => {
      if (loadToken !== localProfileLoadToken) return;
      localAnimations = buildAnimationSet(sprite, runtimePet);
      for (const [name, animation] of localAnimations) {
        for (const [index, frame] of animation.frames.entries()) {
          updateLocalPoseCollider(`${name}:${index}`, frame);
        }
      }
    }, { once: true });
    sprite.src = profile.pet.dataUrl;
  }

  function remotePetAt(x, y) {
    const point = isSpecialSceneActive()
      ? worldCanvas.canvasToWorld({ x, y })
      : { x, y };
    return remotePetSystem.hitTest(point.x, point.y);
  }

  function publishNetworkSnapshot(now) {
    const networkPose = gameRuntime.publicNetworkPose();
    const encoded = networkPose?.transform;
    const display = selectedDisplay();
    const space = pendingRemoteGrabSpace
      ? {
          displayIndex: display.index,
          displayRole: display.role,
          displayWidth: display.width,
          displayHeight: display.height,
          petWidth: petCollider.radiusX * 2,
          petHeight: petCollider.radiusY * 2,
          u: pendingRemoteGrabSpace.u,
          v: pendingRemoteGrabSpace.v,
          velocityU: 0,
          velocityV: 0
        }
      : encoded
        ? {
          displayIndex: display.index,
          displayRole: display.role,
          displayWidth: display.width,
          displayHeight: display.height,
          petWidth: petCollider.radiusX * 2,
          petHeight: petCollider.radiusY * 2,
          u: encoded.x,
          v: encoded.y,
          velocityU: encoded.vx,
          velocityV: encoded.vy
        }
      : pointToNetworkSpace(pet.x, pet.y, pet.vx, pet.vy);
    let topologyChanged = false;
    if (networkTopologyDirty || !networkTopology) {
      networkTopology = {
        virtualWidth: desktop.width,
        virtualHeight: desktop.height,
        displays: displays().map((display) => ({
          index: display.index,
          role: display.role,
          width: display.width,
          height: display.height,
          scaleFactor: display.scaleFactor
        }))
      };
      topologyChanged = desktopPublishScheduler.observeTopology(networkTopology);
      networkTopologyDirty = false;
    }
    if (!desktopPublishScheduler.shouldPublish({
      now,
      state: fsm.state,
      force: topologyChanged,
      signature: {
        state: fsm.state,
        direction: pet.direction,
        rotation: pet.rotation,
        u: space.u,
        v: space.v,
        velocityU: space.velocityU,
        velocityV: space.velocityV
      }
    })) return;
    window.desktopPet.publishSnapshot({
      petId: 'local',
      ownerId: 'local',
      seq: ++networkSequence,
      sentAt: Date.now(),
      state: fsm.state,
      stateAgeMs: Math.round(fsm.age * 1000),
      direction: pet.direction,
      rotation: pet.rotation,
      space,
      ...(topologyChanged ? { topology: networkTopology } : {})
    });
    pendingRemoteGrabSpace = null;
  }

  function publishGamePose(now) {
    const pose = gameRuntime.publicNetworkPose();
    if (!pose?.transform) return;
    const transform = pose.transform;
    if (!scenePublishScheduler.shouldPublish({
      now,
      state: State.PLAYING,
      signature: {
        state: State.PLAYING,
        sceneId: pose.sceneId,
        sessionId: pose.sessionId,
        scenePose: pose.scenePose,
        basePose: pose.basePose,
        sceneX: transform.x,
        sceneY: transform.y,
        velocityX: transform.vx,
        velocityY: transform.vy,
        rotation: Number(transform.rotation) || 0,
        direction: Number(transform.direction) < 0 ? -1 : 1,
        opacity: Math.max(0, Math.min(1, Number(transform.opacity) || 0))
      }
    })) return;
    window.desktopPet.publishPose({
      petId: 'local',
      ownerId: 'local',
      seq: ++networkSequence,
      sentAt: Date.now(),
      sceneId: pose.sceneId,
      sessionId: pose.sessionId,
      ...(NETWORK_SYNCED_GAME_IDS.has(pose.sceneId)
        ? { state: State.PLAYING }
        : {}),
      scenePose: pose.scenePose,
      basePose: pose.basePose,
      transform
    });
  }

  function receiveRemotePose(pose) {
    return remotePetSystem.receivePose(pose);
  }

  function applyAuthorityFrame(frame) {
    const applied = remotePetSystem.applyAuthorityFrame({
      ...frame,
      localPetId
    });
    const preview = releasedRemoteGrabPreview;
    if (applied && preview?.mode === 'scene' &&
        Number(frame.sceneTick) > preview.afterSceneTick) {
      const actor = frame.actors?.find((candidate) =>
        candidate.petId === preview.targetPetId
      );
      const grabStillActive = actor?.state?.sceneGrab?.grabId === preview.grabId;
      const transform = actor?.pose?.transform;
      if (transform) {
        const authoritative = gameRuntime.decodeRemoteTransform({
          sceneId: gameRuntime.active?.gameId,
          sessionId: gameRuntime.active?.sessionId,
          transform
        });
        const confirmation = window.PetNetworkPrediction.evaluateSceneGrabConfirmation({
          preview,
          actor,
          authoritativeTransform: authoritative
        });
        preview.authorityObserved = confirmation.observedByAuthority;
        const remote = remotePets.get(preview.targetPetId);
        if (remote && authoritative && !grabStillActive && confirmation.confirmed) {
          remote.motionSamples = remote.motionSamples.slice(-1);
          remote.x = authoritative.x;
          remote.y = authoritative.y;
          remote.targetX = authoritative.x;
          remote.targetY = authoritative.y;
          releasedRemoteGrabPreview = null;
        }
      }
    }
    return applied;
  }

  function applyAdvertisedSceneState(session) {
    const event = advertisedSceneStates.get(session.gameId);
    if (!event || event.sessionId !== session.sessionId) return false;
    return gameRuntime.receive(event);
  }

  function syncRemoteScenePresentations() {
    remotePetSystem.sync();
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
    if (event.actorPetId === localPetId || target.presentationMode !== 'desktop') return;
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
        const actor = remotePets.get(event.actorPetId);
        applyLocalDesktopInteraction(event.action, actor?.x, 'remote');
      } else if ((event.action === 'grab' || event.action === 'slingshot') &&
          gameRuntime.active?.gameId === 'default') {
        const actor = remotePets.get(event.actorPetId);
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
          slingshotActive = event.action === 'slingshot';
          slingshotLaunched = false;
          if (slingshotActive) {
            movePointToDisplay(launchAnchorPoint, event.space, selectedDisplay());
          }
          pet.vx = 0;
          pet.vy = 0;
          pet.rotation = 0;
          const holdState = slingshotActive ? State.SLING_READY : State.DRAG_HOLD;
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
    const target = remotePets.get(event.targetPetId);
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
      syncPetCursor();
      return true;
    }
    if (action !== 'punch') return false;
    const punchedLeft = Number.isFinite(actorX) && actorX > pet.x;
    punchReturnTarget = { x: pet.x, y: pet.y };
    slingshotActive = false;
    slingshotLaunched = false;
    pet.flightAge = 0;
    pet.vx = punchedLeft ? -520 : 520;
    pet.vy = 0;
    settleTime = 0;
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
    const velocity = window.PetCanvasPhysics.slingshotLaunchVelocity(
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
      slingshotActive = false;
      slingshotLaunched = false;
      fsm.transition(State.IDLE, `${reason}-cancelled`);
      resetDesktopInteractionMode();
    }
    return true;
  }

  function updateRemoteGrab(dt) {
    if (!remoteGrab) return false;
    const actor = remotePets.get(remoteGrab.actorPetId);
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

  function launchAnchor() {
    return { x: launchAnchorPoint.x, y: launchAnchorPoint.y };
  }

  function resize() {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resetSlingshot(showHelp = true) {
    clampPetToSelectedDisplay();
    launchAnchorPoint.x = pet.x;
    launchAnchorPoint.y = pet.y;
    const anchor = launchAnchor();
    pet.x = anchor.x;
    pet.y = anchor.y;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vx = 0;
    pet.vy = 0;
    pet.rotation = 0;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.transition(State.SLING_READY, 'reset');
    if (showHelp) {
      showHint('弹弓：向后拖动宠物瞄准 · 松开发射 · Esc 取消', 5200);
    }
  }

  function startDefaultSlingshot() {
    if (isSpecialSceneActive()) stopGameMode('slingshot-start');
    slingshotActive = true;
    slingshotLaunched = false;
    resetSlingshot(true);
  }

  function cancelSlingshot(reason = 'slingshot-cancel') {
    if (!slingshotActive) return;
    pointerMode = null;
    slingshotActive = false;
    slingshotLaunched = false;
    pet.vx = 0;
    pet.vy = 0;
    pet.flightAge = 0;
    pet.rotation = 0;
    settleTime = 0;
    fsm.transition(State.IDLE, reason);
    resetDesktopInteractionMode();
  }

  function finishSlingshotFlight() {
    pet.vx = 0;
    pet.vy = 0;
    pet.flightAge = 0;
    pet.rotation = 0;
    settleTime = 0;
    slingshotLaunched = false;
    fsm.transition(State.SLING_MOVING, 'slingshot-walk-return');
  }

  function updateSlingshotReturn(dt) {
    const anchor = launchAnchor();
    const dx = anchor.x - pet.x;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.rotation = 0;
    const result = window.PetCanvasPhysics.advanceSlingshotReturn(
      pet,
      anchor,
      dt
    );
    if (result.complete) {
      slingshotActive = false;
      fsm.transition(State.IDLE, 'slingshot-walk-returned');
      resetDesktopInteractionMode();
      return;
    }
    if (Math.abs(dx) >= 0.5) pet.direction = dx < 0 ? -1 : 1;
  }

  function launch(vx, vy) {
    if (slingshotActive) slingshotLaunched = true;
    pet.vx = vx;
    pet.vy = vy;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.syncAirborne();
  }

  function petHitTest(x, y) {
    const shape = canvasPhysics.shapeFor(pet);
    return Math.hypot(
      (x - shape.x) / (shape.radiusX + 13),
      (y - shape.y) / (shape.radiusY + 13)
    ) <= 1;
  }

  function fileDrag(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
  }

  function setPetPackageDragActive(active) {
    const next = Boolean(active);
    if (petPackageDragActive === next) return;
    petPackageDragActive = next;
    if (next) showHint('松开以安装并替换当前宠物');
  }

  async function replacePetFromDrop(event) {
    event.preventDefault();
    setPetPackageDragActive(false);
    if (petPackageInstallPending) return;
    if (!petHitTest(event.clientX, event.clientY)) {
      showHint('请把 .pethop 拖到本机宠物身上');
      return;
    }
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.pethop')) {
      showHint('一次只能替换一个 .pethop 宠物包');
      return;
    }
    petPackageInstallPending = true;
    showHint('正在安装并替换宠物…', 10_000);
    try {
      const result = await window.desktopPet.replacePetFromFile(files[0]);
      showHint(result.ok
        ? `已替换为“${result.name || '新宠物'}”`
        : result.error || '宠物替换失败');
    } catch (error) {
      showHint(error?.message || '宠物替换失败');
    } finally {
      petPackageInstallPending = false;
    }
  }

  function hitTest(x, y) {
    if (isSpecialSceneActive()) return Boolean(remotePetAt(x, y));
    return updatePromptHitTest(x, y) || petHitTest(x, y) || Boolean(remotePetAt(x, y));
  }

  function updatePromptHitTest(x, y) {
    const bounds = updatePromptBounds;
    return Boolean(!desktopUpdateStatus.installing && bounds &&
      x >= bounds.x && x <= bounds.x + bounds.width &&
      y >= bounds.y && y <= bounds.y + bounds.height);
  }

  function setInteractive(value) {
    if (interactive === value) return;
    interactive = value;
    window.desktopPet.setInteractive(value);
  }

  function setPetHovered(value) {
    const next = Boolean(value);
    if (next && !petHovered) petHoverStartedAt = performance.now();
    petHovered = next;
  }

  function syncPetCursor() {
    const root = document.documentElement;
    const exclusiveReaction = exclusiveReactionActive();
    const cursorEnabled = !exclusiveReaction && (
      !isKeyboardGameActive() || Boolean(remoteHovered) || pointerMode === 'remote-pet'
    );
    const pointerAction = window.PetStateModel.capabilitiesFor(fsm.state).pointerAction;
    const hoveredRemote = remoteHovered ? remotePets.get(remoteHovered) : null;
    const desktopTargetHovered = !isDesktopInteractionLocked() && (
      isDefaultDesktopRemote(hoveredRemote) ||
        (gameRuntime.active?.gameId === 'default' && petHovered)
    );
    const desktopMode = desktopTargetHovered
      ? desktopInteractionModes[desktopInteractionModeIndex]
      : null;
    root.classList.toggle(
      'pet-cursor-hover',
      cursorEnabled && !updatePromptHovered && !pointerMode && (
        (petHovered && Boolean(pointerAction) && !desktopMode) ||
          desktopMode?.action === 'grab' ||
          (Boolean(remoteHovered) && !desktopMode && !isDesktopInteractionLocked())
      )
    );
    root.classList.toggle(
      'pet-cursor-grabbing',
      cursorEnabled && Boolean(pointerMode)
    );
    root.classList.toggle(
      'pet-cursor-punch',
      cursorEnabled && !pointerMode && desktopMode?.action === 'punch'
    );
    root.classList.toggle(
      'pet-cursor-heart',
      cursorEnabled && !pointerMode && desktopMode?.action === 'heart'
    );
    root.classList.toggle(
      'pet-cursor-slingshot',
      cursorEnabled && !pointerMode && desktopMode?.action === 'slingshot'
    );
    root.classList.toggle('pet-cursor-default', exclusiveReaction);
  }

  function isDefaultDesktopRemote(remote) {
    return gameRuntime.active?.gameId === 'default' &&
      remote?.presentationMode === 'desktop';
  }

  function hitReactionActive() {
    return Boolean(punchReturnTarget) || hitPoseStates.has(fsm.state);
  }

  function exclusiveReactionActive() {
    return hitReactionActive() || fsm.state === State.HEART;
  }

  function isDesktopInteractionLocked() {
    return slingshotActive || exclusiveReactionActive();
  }

  function resetDesktopInteractionMode() {
    desktopInteractionModeIndex = 0;
    interactionWheelDelta = 0;
    if (interactionWheelResetTimer) clearTimeout(interactionWheelResetTimer);
    interactionWheelResetTimer = null;
    syncPetCursor();
  }

  function cycleDesktopInteractionMode(direction) {
    const count = desktopInteractionModes.length;
    desktopInteractionModeIndex =
      (desktopInteractionModeIndex + direction + count) % count;
    syncPetCursor();
  }

  function activateDesktopInteraction(event, remote = null) {
    if (remote ? !isDefaultDesktopRemote(remote) :
      gameRuntime.active?.gameId !== 'default' ||
        !petHitTest(event.clientX, event.clientY)) return false;
    const mode = desktopInteractionModes[desktopInteractionModeIndex];
    if (mode.action === 'grab') {
      return remote ? beginRemoteGrab(event, remote) : false;
    }
    if (mode.action === 'slingshot') {
      if (remote) return beginRemoteGrab(event, remote, 'slingshot');
      startDefaultSlingshot();
      return false;
    }
    if (remote) window.desktopPet.sendInteraction(remote.petId, mode.action);
    else applyLocalDesktopInteraction(mode.action, event.clientX, 'local');
    if (mode.action === 'heart') resetDesktopInteractionMode();
    return true;
  }

  function remoteGrabAnchorSpace(remote, anchorX, anchorY) {
    // The wire point is always the sprite anchor. The merged collider only
    // defines the legal travel rectangle for that anchor across all poses.
    const collider = remote.collider || petCollider;
    return {
      ...relativePositionInDisplay(
        { x: anchorX, y: anchorY },
        displayForRemote(remote),
        collider
      )
    };
  }

  function sceneGrabAnchorGeometry(remote) {
    const source = remote?.spriteGrid?.anchor || localSpriteGrid.anchor;
    const u = Math.max(0, Math.min(1, Number(source?.x) || 0.5));
    const v = Math.max(0, Math.min(1, Number(source?.y) || 0.5));
    const width = Number(remote?.renderWidth) || PET_RENDER_WIDTH;
    const height = Number(remote?.renderHeight) || PET_RENDER_HEIGHT;
    return {
      u,
      v,
      offsetX: (u - 0.5) * width,
      offsetY: (v - 0.5) * height
    };
  }

  function sceneCenterFromGrabAnchor(gesture) {
    return {
      x: gesture.point.x - gesture.anchor.offsetX,
      y: gesture.point.y - gesture.anchor.offsetY
    };
  }

  function previewRemoteGrab() {
    const gesture = remoteGrabGesture || releasedRemoteGrabPreview;
    const remote = gesture && remotePets.get(gesture.targetPetId);
    if (!remote) return;
    const point = gesture.mode === 'scene'
      ? sceneCenterFromGrabAnchor(gesture)
      : window.PetScreenSpace.relativeToPoint(
          gesture.space,
          displayForRemote(remote),
          remote.collider || petCollider,
          PET_SIZE / 2
        );
    remote.x = point.x;
    remote.y = point.y;
    remote.targetX = point.x;
    remote.targetY = point.y;
  }

  function updateSceneRemoteGrabPoint(canvasX, canvasY) {
    if (remoteGrabGesture?.mode !== 'scene') return false;
    const pointer = worldCanvas.canvasToWorld({ x: canvasX, y: canvasY });
    remoteGrabGesture.point = {
      x: pointer.x - dragOffset.x,
      y: pointer.y - dragOffset.y
    };
    previewRemoteGrab();
    return true;
  }

  function sendRemoteGrabPhase(phase) {
    const gesture = remoteGrabGesture;
    if (!gesture) return;
    if (gesture.mode === 'scene') {
      gameRuntime.targetInput(gesture.targetPetId, {
        control: 'pet-grab',
        phase,
        data: {
          grabId: gesture.grabId,
          x: gesture.point.x,
          y: gesture.point.y,
          anchorU: gesture.anchor.u,
          anchorV: gesture.anchor.v
        }
      });
    } else {
      traceRemoteGrab(`initiator-send-${phase}`, {
        targetPetId: gesture.targetPetId,
        space: { u: gesture.space.u, v: gesture.space.v },
        startSpace: gesture.startSpace
          ? { u: gesture.startSpace.u, v: gesture.startSpace.v }
          : null,
        pointerDelta: gesture.startPointer
          ? {
              x: previousPointer.x - gesture.startPointer.x,
              y: previousPointer.y - gesture.startPointer.y
            }
          : null
      });
      window.desktopPet.sendInteraction(gesture.targetPetId, gesture.action, {
        grabId: gesture.grabId,
        phase,
        space: gesture.space
      });
    }
    gesture.lastSentAt = performance.now();
  }

  function cancelPendingRemoteGrabChange() {
    if (remoteGrabChangeTimer) clearTimeout(remoteGrabChangeTimer);
    remoteGrabChangeTimer = null;
    if (remoteGrabGesture) remoteGrabGesture.changePending = false;
  }

  function flushRemoteGrabChange() {
    remoteGrabChangeTimer = null;
    if (!remoteGrabGesture?.changePending) return false;
    remoteGrabGesture.changePending = false;
    sendRemoteGrabPhase('change');
    return true;
  }

  function queueRemoteGrabChange() {
    const gesture = remoteGrabGesture;
    if (!gesture) return false;
    gesture.changePending = true;
    const remaining = REMOTE_GRAB_SEND_INTERVAL_MS -
      (performance.now() - gesture.lastSentAt);
    if (remaining <= 0) return flushRemoteGrabChange();
    if (!remoteGrabChangeTimer) {
      remoteGrabChangeTimer = setTimeout(flushRemoteGrabChange, remaining);
    }
    return true;
  }

  function finishRemoteGrabGesture() {
    if (!remoteGrabGesture) return false;
    const action = remoteGrabGesture.action;
    const remote = remotePets.get(remoteGrabGesture.targetPetId);
    cancelPendingRemoteGrabChange();
    sendRemoteGrabPhase('stop');
    releasedRemoteGrabPreview = remoteGrabGesture.mode === 'scene'
      ? {
          targetPetId: remoteGrabGesture.targetPetId,
          mode: 'scene',
          grabId: remoteGrabGesture.grabId,
          point: { ...remoteGrabGesture.point },
          anchor: { ...remoteGrabGesture.anchor },
          afterSceneTick: Number(remote?.authoritySceneTick) || -1,
          authorityObserved: false
        }
      : {
          targetPetId: remoteGrabGesture.targetPetId,
          mode: remoteGrabGesture.mode,
          action,
          space: remoteGrabGesture.space,
          afterSeq: Number(remote?.seq) || 0
        };
    remoteGrabGesture = null;
    if (remoteGrabTimer) clearTimeout(remoteGrabTimer);
    remoteGrabTimer = null;
    if (pointerMode === 'remote-pet') pointerMode = null;
    if (action === 'slingshot') resetDesktopInteractionMode();
    syncPetCursor();
    setInteractive(hitTest(previousPointer.x, previousPointer.y));
    return true;
  }

  function beginRemoteGrab(event, remote, action = 'grab') {
    const sceneGrab = isSpecialSceneActive() &&
      remote.presentationMode === 'scene' &&
      remote.sceneId === gameRuntime.active?.gameId &&
      remote.sessionId === gameRuntime.active?.sessionId;
    const desktopGrab = gameRuntime.active?.gameId === 'default' &&
      remote.presentationMode === 'desktop';
    if ((!sceneGrab && !desktopGrab) || (action === 'slingshot' && !desktopGrab)) {
      return false;
    }
    const pointer = sceneGrab
      ? worldCanvas.canvasToWorld({ x: event.clientX, y: event.clientY })
      : { x: event.clientX, y: event.clientY };
    const sceneAnchor = sceneGrab ? sceneGrabAnchorGeometry(remote) : null;
    const sceneAnchorPoint = sceneGrab
      ? {
          x: remote.x + sceneAnchor.offsetX,
          y: remote.y + sceneAnchor.offsetY
        }
      : null;
    const desktopCollider = desktopGrab ? (remote.collider || petCollider) : null;
    const desktopDisplay = desktopGrab ? displayForRemote(remote) : null;
    const desktopStartSpace = desktopGrab
      ? remoteGrabAnchorSpace(remote, remote.x, remote.y)
      : null;
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;
    dragOffset.x = pointer.x - (sceneAnchorPoint?.x ?? remote.x);
    dragOffset.y = pointer.y - (sceneAnchorPoint?.y ?? remote.y);
    pointerMode = 'remote-pet';
    remoteGrabGesture = {
      targetPetId: remote.petId,
      action,
      grabId: window.crypto.randomUUID(),
      lastSentAt: 0,
      changePending: false,
      mode: sceneGrab ? 'scene' : 'desktop',
      ...(sceneGrab
        ? { point: sceneAnchorPoint, anchor: sceneAnchor }
        : {
            space: { ...desktopStartSpace },
            startSpace: { ...desktopStartSpace },
            startPoint: { x: remote.x, y: remote.y },
            startPointer: { x: event.clientX, y: event.clientY },
            display: desktopDisplay,
            collider: desktopCollider
          })
    };
    if (desktopGrab) {
      traceRemoteGrab('initiator-begin', {
        targetPetId: remote.petId,
        pointer: { x: event.clientX, y: event.clientY },
        remotePoint: { x: remote.x, y: remote.y },
        startSpace: { u: desktopStartSpace.u, v: desktopStartSpace.v },
        travel: window.PetScreenSpace.travelBounds(
          desktopDisplay,
          desktopCollider,
          PET_SIZE / 2
        )
      });
    }
    releasedRemoteGrabPreview = null;
    sendRemoteGrabPhase('start');
    if (action === 'slingshot') {
      remoteGrabTimer = setTimeout(
        finishRemoteGrabGesture,
        REMOTE_SLINGSHOT_MAX_DURATION_MS
      );
    }
    syncPetCursor();
    return true;
  }

  function updateRemoteGrabPoint(canvasX, canvasY) {
    if (!remoteGrabGesture) return false;
    if (remoteGrabGesture.mode === 'scene') {
      return updateSceneRemoteGrabPoint(canvasX, canvasY);
    }
    const remote = remotePets.get(remoteGrabGesture.targetPetId);
    if (!remote) return false;
    let pointerDelta = {
      x: canvasX - remoteGrabGesture.startPointer.x,
      y: canvasY - remoteGrabGesture.startPointer.y
    };
    if (remoteGrabGesture.action === 'slingshot') {
      const distance = Math.hypot(pointerDelta.x, pointerDelta.y);
      if (distance > MAX_PULL) {
        pointerDelta = {
          x: pointerDelta.x / distance * MAX_PULL,
          y: pointerDelta.y / distance * MAX_PULL
        };
      }
    }
    const relative = window.PetScreenSpace.relativeAfterPointerDelta(
      remoteGrabGesture.startSpace,
      pointerDelta,
      remoteGrabGesture.display,
      remoteGrabGesture.collider,
      PET_SIZE / 2
    );
    remoteGrabGesture.space = {
      ...relative
    };
    previewRemoteGrab();
    return true;
  }

  function beginPointer(event) {
    if (isKeyboardGameActive()) {
      const remote = remotePetAt(event.clientX, event.clientY);
      if (remote && beginRemoteGrab(event, remote)) return;
      gameRuntime.input({ control: 'jump', phase: 'trigger' });
      return;
    }
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (exclusiveReactionActive()) return;

    const remote = remotePetAt(event.clientX, event.clientY);
    if (slingshotActive && remote) return;
    if (!slingshotActive && remote && activateDesktopInteraction(event, remote)) return;
    if (!slingshotActive && remote && beginRemoteGrab(event, remote)) return;

    if (!petHitTest(event.clientX, event.clientY)) return;
    if (!slingshotActive && activateDesktopInteraction(event)) return;
    const pointerAction = window.PetStateModel.capabilitiesFor(fsm.state).pointerAction;
    if (!pointerAction) return;
    dragOffset.x = event.clientX - pet.x;
    dragOffset.y = event.clientY - pet.y;
    if (pointerAction === 'aim') {
      pointerMode = 'aim';
      fsm.transition(State.AIM_UP, 'aim-start');
    } else {
      pointerMode = 'pet';
      pet.vx = 0;
      pet.vy = 0;
      fsm.transition(State.DRAG_HOLD, 'free-drag-start');
    }
    syncPetCursor();
  }

  function updatePointer(event) {
    const dxPointer = event.clientX - previousPointer.x;
    const dyPointer = event.clientY - previousPointer.y;
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (pointerMode === 'aim') {
      const anchor = launchAnchor();
      let x = event.clientX - dragOffset.x;
      let y = event.clientY - dragOffset.y;
      const dx = x - anchor.x;
      const dy = y - anchor.y;
      const distance = Math.hypot(dx, dy);
      if (distance > MAX_PULL) {
        x = anchor.x + (dx / distance) * MAX_PULL;
        y = anchor.y + (dy / distance) * MAX_PULL;
      }
      pet.x = x;
      pet.y = y;
      clampPetToSelectedDisplay();
      const intendedX = anchor.x - pet.x;
      if (Math.abs(intendedX) < 18) {
        fsm.transition(State.AIM_UP, 'aim-vertical');
      } else {
        pet.direction = intendedX < 0 ? -1 : 1;
        fsm.transition(intendedX < 0 ? State.AIM_LEFT : State.AIM_RIGHT, 'aim-horizontal');
      }
      return;
    }

    if (pointerMode === 'pet') {
      pet.x = event.clientX - dragOffset.x;
      pet.y = event.clientY - dragOffset.y;
      clampPetToSelectedDisplay();
      fsm.setDragDirection(dxPointer, dyPointer);
      return;
    }

    if (pointerMode === 'remote-pet' && remoteGrabGesture) {
      const remote = remotePets.get(remoteGrabGesture.targetPetId);
      if (!remote) {
        finishRemoteGrabGesture();
        return;
      }
      updateRemoteGrabPoint(event.clientX, event.clientY);
      queueRemoteGrabChange();
    }
  }

  function endPointer(event) {
    if (pointerMode === 'remote-pet') {
      updateRemoteGrabPoint(event.clientX, event.clientY);
      finishRemoteGrabGesture();
    } else if (pointerMode === 'aim') {
      const anchor = launchAnchor();
      const velocity = window.PetCanvasPhysics.slingshotLaunchVelocity(anchor, pet);
      if (velocity.distance > SLINGSHOT_CONFIG.minimumPull) {
        launch(velocity.vx, velocity.vy);
      }
      else resetSlingshot(false);
    } else if (pointerMode === 'pet') {
      const anchor = launchAnchor();
      if (slingshotActive &&
          Math.hypot(pet.x - anchor.x, pet.y - anchor.y) < 98) {
        resetSlingshot(false);
      } else {
        fsm.transition(State.LANDING, 'free-drag-release');
      }
    }
    pointerMode = null;
    setPetHovered(petHitTest(event.clientX, event.clientY));
    if (petHovered) petHoverStartedAt = performance.now();
    syncPetCursor();
    setInteractive(hitTest(event.clientX, event.clientY));
  }

  window.addEventListener('mousemove', (event) => {
    if (isKeyboardGameActive()) {
      setPetHovered(false);
      updatePromptHovered = false;
      remoteHovered = remotePetAt(event.clientX, event.clientY)?.petId || null;
      if (pointerMode === 'remote-pet') updatePointer(event);
      syncPetCursor();
      setInteractive(true);
      return;
    }
    updatePromptHovered = updatePromptHitTest(event.clientX, event.clientY);
    setPetHovered(petHitTest(event.clientX, event.clientY));
    remoteHovered = remotePetAt(event.clientX, event.clientY)?.petId || null;
    if (pointerMode) updatePointer(event);
    else setInteractive(updatePromptHovered || petHovered || Boolean(remoteHovered));
    syncPetCursor();
  });

  window.addEventListener('wheel', (event) => {
    const remote = remotePetAt(event.clientX, event.clientY);
    const local = gameRuntime.active?.gameId === 'default' &&
      petHitTest(event.clientX, event.clientY);
    if ((!isDefaultDesktopRemote(remote) && !local) || pointerMode ||
        isDesktopInteractionLocked()) return;
    const rawDelta = event.deltaY || event.deltaX;
    if (!rawDelta) return;
    event.preventDefault();
    const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1;
    interactionWheelDelta += rawDelta * scale;
    if (interactionWheelResetTimer) clearTimeout(interactionWheelResetTimer);
    interactionWheelResetTimer = setTimeout(() => {
      interactionWheelDelta = 0;
      interactionWheelResetTimer = null;
    }, 240);
    if (Math.abs(interactionWheelDelta) < 40) return;
    cycleDesktopInteractionMode(interactionWheelDelta > 0 ? 1 : -1);
    interactionWheelDelta = 0;
  }, { passive: false });

  window.addEventListener('dragover', (event) => {
    if (!fileDrag(event)) return;
    event.preventDefault();
    const overPet = petHitTest(event.clientX, event.clientY);
    if (event.dataTransfer) event.dataTransfer.dropEffect = overPet ? 'copy' : 'none';
    setPetPackageDragActive(overPet);
    if (overPet) setInteractive(true);
  });

  window.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) setPetPackageDragActive(false);
  });

  window.addEventListener('drop', (event) => {
    if (!fileDrag(event)) return;
    void replacePetFromDrop(event);
  });

  window.addEventListener('mousedown', (event) => {
    if (event.button === 0 && updatePromptHitTest(event.clientX, event.clientY)) {
      window.desktopPet.openDesktopUpdate();
      return;
    }
    if (isKeyboardGameActive()) {
      if (event.button === 0) {
        const remote = remotePetAt(event.clientX, event.clientY);
        if (!remote || !beginRemoteGrab(event, remote)) {
          gameRuntime.input({ control: 'jump', phase: 'trigger' });
        }
      }
      return;
    }
    if (event.button !== 0 || !hitTest(event.clientX, event.clientY)) return;
    beginPointer(event);
  });

  window.addEventListener('mouseup', (event) => {
    if (isKeyboardGameActive() && pointerMode !== 'remote-pet') return;
    if (!pointerMode) return;
    endPointer(event);
  });

  window.addEventListener('contextmenu', (event) => {
    if (!hitTest(event.clientX, event.clientY)) return;
    event.preventDefault();
    const remote = remotePetAt(event.clientX, event.clientY);
    if (remote) {
      window.desktopPet.showRemoteMenu({
        targetPetId: remote.petId,
        gameId: remote.sceneId,
        sessionId: remote.sessionId
      });
    }
    else window.desktopPet.showMenu();
  });

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && slingshotActive) {
      event.preventDefault();
      cancelSlingshot();
      return;
    }
    if (!isKeyboardGameActive()) return;
    if (event.code === 'Space' || event.code === 'ArrowUp') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({ control: 'jump', phase: 'start' });
    } else if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({
        control: gameRuntime.active?.gameId === 'ski-adventure'
          ? 'rotate-backward'
          : 'move-left',
        phase: 'start'
      });
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({
        control: gameRuntime.active?.gameId === 'ski-adventure'
          ? 'rotate-forward'
          : 'move-right',
        phase: 'start'
      });
    } else if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({ control: 'duck', phase: 'start' });
    } else if (event.code === 'Escape') {
      event.preventDefault();
      stopGameMode();
    }
  });

  window.addEventListener('keyup', (event) => {
    if (!isKeyboardGameActive()) return;
    if (event.code === 'Space' || event.code === 'ArrowUp') {
      event.preventDefault();
      gameRuntime.input({ control: 'jump', phase: 'stop' });
    } else if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      event.preventDefault();
      gameRuntime.input({
        control: gameRuntime.active?.gameId === 'ski-adventure'
          ? 'rotate-backward'
          : 'move-left',
        phase: 'stop'
      });
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      event.preventDefault();
      gameRuntime.input({
        control: gameRuntime.active?.gameId === 'ski-adventure'
          ? 'rotate-forward'
          : 'move-right',
        phase: 'stop'
      });
    } else if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      event.preventDefault();
      gameRuntime.input({ control: 'duck', phase: 'stop' });
    }
  });

  window.addEventListener('blur', () => {
    if (!isKeyboardGameActive()) return;
    gameRuntime.input({ control: 'move-left', phase: 'stop' });
    gameRuntime.input({ control: 'move-right', phase: 'stop' });
    gameRuntime.input({ control: 'rotate-backward', phase: 'stop' });
    gameRuntime.input({ control: 'rotate-forward', phase: 'stop' });
    gameRuntime.input({ control: 'duck', phase: 'stop' });
    gameRuntime.input({ control: 'jump', phase: 'stop' });
  });

  function noteImpact(speed) {
    if (slingshotActive && slingshotLaunched) {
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
  canvasPhysics = new window.PetCanvasPhysics.CanvasPhysicsEngine({
    canvas: worldCanvas,
    getShape: localPhysicsShapeFor,
    collider: petCollider,
    fixedHz: 120,
    gravity: GRAVITY,
    restitution: SLINGSHOT_CONFIG.restitution,
    onImpact: noteImpact
  });
  syncActivePetCollider();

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
    const slingshotFlight = slingshotActive && slingshotLaunched;
    let canvasContacts;
    if (slingshotFlight) {
      const result = window.PetCanvasPhysics.advanceSlingshotFlight(
        canvasPhysics,
        pet,
        dt
      );
      canvasContacts = result.contacts;
      if (result.stopped) {
        finishSlingshotFlight();
        return;
      }
    } else {
      canvasPhysics.integrate(pet, dt, {
        gravity: GRAVITY,
        velocityDampingAt60Hz: 1,
        horizontalDampingAt60Hz: 0.997
      });
      canvasContacts = canvasPhysics.resolveBounds(pet);
    }
    if (!slingshotFlight &&
        gameRuntime.active?.gameId === 'default' &&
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
      if (movePunchReturn(dt)) return;
      const display = selectedDisplay();
      const movement = window.PetScreenSpace.movementBounds(display);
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

  function updateRemotePresentations(dt, now) {
    updateDevelopmentSceneBot(now);
    remotePetSystem.update(dt);
    // Remote scene poses arrive through the global multiplayer playback path.
    // Refresh their resolved animation in every scene, not only during the
    // default desktop physics tick.
    for (const remote of remotePets.values()) syncRemoteActiveCollider(remote);
    previewRemoteGrab();

    for (let index = interactionParticles.length - 1; index >= 0; index -= 1) {
      const particle = interactionParticles[index];
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 18 * dt;
      if (particle.age >= particle.life) interactionParticles.splice(index, 1);
    }
  }

  function updateDefaultDesktop(dt) {
    syncWorldCamera();
    canvasPhysics.advance(dt, updateDefaultDesktopTick);
  }

  function updateDefaultDesktopTick(dt) {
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
    const punchRecoveringBeforeUpdate = Boolean(punchReturnTarget);
    const grabActiveBeforeUpdate = Boolean(remoteGrab);
    const heartActiveBeforeUpdate = fsm.state === State.HEART;
    fsm.tick(dt);
    syncActivePetCollider();
    pet.squish = Math.max(0, pet.squish - dt * 4.7);
    if (remoteGrab) {
      updateRemoteGrab(dt);
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      updatePunchReaction(dt);
    } else if (fsm.state === State.HEART) {
      if (pet.reactionAirborne) updateAirborne(dt);
      else if (fsm.age > HEART_REACTION_DURATION) {
        fsm.transition(State.IDLE, 'heart-complete');
      }
    } else if (airborneStates.has(fsm.state)) updateAirborne(dt);
    else if (fsm.state === State.SLING_MOVING) updateSlingshotReturn(dt);
    else if (!aimingStates.has(fsm.state) && !draggingStates.has(fsm.state) &&
      fsm.state !== State.SLING_READY && fsm.state !== State.SLING_MOVING) {
      updateGrounded(dt);
    }
    if (heartActiveBeforeUpdate && fsm.state !== State.HEART) {
      resetDesktopInteractionMode();
    }

    const contacts = punchRecoveringBeforeUpdate || grabActiveBeforeUpdate
      ? []
      : gameRuntime.resolveActorCollisions(
        pet,
        remotePetSystem.visiblePets(),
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
    drawRemotePets(now);
    drawPet(now);
    drawInteractionParticles();
  }

  function positionHintAboveLaunchPoint() {
    const hintWidth = Math.max(120, hint.offsetWidth);
    const hintHeight = Math.max(32, hint.offsetHeight);
    const halfWidth = Math.min(hintWidth / 2, desktop.width / 2 - 12);
    const x = Math.max(
      halfWidth + 12,
      Math.min(desktop.width - halfWidth - 12, launchAnchorPoint.x)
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
    const gesture = remoteGrabGesture;
    if (gesture?.action === 'slingshot' &&
        gesture.mode === 'desktop' && gesture.targetPetId === remote.petId) {
      return {
        anchor: gesture.startPoint,
        state: aimingStates.has(remote.state) ? remote.state : State.AIM_UP
      };
    }
    const now = performance.now();
    for (const [key, observed] of observedRemoteSlingshots) {
      const actor = remotePets.get(observed.actorPetId);
      if (now >= observed.expiresAt ||
          (actor && actor.presentationMode !== 'desktop') ||
          !remotePets.has(observed.targetPetId)) {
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
    for (const remote of remotePets.values()) {
      const slingshot = activeRemoteSlingshot(remote);
      if (slingshot) {
        drawStateSlingshot(slingshot.anchor, remote, slingshot.state, 0.62);
      }
    }
    if (slingshotActive && isLaunchState(fsm.state)) {
      positionHintAboveLaunchPoint();
      drawStateSlingshot(launchAnchorPoint, pet, fsm.state, 0.88);
    }
  }

  function poseForState(now) {
    const t = now / 1000;
    const pose = { rotation: pet.rotation, sx: 1, sy: 1, bob: 0, flip: false };
    if (fsm.state === State.SLING_READY) {
      pose.bob = Math.sin(t * 3.2) * 2;
      pose.sy = 1 + Math.sin(t * 3.2) * 0.018;
    } else if (fsm.state === State.SLING_MOVING) {
      pose.sx = 0.96;
      pose.sy = 1.04;
    } else if (fsm.state === State.AIM_LEFT || fsm.state === State.AIM_RIGHT || fsm.state === State.AIM_UP) {
      pose.rotation = fsm.state === State.AIM_LEFT ? -0.14 : fsm.state === State.AIM_RIGHT ? 0.14 : 0;
      pose.sx = 1.08;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_LEFT) {
      pose.rotation = -0.2;
      pose.sx = 1.07;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_RIGHT) {
      pose.rotation = 0.2;
      pose.sx = 1.07;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_UP) {
      pose.rotation = Math.sin(t * 14) * 0.045;
      pose.sx = 0.94;
      pose.sy = 1.1;
    } else if (fsm.state === State.DRAG_DOWN) {
      pose.sx = 1.1;
      pose.sy = 0.9;
    } else if (fsm.state === State.DRAG_HOLD) {
      pose.rotation = Math.sin(t * 9) * 0.035;
      pose.sy = 1.03;
    } else if (slingshotFlightStates.has(fsm.state)) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.24 * pet.direction;
      pose.sx = 1.05;
      pose.sy = 0.96;
    } else if (fsm.state === State.FLY_RISE_LEFT || fsm.state === State.FLY_RISE_RIGHT) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.36 * pet.direction;
      pose.sx = 1.08;
      pose.sy = 0.94;
    } else if (fsm.state === State.FLY_FALL_LEFT || fsm.state === State.FLY_FALL_RIGHT) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.28 * pet.direction;
      pose.sx = 0.96;
      pose.sy = 1.06;
    } else if (fsm.state === State.IMPACT) {
      pose.rotation = Math.sin(t * 42) * 0.16;
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      const side = fsm.state === State.PUNCHED_LEFT ? -1 : 1;
      pose.rotation = side * (0.28 + Math.sin(t * 36) * 0.09);
    } else if (fsm.state === State.HEART) {
      pose.rotation = Math.sin(t * 8) * 0.045;
      pose.sx = 1.04 + Math.sin(t * 11) * 0.035;
      pose.sy = 1.04 + Math.sin(t * 11) * 0.035;
      pose.bob = -5 - Math.abs(Math.sin(t * 5)) * 3;
    } else if (fsm.state === State.DIZZY) {
      pose.rotation = Math.sin(t * 16) * 0.12;
      pose.bob = Math.sin(t * 8) * 2;
    } else if (fsm.state === State.SLEEP) {
      pose.sy = 0.96 + Math.sin(t * 1.6) * 0.015;
    } else if (fsm.state === State.LANDING) {
      const settle = Math.exp(-fsm.age * 7);
      pose.sx = 1 + settle * 0.16;
      pose.sy = 1 - settle * 0.18;
      pose.bob = -Math.sin(fsm.age * 18) * settle * 4;
    } else if (fsm.state === State.IDLE) {
      pose.sy = 1 + Math.sin(t * 2.3) * 0.02;
      pose.bob = Math.sin(t * 2.3) * 1.2;
    } else if (wallClingStates.has(fsm.state)) {
      pose.bob = Math.sin(t * 3.6) * 1.2;
    }

    if (pet.squish > 0 && !hitPoseStates.has(fsm.state)) {
      pose.sx *= 1 + pet.squish * 0.12;
      pose.sy *= 1 - pet.squish * 0.14;
    }
    return pose;
  }

  function basePoseForState(state) {
    if (state === State.WALK_LEFT || state === State.DRAG_LEFT || state === State.AIM_LEFT) {
      return 'walk';
    }
    if (state === State.WALK_RIGHT || state === State.DRAG_RIGHT || state === State.AIM_RIGHT) {
      return 'walk';
    }
    if (slingshotFlightStates.has(state)) return 'walk';
    if (airborneStates.has(state)) return 'jump';
    if (state === State.DRAG_DOWN) return 'walk';
    if (state === State.DRAG_UP || state === State.AIM_UP) return 'idle';
    if (state === State.IMPACT ||
        state === State.PUNCHED_LEFT || state === State.PUNCHED_RIGHT) return 'hit';
    if (state === State.HEART) return 'interact';
    if (state === State.DIZZY) return 'dizzy';
    if (state === State.SLEEP) return 'sleep';
    if (state === State.LANDING || state === State.SLING_MOVING) {
      return 'walk';
    }
    return 'idle';
  }

  function desktopPoseForState(state) {
    const profileState = displayBasePoseForState(state);
    return window.PetStateProfile.animationForPetState(
      localPetStates,
      profileState,
      'idle',
      pet.direction
    );
  }

  function interactionPoseActive() {
    if (!localPetStates?.interact) return false;
    if (exclusiveReactionActive()) return false;
    const capabilities = window.PetStateModel.capabilitiesFor(fsm.state);
    return (capabilities.hoverPose && petHovered && !pointerMode) ||
      (capabilities.dragPose && pointerMode === 'pet');
  }

  function hoverInteractionPaused() {
    const capabilities = window.PetStateModel.capabilitiesFor(fsm.state);
    return capabilities.pauseOnHover && interactionPoseActive() && !pointerMode;
  }

  function displayBasePoseForState(state) {
    return interactionPoseActive() ? 'interact' : basePoseForState(state);
  }

  function displayPoseAge() {
    return interactionPoseActive()
      ? Math.max(0, (performance.now() - petHoverStartedAt) / 1000)
      : fsm.age;
  }

  function drawLocalDisplayName(x, y, renderHeight = PET_RENDER_HEIGHT) {
    petCanvasRenderer.drawLocalDisplayName(localDisplayName, x, y, renderHeight);
    updatePromptBounds = desktopUpdateStatus.available
      ? petCanvasRenderer.drawLocalUpdatePrompt(
          desktopUpdateStatus,
          x,
          y,
          renderHeight
        )
      : null;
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
      grid: localSpriteGrid,
      collider: localPetCollisionShape2D?.shape || petCollider,
      displayName: localDisplayName,
      showName: gameRuntime.active?.gameId === 'default'
    });
    if (gameRuntime.active?.gameId === 'default') {
      updatePromptBounds = desktopUpdateStatus.available
        ? petCanvasRenderer.drawLocalUpdatePrompt(
            desktopUpdateStatus,
            pet.x,
            pet.y + pose.bob
          )
        : null;
    }
  }

  function drawRemotePets(now) {
    petCanvasRenderer.drawRemotePets(remotePetSystem.visiblePets(), now);
  }

  function drawInteractionParticles() {
    petCanvasRenderer.drawHeartParticles(interactionParticles);
  }

  function prepareSceneDraw() {
    syncWorldCamera();
    if (updateSceneRemoteGrabPoint(previousPointer.x, previousPointer.y)) {
      queueRemoteGrabChange();
    }
    if (slingshotActive && fsm.state === State.SLING_READY) {
      const anchor = launchAnchor();
      pet.x = anchor.x;
      pet.y = anchor.y;
    }
  }

  function updateDebugFrame() {
    window.__petDebug.frames += 1;
    window.__petDebug.spriteLoaded = sprite.complete && sprite.naturalWidth > 0;
    window.__petDebug.state = fsm.state;
    window.__petDebug.sceneId = gameRuntime.active?.gameId || null;
    window.__petDebug.sceneContext = gameRuntime.activeContext();
    window.__petDebug.transitionCount = fsm.transitionCount;
    window.__petDebug.launchObjectVisible = slingshotActive && isLaunchState(fsm.state);
    window.__petDebug.slingshotActive = slingshotActive;
    window.__petDebug.slingshotFlightModel = 'ballistic';
    window.__petDebug.slingshotReturnMode = 'walk';
    window.__petDebug.ballisticSelfTestPassed = ballisticSelfTestPassed;
    window.__petDebug.trajectoryGuideVisible = false;
    window.__petDebug.launchPoint = { x: launchAnchorPoint.x, y: launchAnchorPoint.y };
    window.__petDebug.pet = { x: pet.x, y: pet.y };
    window.__petDebug.remotePetCount = remotePets.size;
    window.__petDebug.remotePets = [...remotePets.values()].map((remote) => ({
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
    window.__petDebug.desktopUpdatePromptVisible = Boolean(updatePromptBounds);
  }

  function drawDevelopmentDisplayBoundary() {
    const visible = petCanvasRenderer.drawDevelopmentDisplayBoundary(
      window.PetScreenSpace.movementBounds(selectedDisplay()),
      desktop.developmentMode === true,
      { width: window.innerWidth, height: window.innerHeight }
    );
    window.__petDebug.developmentDisplayBoundaryVisible = visible;
  }

  const renderEngine = new window.PetRenderEngine.CanvasRenderEngine({
    context: ctx,
    canvas: worldCanvas,
    runtime: gameRuntime,
    getBounds: () => desktop,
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
    matches: (activeScene) => activeScene?.gameId === 'default',
    afterDraw: ({ now }) => publishNetworkSnapshot(now)
  });
  renderEngine.registerBranch({
    id: 'scene',
    matches: () => true,
    afterDraw: ({ now }) => {
      drawRemotePets(now);
      const localPose = gameRuntime.publicPose();
      if (localPose?.transform) {
        drawLocalDisplayName(
          Number(localPose.transform.x) || pet.x,
          Number(localPose.transform.y) || pet.y,
          Number(localPose.transform.height) || PET_SIZE
        );
      }
      petCanvasRenderer.drawRemotePlayerIndicators(remotePetSystem.visiblePets(), {
        now,
        viewport: worldCanvas.worldBounds(),
        localTransform: localPose?.transform,
        activeScene: gameRuntime.active
      });
      publishGamePose(now);
    }
  });
  renderEngine.registerOverlay({
    id: 'sprite-colliders',
    draw: (frame) => {
      const count = spriteEngine.drawDebug(frame);
      window.__petDebug.developmentCollisionEllipseCount = count;
      window.__petDebug.developmentCollisionEllipseVisible = count > 0;
    }
  });

  window.desktopPet.onDesktopBounds((value) => {
    const wasMounted = slingshotActive &&
      (fsm.state === State.SLING_READY || fsm.state === State.SLING_MOVING);
    const hadDesktopBounds = receivedDesktopBounds;
    const previousDisplay = hadDesktopBounds ? selectedDisplay() : null;
    const petRelativePosition = previousDisplay
      ? relativePositionInDisplay(pet, previousDisplay)
      : null;
    desktop = value;
    networkTopologyDirty = true;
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
    remotePetSystem.retargetAll();
  });

  window.desktopPet.onPetProfile(applyPetProfile);
  window.desktopPet.getDisplayName().then((value) => {
    if (typeof value === 'string' && value.trim()) localDisplayName = value.trim();
  });
  window.desktopPet.getPetId().then((value) => {
    if (typeof value !== 'string' || !value) return;
    localPetId = value;
    gameRuntime.setLocalPetId(value);
  });
  window.desktopPet.onDisplayName((value) => {
    if (typeof value === 'string' && value.trim()) localDisplayName = value.trim();
  });
  window.desktopPet.getDesktopUpdateStatus().then((status) => {
    if (status && typeof status === 'object') desktopUpdateStatus = status;
  });
  window.desktopPet.onDesktopUpdateStatus((status) => {
    if (!status || typeof status !== 'object') return;
    desktopUpdateStatus = status;
    if (!status.available) updatePromptBounds = null;
  });
  window.desktopPet.onCommand((command) => {
    if (command === 'default:slingshot:start') {
      startDefaultSlingshot();
    } else if (command === 'game:runner:start') {
      startGameMode('runner');
    } else if (command === 'game:ski-adventure:start') {
      startGameMode('ski-adventure');
    } else if (command === 'game:stop') {
      stopGameMode();
    }
  });

  window.desktopPet.onRemotePet(receiveRemotePet);
  window.desktopPet.onRemotePetPose(receiveRemotePose);
  window.desktopPet.onRemotePetAssetFailed((failure) => {
    if (failure) remotePetSystem.failAsset(failure.petId, failure.assetHash);
  });
  window.desktopPet.onRemotePetAssetProgress((progress) => {
    if (progress) {
      remotePetSystem.updateAssetProgress(progress.petId, progress.assetHash, progress);
    }
  });
  window.desktopPet.onRemotePetRemoved((petId) => {
    if (releasedRemoteGrabPreview?.targetPetId === petId) {
      releasedRemoteGrabPreview = null;
    }
    clearObservedRemoteSlingshots(petId);
    remotePetSystem.remove(petId);
  });
  window.desktopPet.onPetInteraction(applyInteraction);
  window.desktopPet.onGameEvent((event) => {
    if (event.kind === 'session.start' &&
        NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
      advertisedGameSessions.set(event.gameId, event);
      const previousState = advertisedSceneStates.get(event.gameId);
      if (previousState?.sessionId !== event.sessionId) {
        advertisedSceneStates.delete(event.gameId);
      }
      if (gameRuntime.active?.gameId === event.gameId &&
          gameRuntime.active.sessionId !== event.sessionId) {
        gameRuntime.join(event);
        applyAdvertisedSceneState(event);
        syncRemoteScenePresentations();
        setInteractive(true);
      } else if (gameRuntime.active?.gameId === event.gameId &&
          gameRuntime.active.sessionId === event.sessionId) {
        gameRuntime.join(event);
      }
      return;
    }
    if (event.kind === 'checkpoint' &&
        NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
      const previous = advertisedSceneStates.get(event.gameId);
      if (!previous ||
          previous.sessionId !== event.sessionId ||
          Number(event.payload.sceneTick) > Number(previous.payload.sceneTick)) {
        advertisedSceneStates.set(event.gameId, event);
      }
      if (gameRuntime.active?.gameId === event.gameId &&
          gameRuntime.active?.sessionId === event.sessionId) {
        gameRuntime.receive(event);
      }
      return;
    }
    if (event.kind === 'authority.change' &&
        NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
      const advertised = advertisedGameSessions.get(event.gameId);
      if (advertised?.sessionId === event.sessionId) {
        advertisedGameSessions.set(event.gameId, {
          ...advertised,
          payload: {
            ...advertised.payload,
            authorityPetId: event.payload.authorityPetId,
            authorityEpoch: event.payload.authorityEpoch
          }
        });
      }
      gameRuntime.receive(event);
      return;
    }
    if (event.kind === 'session.end' &&
        NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
      if (event.payload?.sessionClosed) {
        const advertised = advertisedGameSessions.get(event.gameId);
        if (advertised?.sessionId === event.sessionId) {
          advertisedGameSessions.delete(event.gameId);
        }
        if (advertisedSceneStates.get(event.gameId)?.sessionId === event.sessionId) {
          advertisedSceneStates.delete(event.gameId);
        }
        remotePetSystem.clearSession(event.gameId, event.sessionId);
      } else {
        remotePetSystem.leaveSession(event.actorPetId, event.gameId, event.sessionId);
      }
    }
    gameRuntime.receive(event);
    if (!gameRuntime.active) {
      restoreDefaultScene('remote-game-exit');
    }
  });
  window.desktopPet.onRemoteInteractionCommand(({ targetPetId, action }) => {
    window.desktopPet.sendInteraction(targetPetId, action);
  });
  window.desktopPet.onRemoteGameCommand(joinRemoteGame);

  window.addEventListener('resize', resize);
  resize();
  clampPetToSelectedDisplay();
  pet.prevX = pet.x;
  pet.prevY = pet.y;
  renderEngine.start();
})();
