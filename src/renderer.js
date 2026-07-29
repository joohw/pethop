(() => {
  'use strict';

  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d', { alpha: true });
  const hint = document.getElementById('hint');
  const sprite = new Image();
  sprite.src = '../assets/pet.png';
  let localAnimations = new Map();
  const localPoseColliders = new Map();

  function animationCell(image, spriteProfile, row, column, flipX = false) {
    const width = Number(spriteProfile?.cellWidth) || 192;
    const height = Number(spriteProfile?.cellHeight) || 208;
    const cell = document.createElement('canvas');
    cell.width = width;
    cell.height = height;
    const cellContext = cell.getContext('2d', { alpha: true });
    cellContext.imageSmoothingEnabled = false;
    if (flipX) {
      cellContext.translate(width, 0);
      cellContext.scale(-1, 1);
    }
    cellContext.drawImage(
      image,
      column * width,
      row * height,
      width,
      height,
      0,
      0,
      width,
      height
    );
    return cell;
  }

  function buildAnimationSet(image, profile) {
    const definitions = profile?.animations || {};
    const animations = new Map();
    for (const [name, definition] of Object.entries(definitions)) {
      if (definition.source) continue;
      animations.set(name, {
        fps: Number(definition.fps) || 1,
        playback: definition.playback || 'loop',
        frames: definition.frames.map((column) =>
          animationCell(image, profile.sprite, definition.row, column)
        )
      });
    }
    for (const [name, definition] of Object.entries(definitions)) {
      if (!definition.source) continue;
      const source = animations.get(definition.source);
      if (!source) continue;
      animations.set(name, {
        fps: source.fps,
        playback: source.playback,
        frames: source.frames.map((frame) =>
          animationCell(frame, {
            cellWidth: frame.width,
            cellHeight: frame.height
          }, 0, 0, Boolean(definition.flipX))
        )
      });
    }
    if (!animations.has('move-left') && animations.has('move-right')) {
      const source = animations.get('move-right');
      animations.set('move-left', {
        fps: source.fps,
        playback: source.playback,
        frames: source.frames.map((frame) =>
          animationCell(frame, {
            cellWidth: frame.width,
            cellHeight: frame.height
          }, 0, 0, true)
        )
      });
    }
    return animations;
  }

  function fallbackAnimationName(name, animations, direction = 1) {
    if (animations.has(name)) return name;
    if (name === 'move-left' && animations.has('move-right')) return 'move-right';
    if ((name === 'move-up' || name === 'move-down') && animations.has('move-right')) {
      return 'move-right';
    }
    if (name === 'dizzy' && animations.has('hit')) return 'hit';
    if (name === 'hit') {
      const movement = direction < 0 ? 'move-left' : 'move-right';
      if (animations.has(movement)) return movement;
    }
    return animations.has('idle') ? 'idle' : null;
  }

  function frameFromAnimation(animations, name, elapsed = 0, direction = 1) {
    const resolved = fallbackAnimationName(name, animations, direction);
    const animation = resolved ? animations.get(resolved) : null;
    if (!animation?.frames.length) {
      return localAnimations.get('idle')?.frames[0] || sprite;
    }
    const rawIndex = Math.floor(Math.max(0, elapsed) * animation.fps);
    const index = animation.playback === 'loop'
      ? rawIndex % animation.frames.length
      : Math.min(animation.frames.length - 1, rawIndex);
    return animation.frames[index];
  }

  function resolveLocalPose(_sceneAnimation, baseAnimation, elapsed = performance.now() / 1000) {
    return frameFromAnimation(localAnimations, baseAnimation, elapsed, pet.direction);
  }

  const PET_RADIUS = 40;
  const PET_SIZE = 88;
  const PET_COLLIDER_PADDING = 2;
  const MAX_PULL = 150;
  const GRAVITY = 920;

  const State = Object.freeze({
    SLING_READY: 'sling-ready',
    SLING_MOVING: 'sling-moving',
    AIM_LEFT: 'aim-left',
    AIM_RIGHT: 'aim-right',
    AIM_UP: 'aim-up',
    DRAG_HOLD: 'drag-hold',
    DRAG_LEFT: 'drag-left',
    DRAG_RIGHT: 'drag-right',
    DRAG_UP: 'drag-up',
    DRAG_DOWN: 'drag-down',
    FLY_RISE_LEFT: 'fly-rise-left',
    FLY_RISE_RIGHT: 'fly-rise-right',
    FLY_FALL_LEFT: 'fly-fall-left',
    FLY_FALL_RIGHT: 'fly-fall-right',
    IMPACT: 'impact',
    LANDING: 'landing',
    IDLE: 'idle',
    WALK_LEFT: 'walk-left',
    WALK_RIGHT: 'walk-right',
    WALL_CLING_LEFT: 'wall-cling-left',
    WALL_CLING_RIGHT: 'wall-cling-right',
    PUNCHED_LEFT: 'punched-left',
    PUNCHED_RIGHT: 'punched-right',
    HEART: 'heart',
    DIZZY: 'dizzy',
    SLEEP: 'sleep',
    PLAYING: 'playing'
  });

  const stateLabels = Object.freeze({
    [State.SLING_READY]: '等待发射',
    [State.SLING_MOVING]: '准备弹射',
    [State.AIM_LEFT]: '瞄准左侧',
    [State.AIM_RIGHT]: '瞄准右侧',
    [State.AIM_UP]: '向上蓄力',
    [State.DRAG_HOLD]: '被抓住',
    [State.DRAG_LEFT]: '向左拖动',
    [State.DRAG_RIGHT]: '向右拖动',
    [State.DRAG_UP]: '向上拖动',
    [State.DRAG_DOWN]: '向下拖动',
    [State.FLY_RISE_LEFT]: '向左上升',
    [State.FLY_RISE_RIGHT]: '向右上升',
    [State.FLY_FALL_LEFT]: '向左下落',
    [State.FLY_FALL_RIGHT]: '向右下落',
    [State.IMPACT]: '碰撞反弹',
    [State.LANDING]: '落地缓冲',
    [State.IDLE]: '原地待机',
    [State.WALK_LEFT]: '向左爬行',
    [State.WALK_RIGHT]: '向右爬行',
    [State.WALL_CLING_LEFT]: '抓住左侧屏幕边缘',
    [State.WALL_CLING_RIGHT]: '抓住右侧屏幕边缘',
    [State.PUNCHED_LEFT]: '被锤向左',
    [State.PUNCHED_RIGHT]: '被锤向右',
    [State.HEART]: '爱心反应',
    [State.DIZZY]: '眩晕',
    [State.SLEEP]: '睡眠',
    [State.PLAYING]: '游玩中'
  });

  const airborneStates = new Set([
    State.FLY_RISE_LEFT,
    State.FLY_RISE_RIGHT,
    State.FLY_FALL_LEFT,
    State.FLY_FALL_RIGHT,
    State.IMPACT,
    State.PUNCHED_LEFT,
    State.PUNCHED_RIGHT
  ]);

  const aimingStates = new Set([State.AIM_LEFT, State.AIM_RIGHT, State.AIM_UP]);
  const wallClingStates = new Set([State.WALL_CLING_LEFT, State.WALL_CLING_RIGHT]);
  const draggingStates = new Set([
    State.DRAG_HOLD,
    State.DRAG_LEFT,
    State.DRAG_RIGHT,
    State.DRAG_UP,
    State.DRAG_DOWN
  ]);

  const skills = [
    { id: 'rocket' },
    { id: 'bounce' },
    { id: 'float' },
    { id: 'chaos' }
  ];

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
  let lastTime = performance.now();
  let interactive = false;
  let pointerMode = null;
  let dragOffset = { x: 0, y: 0 };
  let previousPointer = { x: 0, y: 0 };
  let settleTime = 0;
  let petHovered = false;
  let remoteHovered = null;
  let networkSequence = 0;
  let receivedDesktopBounds = false;
  let lastNetworkPublish = 0;
  const NETWORK_PUBLISH_INTERVAL_MS = 50;
  let slingshotLaunched = false;
  let gameWorldSpace = null;

  const NETWORK_SYNCED_GAME_IDS = new Set(['runner', 'ski-adventure']);
  const advertisedGameSessions = new Map();
  const advertisedSceneStates = new Map();
  const remoteScenePoses = new window.PetGameRuntime.RemoteScenePoseBuffer();
  const remoteDesktopSnapshots = new Map();
  const remotePets = new Map();
  const interactionParticles = [];
  const petCollider = {
    radiusX: PET_RADIUS,
    radiusY: PET_RADIUS,
    offsetX: 0,
    offsetY: 0
  };

  const launchAnchorPoint = { x: 94, y: 423 };
  const pet = {
    x: 94,
    y: 423,
    prevX: 94,
    prevY: 423,
    vx: 0,
    vy: 0,
    rotation: 0,
    skill: null,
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
      this.previous = this.state;
      this.state = next;
      this.age = 0;
      this.reason = reason;
      this.transitionCount += 1;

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
  gameRegistry.register('default', () => new window.PetDefaultScene.DefaultDesktopScene({
    update: updateDefaultDesktop,
    draw: drawDefaultDesktop,
    publicPose: defaultDesktopPublicPose
  }));
  gameRegistry.register('slingshot', (options) =>
    new window.PetSlingshotScene.SlingshotScene({
      ...options,
      enter: enterSlingshotScene,
      update: updateDefaultDesktop,
      draw: drawSlingshotScene,
      publicPose: defaultDesktopPublicPose,
      shouldExit: () => slingshotLaunched &&
        !airborneStates.has(fsm.state) &&
        !aimingStates.has(fsm.state) &&
        fsm.state !== State.SLING_READY &&
        fsm.state !== State.SLING_MOVING
    })
  );
  gameRegistry.register('runner', (options) => new window.PetRunnerGame.RunnerGame({
    ...options,
    viewport: () => selectedDisplay(),
    sprite,
    resolvePose: resolveLocalPose,
    onFinish: (result) => gameRuntime.emit('state', {
      phase: 'player-hit',
      score: result.score,
      elapsed: result.elapsed,
      hitCount: result.hitCount
    })
  }));
  gameRegistry.register('ski-adventure', (options) =>
    new window.PetSkiAdventure.SkiAdventureGame({
      ...options,
      viewport: () => selectedDisplay(),
      sprite,
      resolvePose: resolveLocalPose,
      onPlayerDeath: (result) => gameRuntime.emit('state', {
        phase: 'player-death',
        score: result.score,
        distance: result.distance,
        deathCount: result.deathCount
      })
    })
  );
  const gameRuntime = new window.PetGameRuntime.GameModeRuntime({
    registry: gameRegistry,
    publish: (event) => {
      if (NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
        if (event.kind === 'session.start') {
          advertisedGameSessions.set(event.gameId, event);
        } else if (event.kind === 'session.end' &&
            advertisedGameSessions.get(event.gameId)?.sessionId === event.sessionId) {
          advertisedGameSessions.delete(event.gameId);
        }
      }
      window.desktopPet.sendGameEvent(event);
    },
    onExit: () => restoreDefaultScene('scene-exit')
  });
  gameRuntime.start('default', { announce: false, sessionId: 'desktop-default' });

  function isSpecialSceneActive() {
    return Boolean(gameRuntime.active && gameRuntime.active.gameId !== 'default');
  }

  function isKeyboardGameActive() {
    return isSpecialSceneActive() && gameRuntime.active.gameId !== 'slingshot';
  }

  function restoreDefaultScene(reason = 'scene-exit') {
    pointerMode = null;
    slingshotLaunched = false;
    gameWorldSpace = null;
    fsm.transition(State.IDLE, reason);
    gameRuntime.start('default', { announce: false, sessionId: 'desktop-default' });
    syncRemoteScenePresentations();
    setInteractive(petHovered || Boolean(remoteHovered));
  }

  function startGameMode(gameId, options = {}) {
    pointerMode = null;
    if (NETWORK_SYNCED_GAME_IDS.has(gameId)) {
      if (!gameWorldSpace) {
        gameWorldSpace = {
          ...pointToNetworkSpace(pet.x, pet.y, 0, 0),
          velocityU: 0,
          velocityV: 0
        };
      }
      fsm.transition(State.PLAYING, `game-enter:${gameId}`);
    }
    const advertisedSession = NETWORK_SYNCED_GAME_IDS.has(gameId)
      ? advertisedGameSessions.get(gameId)
      : null;
    if (advertisedSession && !options.sessionId) {
      if (gameRuntime.active?.gameId === advertisedSession.gameId &&
          gameRuntime.active?.sessionId === advertisedSession.sessionId) {
        syncRemoteScenePresentations();
        setInteractive(true);
        return;
      }
      if (gameRuntime.join(advertisedSession)) {
        applyAdvertisedSceneState(advertisedSession);
        syncRemoteScenePresentations();
        setInteractive(true);
        return;
      }
    }
    gameRuntime.start(gameId, options);
    syncRemoteScenePresentations();
    setInteractive(true);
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
    launchPoint: { x: launchAnchorPoint.x, y: launchAnchorPoint.y }
  };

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

    const scaleX = PET_SIZE / outlineCanvas.width;
    const scaleY = PET_SIZE / outlineCanvas.height;
    return {
      radiusX: Math.min(
        PET_SIZE / 2,
        (right - left + 1) * scaleX / 2 + PET_COLLIDER_PADDING
      ),
      radiusY: Math.min(
        PET_SIZE / 2,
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
    petCollisionEngine?.setRadii(petCollider.radiusX, petCollider.radiusY);
    clampPetToSelectedDisplay();
  }

  function currentPetCollisionShape(now = performance.now()) {
    const pose = poseForState(now);
    const rotation = pose.rotation;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const scaleX = Math.abs(pose.sx);
    const scaleY = Math.abs(pose.sy);
    const localOffsetX = petCollider.offsetX * scaleX * (pose.flip ? -1 : 1);
    const localOffsetY = petCollider.offsetY * scaleY;
    return {
      x: pet.x + localOffsetX * cos - localOffsetY * sin,
      y: pet.y + pose.bob + localOffsetX * sin + localOffsetY * cos,
      radiusX: Math.hypot(petCollider.radiusX * scaleX * cos, petCollider.radiusY * scaleY * sin),
      radiusY: Math.hypot(petCollider.radiusX * scaleX * sin, petCollider.radiusY * scaleY * cos)
    };
  }

  function clampPetToSelectedDisplay() {
    const display = selectedDisplay();
    const movement = window.PetScreenSpace.movementBounds(display);
    const shape = currentPetCollisionShape();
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
      coordinateVersion: 2,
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

  function pointToSceneSpace(x, y, vx, vy) {
    const display = selectedDisplay();
    return {
      coordinateVersion: 1,
      u: (x - display.x) / display.width,
      v: (y - display.y) / display.height,
      velocityU: vx / display.width,
      velocityV: vy / display.height
    };
  }

  function sceneSpaceToPoint(space) {
    const display = selectedDisplay();
    return {
      x: display.x + Number(space.u) * display.width,
      y: display.y + Number(space.v) * display.height,
      vx: Number(space.velocityU || 0) * display.width,
      vy: Number(space.velocityV || 0) * display.height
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
    const sameSceneSession = remote.sceneSpace &&
      gameRuntime.active?.gameId === remote.sceneId &&
      gameRuntime.active?.sessionId === remote.sessionId;
    return sameSceneSession
      ? sceneSpaceToPoint(remote.sceneSpace)
      : networkSpaceToPoint(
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
      coordinateVersion: 2,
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

  function rememberRemoteDesktopSnapshot(snapshot) {
    const previous = remoteDesktopSnapshots.get(snapshot.petId);
    if (!previous || Number(snapshot.seq) > Number(previous.seq)) {
      remoteDesktopSnapshots.set(snapshot.petId, {
        ...snapshot,
        ...(snapshot.asset ? {} : { asset: previous?.asset })
      });
    } else if (snapshot.asset) {
      remoteDesktopSnapshots.set(snapshot.petId, {
        ...previous,
        asset: snapshot.asset
      });
    }
  }

  function applyRemoteAsset(remote, asset) {
    if (!asset?.dataUrl || asset.hash === remote.assetHash) return false;
    const remoteImage = new Image();
    const assetHash = asset.hash;
    const changedExistingAsset = Boolean(remote.assetHash);
    remote.pendingAssetHash = assetHash;
    remoteImage.addEventListener('load', () => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.image = remoteImage;
      remote.assetHash = assetHash;
      remote.pendingAssetHash = null;
      remote.animations = buildAnimationSet(remoteImage, asset.profile);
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
      const corrected = targetForRemote(remote);
      remote.x = corrected.x;
      remote.y = corrected.y;
      remote.targetX = corrected.x;
      remote.targetY = corrected.y;
      remote.vx = corrected.vx;
      remote.vy = corrected.vy;
      if (changedExistingAsset) {
        const petName = remote.displayName || '远程宠物';
        const skinName = asset.profile?.name || '新宠物';
        showHint(`${petName} 已切换为 ${skinName}`);
      }
    });
    remoteImage.addEventListener('error', () => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.pendingAssetHash = null;
      if (changedExistingAsset) {
        showHint(`${remote.displayName || '远程宠物'} 的新宠物素材加载失败`);
      }
    });
    remoteImage.src = asset.dataUrl;
    return true;
  }

  function receiveRemotePet(snapshot, options = {}) {
    if (!snapshot || typeof snapshot.petId !== 'string' || !snapshot.space) return;
    if (!snapshot.publicPose && !options.skipDesktopCache) {
      rememberRemoteDesktopSnapshot(snapshot);
    }
    const existing = remotePets.get(snapshot.petId);
    const previousSequence = Number(existing?.seq);
    const expectedAssetHash = snapshot.assetHash || snapshot.asset?.hash || null;
    if (existing && expectedAssetHash &&
        expectedAssetHash !== existing.assetHash &&
        expectedAssetHash !== existing.pendingAssetHash &&
        !snapshot.asset) {
      existing.pendingAssetHash = expectedAssetHash;
      showHint(`${existing.displayName || '远程宠物'} 正在切换宠物…`);
    }
    if (existing) applyRemoteAsset(existing, snapshot.asset);
    if (existing && !options.force &&
        Number(snapshot.seq) <= previousSequence) return;
    const remote = existing || {
      petId: snapshot.petId,
      ownerId: snapshot.ownerId,
      displayName: snapshot.displayName || '远程宠物',
      x: 0,
      y: 0,
      targetX: 0,
      targetY: 0,
      vx: 0,
      vy: 0,
      state: snapshot.state,
      direction: snapshot.direction || 1,
      seq: -1,
      image: sprite,
      collider: { ...petCollider },
      assetHash: null,
      pendingAssetHash: null,
      space: snapshot.space,
      targetDisplayId: snapshot.targetDisplayId,
      hit: 0,
      opacity: 1,
      publicRotation: null,
      animations: new Map(),
      sceneId: null,
      sessionId: null,
      sceneSpace: null,
      stateAgeMs: Number(snapshot.stateAgeMs) || 0,
      stateReceivedAt: performance.now(),
      animationKey: null,
      animationElapsedOffset: 0,
      animationStartedAt: performance.now(),
      lastSeen: performance.now()
    };
    const receivedAt = performance.now();
    const nextBasePose = snapshot.publicPose
      ? snapshot.basePose
      : basePoseForState(snapshot.state);
    const nextAnimationKey = snapshot.publicPose
      ? `${snapshot.sceneId}:${snapshot.scenePose}:${nextBasePose}`
      : `${snapshot.state}:${nextBasePose}`;
    if (remote.animationKey !== nextAnimationKey) {
      remote.animationKey = nextAnimationKey;
      remote.animationElapsedOffset = snapshot.publicPose
        ? 0
        : (Number(snapshot.stateAgeMs) || 0) / 1000;
      remote.animationStartedAt = receivedAt;
    } else if (!snapshot.publicPose) {
      remote.animationElapsedOffset = (Number(snapshot.stateAgeMs) || 0) / 1000;
      remote.animationStartedAt = receivedAt;
    }
    if (snapshot.publicPose) {
      remote.sceneId = snapshot.sceneId;
      remote.sessionId = snapshot.sessionId;
      remote.sceneSpace = snapshot.sceneSpace || null;
    }
    remote.space = snapshot.space;
    remote.targetDisplayId = snapshot.targetDisplayId;
    const target = targetForRemote(remote);
    if (!existing) {
      remote.x = target.x;
      remote.y = target.y;
    }
    remote.targetX = target.x;
    remote.targetY = target.y;
    remote.vx = target.vx;
    remote.vy = target.vy;
    remote.state = snapshot.state;
    remote.stateAgeMs = Number(snapshot.stateAgeMs) || 0;
    remote.stateReceivedAt = receivedAt;
    remote.direction = snapshot.direction || 1;
    remote.seq = options.preserveSequence && Number.isFinite(previousSequence)
      ? Math.max(previousSequence, Number(snapshot.seq))
      : Number(snapshot.seq);
    remote.displayName = snapshot.displayName || remote.displayName;
    remote.space = snapshot.space;
    remote.targetDisplayId = snapshot.targetDisplayId;
    remote.lastSeen = performance.now();
    if (!snapshot.publicPose) {
      remote.opacity = 1;
      remote.publicRotation = null;
      remote.sceneId = null;
      remote.sessionId = null;
      remote.sceneSpace = null;
      remote.scenePose = null;
      remote.basePose = basePoseForState(snapshot.state);
    } else {
      remote.basePose = snapshot.basePose;
    }

    if (!existing) applyRemoteAsset(remote, snapshot.asset);
    remotePets.set(snapshot.petId, remote);
  }

  function applyPetProfile(profile) {
    if (!profile?.pet?.dataUrl) return;
    localPoseColliders.clear();
    sprite.addEventListener('load', () => {
      localAnimations = buildAnimationSet(sprite, profile.pet);
      for (const [name, animation] of localAnimations) {
        for (const [index, frame] of animation.frames.entries()) {
          updateLocalPoseCollider(`${name}:${index}`, frame);
        }
      }
    }, { once: true });
    sprite.src = profile.pet.dataUrl;
  }

  function remotePetAt(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const remote of remotePets.values()) {
      const collider = remote.collider || petCollider;
      const dx = (x - remote.x - collider.offsetX) / (collider.radiusX + 13);
      const dy = (y - remote.y - collider.offsetY) / (collider.radiusY + 13);
      const distance = Math.hypot(dx, dy);
      if (distance <= 1 && distance < bestDistance) {
        best = remote;
        bestDistance = distance;
      }
    }
    return best;
  }

  function publishNetworkSnapshot(now) {
    if (now - lastNetworkPublish < NETWORK_PUBLISH_INTERVAL_MS) return;
    lastNetworkPublish = now;
    window.desktopPet.publishSnapshot({
      petId: 'local',
      ownerId: 'local',
      seq: ++networkSequence,
      sentAt: Date.now(),
      state: fsm.state,
      stateAgeMs: Math.round(fsm.age * 1000),
      direction: pet.direction,
      rotation: pet.rotation,
      space: pointToNetworkSpace(pet.x, pet.y, pet.vx, pet.vy),
      topology: {
        virtualWidth: desktop.width,
        virtualHeight: desktop.height,
        displays: displays().map((display) => ({
          index: display.index,
          role: display.role,
          width: display.width,
          height: display.height,
          scaleFactor: display.scaleFactor
        }))
      }
    });
  }

  function publishGamePose(now) {
    if (now - lastNetworkPublish < NETWORK_PUBLISH_INTERVAL_MS) return;
    const pose = gameRuntime.publicPose();
    if (!pose?.transform) return;
    lastNetworkPublish = now;
    const transform = pose.transform;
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
      transform: {
        rotation: Number(transform.rotation) || 0,
        direction: Number(transform.direction) < 0 ? -1 : 1,
        opacity: Math.max(0, Math.min(1, Number(transform.opacity) || 0))
      },
      sceneSpace: pointToSceneSpace(
        Number(transform.x) || 0,
        Number(transform.y) || 0,
        Number(transform.vx) || 0,
        Number(transform.vy) || 0
      ),
      space: gameWorldSpace || pointToNetworkSpace(
        pet.x,
        pet.y,
        pet.vx,
        pet.vy
      )
    });
  }

  function applyRemoteScenePose(pose) {
    if (!pose || typeof pose.petId !== 'string' || !pose.space) return;
    const direction = Number(pose.transform?.direction) < 0 ? -1 : 1;
    const existing = remotePets.get(pose.petId);
    receiveRemotePet({
      ...pose,
      publicPose: true,
      state: State.PLAYING,
      stateAgeMs: 0,
      direction,
      rotation: Number(pose.transform?.rotation) || 0
    }, {
      force: Boolean(existing &&
        (existing.sceneId !== pose.sceneId ||
         existing.sessionId !== pose.sessionId))
    });
    const remote = remotePets.get(pose.petId);
    if (!remote || Number(remote.seq) !== Number(pose.seq)) return;
    remote.sceneId = pose.sceneId;
    remote.sessionId = pose.sessionId;
    remote.sceneSpace = pose.sceneSpace || null;
    remote.scenePose = pose.scenePose;
    remote.basePose = pose.basePose;
    remote.opacity = Math.max(0, Math.min(1, Number(pose.transform?.opacity) || 0));
    remote.publicRotation = Number(pose.transform?.rotation) || 0;
  }

  function applyRemotePlayingPresence(pose) {
    if (!pose || typeof pose.petId !== 'string' || !pose.space) return;
    const direction = Number(pose.transform?.direction) < 0 ? -1 : 1;
    const existing = remotePets.get(pose.petId);
    receiveRemotePet({
      ...pose,
      publicPose: true,
      state: State.PLAYING,
      stateAgeMs: 0,
      direction,
      scenePose: 'playing',
      basePose: 'idle',
      transform: {
        direction,
        rotation: 0,
        opacity: 1
      }
    }, {
      force: Boolean(existing &&
        (existing.sceneId !== pose.sceneId ||
         existing.sessionId !== pose.sessionId ||
         existing.state !== State.PLAYING))
    });
    const remote = remotePets.get(pose.petId);
    if (!remote || Number(remote.seq) !== Number(pose.seq)) return;
    remote.sceneId = pose.sceneId;
    remote.sessionId = pose.sessionId;
    remote.sceneSpace = pose.sceneSpace || null;
    remote.scenePose = pose.scenePose;
    remote.basePose = 'idle';
    remote.state = State.PLAYING;
    remote.opacity = 1;
    remote.publicRotation = null;
  }

  function receiveRemotePose(pose) {
    if (!remoteScenePoses.update(pose)) return;
    if (window.PetGameRuntime.isSameSceneSession(gameRuntime.active, pose)) {
      applyRemoteScenePose(pose);
    } else if (NETWORK_SYNCED_GAME_IDS.has(pose.sceneId)) {
      applyRemotePlayingPresence(pose);
    }
  }

  function restoreRemoteDesktopPresentation(petId) {
    const snapshot = remoteDesktopSnapshots.get(petId);
    if (!snapshot) {
      remotePets.delete(petId);
      return;
    }
    receiveRemotePet(snapshot, {
      force: true,
      preserveSequence: true,
      skipDesktopCache: true
    });
  }

  function applyAdvertisedSceneState(session) {
    const event = advertisedSceneStates.get(session.gameId);
    if (!event || event.sessionId !== session.sessionId) return false;
    return gameRuntime.receive(event);
  }

  function syncRemoteScenePresentations() {
    for (const remote of [...remotePets.values()]) {
      const pose = remoteScenePoses.get(remote.petId);
      if (!pose && remote.sceneId) {
        restoreRemoteDesktopPresentation(remote.petId);
      }
    }
    for (const pose of remoteScenePoses.all()) {
      if (window.PetGameRuntime.isSameSceneSession(gameRuntime.active, pose)) {
        applyRemoteScenePose(pose);
      } else if (NETWORK_SYNCED_GAME_IDS.has(pose.sceneId)) {
        applyRemotePlayingPresence(pose);
      }
    }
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

  function applyInteraction(event) {
    if (!event) return;
    if (event.targetLocal) {
      if (event.action === 'heart') {
        spawnHearts(pet.x, pet.y);
        pet.reactionAirborne = airborneStates.has(fsm.state);
        fsm.transition(State.HEART, 'remote-heart');
      } else if (event.action === 'punch') {
        const actor = remotePets.get(event.actorPetId);
        const punchedLeft = actor && actor.x > pet.x;
        pet.skill = null;
        pet.flightAge = 0;
        pet.vx = punchedLeft ? -520 : 520;
        pet.vy = -430;
        settleTime = 0;
        pet.squish = 1;
        fsm.transition(
          punchedLeft ? State.PUNCHED_LEFT : State.PUNCHED_RIGHT,
          'remote-punch'
        );
      }
      return;
    }
    const target = remotePets.get(event.targetPetId);
    if (!target) return;
    if (event.action === 'heart') spawnHearts(target.x, target.y);
    if (event.action === 'punch') target.hit = 1;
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

  function resetPet(showHelp = true) {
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
    pet.skill = null;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.transition(State.SLING_READY, 'reset');
    if (showHelp) {
      showHint('弹弓场景：向后拖动宠物瞄准 · 松开发射 · Esc 退出场景', 5200);
    }
  }

  function enterSlingshotScene() {
    slingshotLaunched = false;
    resetPet(true);
  }

  function selectSkill() {
    pet.skill = skills[Math.floor(Math.random() * skills.length)];
    pet.flightAge = 0;
  }

  function launch(vx, vy) {
    if (gameRuntime.active?.gameId === 'slingshot') slingshotLaunched = true;
    selectSkill();
    pet.vx = vx;
    pet.vy = vy;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.syncAirborne();
  }

  function petHitTest(x, y) {
    const shape = currentPetCollisionShape();
    return Math.hypot(
      (x - shape.x) / (shape.radiusX + 13),
      (y - shape.y) / (shape.radiusY + 13)
    ) <= 1;
  }

  function hitTest(x, y) {
    return petHitTest(x, y) || Boolean(remotePetAt(x, y));
  }

  function setInteractive(value) {
    if (interactive === value) return;
    interactive = value;
    window.desktopPet.setInteractive(value);
  }

  function beginPointer(event) {
    if (isKeyboardGameActive()) {
      gameRuntime.input({ control: 'jump', phase: 'trigger' });
      return;
    }
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (!petHitTest(event.clientX, event.clientY)) return;
    dragOffset.x = event.clientX - pet.x;
    dragOffset.y = event.clientY - pet.y;
    if (fsm.state === State.SLING_READY) {
      pointerMode = 'aim';
      fsm.transition(State.AIM_UP, 'aim-start');
    } else {
      pointerMode = 'pet';
      pet.vx = 0;
      pet.vy = 0;
      fsm.transition(State.DRAG_HOLD, 'free-drag-start');
    }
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
    }
  }

  function endPointer(event) {
    if (pointerMode === 'aim') {
      const anchor = launchAnchor();
      const dx = anchor.x - pet.x;
      const dy = anchor.y - pet.y;
      if (Math.hypot(dx, dy) > 12) launch(dx * 7.2, dy * 7.2);
      else resetPet(false);
    } else if (pointerMode === 'pet') {
      const anchor = launchAnchor();
      if (gameRuntime.active?.gameId === 'slingshot' &&
          Math.hypot(pet.x - anchor.x, pet.y - anchor.y) < 98) {
        resetPet(false);
      } else {
        fsm.transition(State.LANDING, 'free-drag-release');
      }
    }
    pointerMode = null;
    setInteractive(hitTest(event.clientX, event.clientY));
  }

  window.addEventListener('mousemove', (event) => {
    if (isKeyboardGameActive()) {
      setInteractive(true);
      return;
    }
    petHovered = petHitTest(event.clientX, event.clientY);
    remoteHovered = remotePetAt(event.clientX, event.clientY)?.petId || null;
    if (pointerMode) updatePointer(event);
    else setInteractive(petHovered || Boolean(remoteHovered));
  });

  window.addEventListener('mousedown', (event) => {
    if (isKeyboardGameActive()) {
      if (event.button === 0) {
        gameRuntime.input({ control: 'jump', phase: 'trigger' });
      }
      return;
    }
    if (event.button !== 0 || !hitTest(event.clientX, event.clientY)) return;
    beginPointer(event);
  });

  window.addEventListener('mouseup', (event) => {
    if (isKeyboardGameActive()) return;
    if (!pointerMode) return;
    endPointer(event);
  });

  window.addEventListener('contextmenu', (event) => {
    if (!hitTest(event.clientX, event.clientY)) return;
    event.preventDefault();
    const remote = remotePetAt(event.clientX, event.clientY);
    if (remote) window.desktopPet.showRemoteMenu(remote.petId);
    else window.desktopPet.showMenu();
  });

  window.addEventListener('keydown', (event) => {
    if (!isKeyboardGameActive()) return;
    if (event.code === 'Space' || event.code === 'ArrowUp') {
      event.preventDefault();
      gameRuntime.input({ control: 'jump', phase: 'trigger' });
    } else if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({ control: 'move-left', phase: 'start' });
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      event.preventDefault();
      if (!event.repeat) gameRuntime.input({ control: 'move-right', phase: 'start' });
    } else if (event.code === 'Escape') {
      event.preventDefault();
      stopGameMode();
    }
  });

  window.addEventListener('keyup', (event) => {
    if (!isKeyboardGameActive()) return;
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      event.preventDefault();
      gameRuntime.input({ control: 'move-left', phase: 'stop' });
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      event.preventDefault();
      gameRuntime.input({ control: 'move-right', phase: 'stop' });
    }
  });

  window.addEventListener('blur', () => {
    if (!isKeyboardGameActive()) return;
    gameRuntime.input({ control: 'move-left', phase: 'stop' });
    gameRuntime.input({ control: 'move-right', phase: 'stop' });
  });

  function noteImpact(speed) {
    pet.squish = Math.min(1, Math.max(pet.squish, speed / 900));
    if (speed > 700) fsm.transition(State.DIZZY, 'heavy-collision');
    else if (speed > 150) fsm.transition(State.IMPACT, 'collision');
  }

  function bounce(nx, ny, restitution) {
    const dot = pet.vx * nx + pet.vy * ny;
    if (dot >= 0) return false;
    const impactSpeed = Math.abs(dot);
    pet.vx -= (1 + restitution) * dot * nx;
    pet.vy -= (1 + restitution) * dot * ny;
    noteImpact(impactSpeed);
    return true;
  }

  function collideDesktop() {
    const restitution = pet.skill?.id === 'bounce' ? 0.93 : 0.68;
    const display = selectedDisplay();
    const movement = window.PetScreenSpace.movementBounds(display);
    const left = movement.x;
    const top = movement.y;
    const right = movement.x + movement.width;
    const bottom = movement.y + movement.height;
    const contacts = { left: false, right: false, top: false, bottom: false };
    let shape = currentPetCollisionShape();
    if (shape.x - shape.radiusX < left) {
      pet.x += left - (shape.x - shape.radiusX);
      bounce(1, 0, restitution);
      contacts.left = true;
    } else if (shape.x + shape.radiusX > right) {
      pet.x -= shape.x + shape.radiusX - right;
      bounce(-1, 0, restitution);
      contacts.right = true;
    }
    shape = currentPetCollisionShape();
    if (shape.y - shape.radiusY < top) {
      pet.y += top - (shape.y - shape.radiusY);
      bounce(0, 1, restitution);
      contacts.top = true;
    } else if (shape.y + shape.radiusY > bottom) {
      pet.y -= shape.y + shape.radiusY - bottom;
      bounce(0, -1, restitution);
      pet.vx *= 0.88;
      contacts.bottom = true;
    }
    return contacts;
  }

  class PetCollisionEngine {
    constructor(radiusX, radiusY, onImpact = () => {}) {
      this.radiusX = radiusX;
      this.radiusY = radiusY;
      this.onImpact = onImpact;
      this.activeContacts = new Set();
      this.collisionCount = 0;
    }

    setRadii(radiusX, radiusY) {
      this.radiusX = radiusX;
      this.radiusY = radiusY;
    }

    resolve(localPet, remotes, velocityOverride = null) {
      const nextContacts = new Set();
      const contacts = [];
      const minimumDistanceX = this.radiusX * 2;
      const minimumDistanceY = this.radiusY * 2;

      for (const remote of remotes.values()) {
        let dx = localPet.x - remote.x;
        let dy = localPet.y - remote.y;
        let normalizedDistance = Math.hypot(
          dx / minimumDistanceX,
          dy / minimumDistanceY
        );
        if (normalizedDistance >= 1) continue;

        if (normalizedDistance < 0.001) {
          dx = localPet.direction < 0 ? -1 : 1;
          dy = 0;
          normalizedDistance = Math.abs(dx / minimumDistanceX);
        }

        const distance = Math.hypot(dx, dy);
        const directionX = dx / distance;
        const directionY = dy / distance;
        const contactDistance = 1 / Math.hypot(
          directionX / minimumDistanceX,
          directionY / minimumDistanceY
        );
        const overlap = contactDistance - distance;
        let nx = dx / (minimumDistanceX * minimumDistanceX);
        let ny = dy / (minimumDistanceY * minimumDistanceY);
        const normalLength = Math.hypot(nx, ny);
        nx /= normalLength;
        ny /= normalLength;
        const correction = Math.max(0, overlap - 0.4) * 0.92 + Math.min(overlap, 0.4);
        localPet.x += nx * correction;
        localPet.y += ny * correction;

        const localVx = velocityOverride?.vx ?? localPet.vx;
        const localVy = velocityOverride?.vy ?? localPet.vy;
        const relativeVx = localVx - (remote.vx || 0);
        const relativeVy = localVy - (remote.vy || 0);
        const normalSpeed = relativeVx * nx + relativeVy * ny;
        const impactSpeed = Math.max(0, -normalSpeed);

        if (normalSpeed < 0) {
          const restitution = impactSpeed > 500 ? 0.78 : impactSpeed > 120 ? 0.58 : 0.34;
          const normalImpulse = -(1 + restitution) * normalSpeed / 2;
          localPet.vx = localVx + normalImpulse * nx;
          localPet.vy = localVy + normalImpulse * ny;

          const tx = -ny;
          const ty = nx;
          const tangentSpeed = relativeVx * tx + relativeVy * ty;
          const rawFrictionImpulse = -tangentSpeed / 2;
          const frictionLimit = normalImpulse * 0.18;
          const frictionImpulse = Math.max(
            -frictionLimit,
            Math.min(frictionLimit, rawFrictionImpulse)
          );
          localPet.vx += frictionImpulse * tx;
          localPet.vy += frictionImpulse * ty;
        }

        const contactStarted = !this.activeContacts.has(remote.petId);
        nextContacts.add(remote.petId);
        remote.hit = Math.max(remote.hit, Math.min(1, impactSpeed / 420 + 0.28));
        if (contactStarted) {
          this.collisionCount += 1;
          if (impactSpeed > 90) this.onImpact(impactSpeed);
        }
        contacts.push({ remote, nx, ny, impactSpeed, contactStarted });
      }

      this.activeContacts = nextContacts;
      return contacts;
    }
  }

  function runCollisionEngineSelfTest() {
    const engine = new PetCollisionEngine(40, 46);
    const local = { x: 0, y: 0, vx: 160, vy: 0, direction: 1 };
    const remote = new Map([['remote', {
      petId: 'remote',
      x: 70,
      y: 0,
      vx: -160,
      vy: 0,
      hit: 0
    }]]);
    const contacts = engine.resolve(local, remote);
    return contacts.length === 1 &&
      local.x < 0 &&
      local.vx < 160 &&
      engine.collisionCount === 1;
  }

  const collisionEngineSelfTestPassed = runCollisionEngineSelfTest();
  const petCollisionEngine = new PetCollisionEngine(
    petCollider.radiusX,
    petCollider.radiusY,
    noteImpact
  );
  function updateAirborne(dt) {
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.flightAge += dt;
    let gravity = GRAVITY;
    if (pet.skill?.id === 'float') gravity *= 0.28;
    if (pet.skill?.id === 'rocket' && pet.flightAge < 1.45) {
      const speed = Math.max(1, Math.hypot(pet.vx, pet.vy));
      pet.vx += (pet.vx / speed) * 520 * dt;
      pet.vy += (pet.vy / speed) * 520 * dt;
    }
    if (pet.skill?.id === 'chaos') {
      const turn = Math.sin(pet.flightAge * 13) * 2.2 * dt;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const vx = pet.vx * cos - pet.vy * sin;
      pet.vy = pet.vx * sin + pet.vy * cos;
      pet.vx = vx;
    }
    pet.vy += gravity * dt;
    pet.vx *= Math.pow(0.997, dt * 60);
    pet.x += pet.vx * dt;
    pet.y += pet.vy * dt;
    const desktopContacts = collideDesktop();
    if (gameRuntime.active?.gameId === 'default' &&
        (desktopContacts.left || desktopContacts.right)) {
      pet.wallClingAirborne = true;
      fsm.transition(
        desktopContacts.left ? State.WALL_CLING_LEFT : State.WALL_CLING_RIGHT,
        'airborne-screen-edge'
      );
      settleTime = 0;
      return;
    }

    if (fsm.state === State.HEART) {
      if (fsm.age > 1.15) fsm.syncAirborne();
    } else if (fsm.state === State.IMPACT) {
      if (fsm.age > 0.13) fsm.syncAirborne();
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      if (fsm.age > 0.34) fsm.syncAirborne();
    } else {
      const expected = pet.vy < -35
        ? (pet.vx < 0 ? State.FLY_RISE_LEFT : State.FLY_RISE_RIGHT)
        : (pet.vx < 0 ? State.FLY_FALL_LEFT : State.FLY_FALL_RIGHT);
      if (fsm.state !== expected) fsm.transition(expected, 'air-direction-change');
    }

    const speed = Math.hypot(pet.vx, pet.vy);
    if (speed < 70) settleTime += dt;
    else settleTime = 0;
    if (settleTime > 1.15 || pet.flightAge > 18) {
      fsm.transition(State.LANDING, 'flight-settled');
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
      const display = selectedDisplay();
      const movement = window.PetScreenSpace.movementBounds(display);
      const shape = currentPetCollisionShape();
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
    for (const remote of remotePets.values()) {
      const smoothing = Math.min(1, dt * 13);
      remote.x += (remote.targetX - remote.x) * smoothing;
      remote.y += (remote.targetY - remote.y) * smoothing;
      remote.hit = Math.max(0, remote.hit - dt * 4.5);
    }

    for (let index = interactionParticles.length - 1; index >= 0; index -= 1) {
      const particle = interactionParticles[index];
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 18 * dt;
      if (particle.age >= particle.life) interactionParticles.splice(index, 1);
    }

    const walkingBeforeUpdate = fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT;
    const walkingDirection = pet.direction;
    fsm.tick(dt);
    pet.squish = Math.max(0, pet.squish - dt * 4.7);
    if (fsm.state === State.HEART) {
      if (pet.reactionAirborne) updateAirborne(dt);
      else if (fsm.age > 1.15) fsm.transition(State.IDLE, 'heart-complete');
    } else if (airborneStates.has(fsm.state)) updateAirborne(dt);
    else if (!aimingStates.has(fsm.state) && !draggingStates.has(fsm.state) &&
      fsm.state !== State.SLING_READY && fsm.state !== State.SLING_MOVING) {
      updateGrounded(dt);
    }

    const contacts = petCollisionEngine.resolve(
      pet,
      remotePets,
      walkingBeforeUpdate ? { vx: walkingDirection * 36, vy: 0 } : null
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
    collideDesktop();
  }

  function defaultDesktopPublicPose() {
    return {
      scenePose: gameRuntime.active?.gameId === 'slingshot'
        ? fsm.state
        : desktopPoseForState(fsm.state),
      basePose: basePoseForState(fsm.state),
      transform: {
        x: pet.x,
        y: pet.y,
        vx: pet.vx,
        vy: pet.vy,
        rotation: poseForState(performance.now()).rotation,
        direction: pet.direction,
        opacity: 1
      }
    };
  }

  function drawDefaultDesktop() {
    const now = performance.now();
    drawRemotePets(now);
    drawPet(now);
    drawInteractionParticles();
  }

  function drawSlingshotScene() {
    const now = performance.now();
    positionHintAboveLaunchPoint();
    drawAimGuide();
    drawLaunchStates();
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
      state === State.SLING_MOVING ||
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

  function drawLaunchStates() {
    for (const remote of remotePets.values()) {
      const remoteSlingshotState = remote.sceneId === 'slingshot'
        ? remote.scenePose
        : null;
      if (isLaunchState(remoteSlingshotState)) {
        drawStateSlingshot(remote, remote, remoteSlingshotState, 0.62);
      }
    }
    if (isLaunchState(fsm.state)) {
      drawStateSlingshot(launchAnchorPoint, pet, fsm.state, 0.88);
    }
  }

  function drawAimGuide() {
    if (pointerMode !== 'aim') return;
    const anchor = launchAnchor();
    const vx = (anchor.x - pet.x) * 7.2;
    const vy = (anchor.y - pet.y) * 7.2;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 245, 205, 0.72)';
    for (let i = 1; i <= 9; i += 1) {
      const t = i * 0.105;
      ctx.globalAlpha = 1 - i / 11;
      ctx.beginPath();
      ctx.arc(
        anchor.x + vx * t,
        anchor.y + vy * t + 0.5 * GRAVITY * t * t,
        Math.max(2, 5 - i * 0.3),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.restore();
  }

  function poseForState(now) {
    const t = now / 1000;
    const pose = { rotation: pet.rotation, sx: 1, sy: 1, bob: 0, flip: false };
    if (fsm.state === State.SLING_READY) {
      pose.bob = Math.sin(t * 3.2) * 2;
      pose.sy = 1 + Math.sin(t * 3.2) * 0.018;
    } else if (fsm.state === State.SLING_MOVING) {
      pose.rotation = Math.sin(t * 12) * 0.08;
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
      pose.sx = 1.15;
      pose.sy = 0.83;
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      const side = fsm.state === State.PUNCHED_LEFT ? -1 : 1;
      pose.rotation = side * (0.28 + Math.sin(t * 36) * 0.09);
      pose.sx = 1.18;
      pose.sy = 0.8;
    } else if (fsm.state === State.HEART) {
      pose.rotation = Math.sin(t * 8) * 0.045;
      pose.sx = 1.04 + Math.sin(t * 11) * 0.035;
      pose.sy = 1.04 + Math.sin(t * 11) * 0.035;
      pose.bob = -5 - Math.abs(Math.sin(t * 5)) * 3;
    } else if (fsm.state === State.DIZZY) {
      pose.rotation = Math.sin(t * 16) * 0.12;
      pose.bob = Math.sin(t * 8) * 2;
    } else if (fsm.state === State.SLEEP) {
      pose.rotation = -0.08;
      pose.sy = 0.96 + Math.sin(t * 1.6) * 0.015;
    } else if (fsm.state === State.LANDING) {
      const settle = Math.exp(-fsm.age * 7);
      pose.sx = 1 + settle * 0.16;
      pose.sy = 1 - settle * 0.18;
      pose.bob = -Math.sin(fsm.age * 18) * settle * 4;
    } else if (fsm.state === State.IDLE) {
      pose.sy = 1 + Math.sin(t * 2.3) * 0.02;
      pose.bob = Math.sin(t * 2.3) * 1.2;
    } else if (fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT) {
      pose.rotation = Math.sin(t * 10) * 0.06 * pet.direction;
      pose.bob = -Math.abs(Math.sin(t * 10)) * 3;
      pose.sx = 1.03;
      pose.sy = 0.97;
    } else if (wallClingStates.has(fsm.state)) {
      pose.rotation = (fsm.state === State.WALL_CLING_LEFT ? -1 : 1) * 0.035;
      pose.bob = Math.sin(t * 3.6) * 1.2;
    }

    if (pet.squish > 0) {
      pose.sx *= 1 + pet.squish * 0.12;
      pose.sy *= 1 - pet.squish * 0.14;
    }
    return pose;
  }

  function basePoseForState(state) {
    if (state === State.WALK_LEFT || state === State.DRAG_LEFT || state === State.AIM_LEFT) {
      return 'move-left';
    }
    if (state === State.WALK_RIGHT || state === State.DRAG_RIGHT || state === State.AIM_RIGHT) {
      return 'move-right';
    }
    if (state === State.FLY_RISE_LEFT || state === State.FLY_RISE_RIGHT ||
        state === State.FLY_FALL_LEFT || state === State.FLY_FALL_RIGHT) return 'move-up';
    if (state === State.DRAG_DOWN) return 'move-down';
    if (state === State.DRAG_UP || state === State.AIM_UP) return 'idle';
    if (state === State.IMPACT ||
        state === State.PUNCHED_LEFT || state === State.PUNCHED_RIGHT) return 'hit';
    if (state === State.HEART) return 'interact';
    if (state === State.DIZZY) return 'dizzy';
    if (state === State.SLEEP) return 'sleep';
    if (state === State.LANDING) return pet.direction < 0 ? 'move-left' : 'move-right';
    return 'idle';
  }

  function desktopPoseForState(state) {
    return basePoseForState(state);
  }

  function drawPet(now) {
    const image = resolveLocalPose(
      desktopPoseForState(fsm.state),
      basePoseForState(fsm.state),
      fsm.age
    );
    if (!(image?.naturalWidth || image?.width)) return;
    const pose = poseForState(now);
    ctx.save();
    ctx.translate(pet.x, pet.y + pose.bob);
    ctx.rotate(pose.rotation);
    ctx.scale(pose.flip ? -pose.sx : pose.sx, pose.sy);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 5;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, -PET_SIZE / 2, -PET_SIZE / 2, PET_SIZE, PET_SIZE);
    ctx.restore();
  }

  function drawRemotePets(now) {
    const t = now / 1000;
    for (const remote of remotePets.values()) {
      const animationName = remote.basePose || basePoseForState(remote.state);
      const animationElapsed = remote.animationElapsedOffset +
        (performance.now() - remote.animationStartedAt) / 1000;
      const image = frameFromAnimation(
        remote.animations,
        animationName,
        animationElapsed,
        remote.direction
      );
      if (!(image?.naturalWidth || image?.width)) continue;
      const walking = remote.state === State.WALK_LEFT || remote.state === State.WALK_RIGHT;
      const airborne = airborneStates.has(remote.state);
      const punched = remote.state === State.PUNCHED_LEFT || remote.state === State.PUNCHED_RIGHT;
      const loved = remote.state === State.HEART;
      const stateHit = punched ? 0.9 : 0;
      const hitScale = Math.max(stateHit, remote.hit > 0 ? Math.sin(remote.hit * Math.PI) : 0);
      const bob = loved
        ? -5 - Math.abs(Math.sin(t * 5)) * 3
        : walking ? -Math.abs(Math.sin(t * 10)) * 3 : Math.sin(t * 2.3) * 1.2;
      const rotation = punched
        ? (remote.state === State.PUNCHED_LEFT ? -1 : 1) * (0.28 + Math.sin(t * 36) * 0.09)
        : airborne
        ? Math.atan2(remote.vy, Math.abs(remote.vx || 1)) * 0.25 * remote.direction
        : walking ? Math.sin(t * 10) * 0.06 * remote.direction : 0;
      const renderedRotation = remote.publicRotation === null
        ? rotation
        : remote.publicRotation;

      ctx.save();
      ctx.translate(remote.x, remote.y + bob);
      ctx.rotate(renderedRotation + hitScale * 0.12);
      ctx.scale(
        1 + hitScale * 0.14,
        1 - hitScale * 0.16
      );
      ctx.globalAlpha = 0.9 * remote.opacity;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 5;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, -PET_SIZE / 2, -PET_SIZE / 2, PET_SIZE, PET_SIZE);
      ctx.restore();

      if (loved && Math.floor(t * 4) % 2 === 0) {
        ctx.save();
        ctx.globalAlpha = 0.82;
        ctx.fillStyle = '#ff4f86';
        ctx.font = 'bold 20px "Segoe UI Symbol", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('♥', remote.x - 28, remote.y - 52);
        ctx.fillText('♥', remote.x + 30, remote.y - 62);
        ctx.restore();
      }
      if (remote.state === State.PLAYING &&
          !window.PetGameRuntime.isSameSceneSession(gameRuntime.active, remote)) {
        ctx.save();
        ctx.font = '600 12px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = stateLabels[State.PLAYING];
        const width = Math.ceil(ctx.measureText(label).width) + 16;
        const x = remote.x - width / 2;
        const y = remote.y - PET_SIZE / 2 - 26;
        ctx.fillStyle = 'rgba(25, 35, 54, 0.82)';
        ctx.beginPath();
        ctx.roundRect(x, y, width, 22, 11);
        ctx.fill();
        ctx.fillStyle = '#f4f8ff';
        ctx.fillText(label, remote.x, y + 11);
        ctx.restore();
      }
    }
  }

  function drawInteractionParticles() {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const particle of interactionParticles) {
      const remaining = Math.max(0, 1 - particle.age / particle.life);
      ctx.globalAlpha = remaining;
      ctx.fillStyle = '#ff4f86';
      ctx.font = `bold ${particle.size}px "Segoe UI Symbol", sans-serif`;
      ctx.fillText('♥', particle.x, particle.y);
    }
    ctx.restore();
  }

  function frame(now) {
    const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    gameRuntime.update(dt);
    if (gameRuntime.active?.gameId === 'slingshot' && fsm.state === State.SLING_READY) {
      const anchor = launchAnchor();
      pet.x = anchor.x;
      pet.y = anchor.y;
    }
    ctx.clearRect(0, 0, desktop.width, desktop.height);
    gameRuntime.draw(ctx);
    if (gameRuntime.active?.gameId !== 'default') {
      drawRemotePets(now);
      publishGamePose(now);
    } else {
      publishNetworkSnapshot(now);
    }

    window.__petDebug.frames += 1;
    window.__petDebug.spriteLoaded = sprite.complete && sprite.naturalWidth > 0;
    window.__petDebug.state = fsm.state;
    window.__petDebug.sceneId = gameRuntime.active?.gameId || null;
    window.__petDebug.transitionCount = fsm.transitionCount;
    window.__petDebug.launchObjectVisible = isLaunchState(fsm.state);
    window.__petDebug.launchPoint = { x: launchAnchorPoint.x, y: launchAnchorPoint.y };
    window.__petDebug.pet = { x: pet.x, y: pet.y };
    window.__petDebug.remotePetCount = remotePets.size;
    window.__petDebug.petCollisionEngine = true;
    window.__petDebug.collisionEngineSelfTestPassed = collisionEngineSelfTestPassed;
    window.__petDebug.petCollisionCount = petCollisionEngine.collisionCount;
    requestAnimationFrame(frame);
  }

  window.desktopPet.onDesktopBounds((value) => {
    const wasMounted = gameRuntime.active?.gameId === 'slingshot' &&
      (fsm.state === State.SLING_READY || fsm.state === State.SLING_MOVING);
    const hadDesktopBounds = receivedDesktopBounds;
    const previousDisplay = hadDesktopBounds ? selectedDisplay() : null;
    const petRelativePosition = previousDisplay
      ? relativePositionInDisplay(pet, previousDisplay)
      : null;
    desktop = value;
    receivedDesktopBounds = true;
    resize();
    if (hadDesktopBounds) {
      const nextDisplay = selectedDisplay();
      movePointToDisplay(pet, petRelativePosition, nextDisplay);
      pet.prevX = pet.x;
      pet.prevY = pet.y;
    }
    clampPetToSelectedDisplay();
    if (wasMounted) enterSlingshotScene();
    for (const remote of remotePets.values()) {
      if (!remote.space) continue;
      const target = targetForRemote(remote);
      remote.x = target.x;
      remote.y = target.y;
      remote.targetX = target.x;
      remote.targetY = target.y;
    }
  });

  window.desktopPet.onPetProfile(applyPetProfile);
  window.desktopPet.onCommand((command) => {
    if (command === 'scene:slingshot:start') {
      startGameMode('slingshot');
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
  window.desktopPet.onRemotePetRemoved((petId) => {
    remotePets.delete(petId);
    remoteScenePoses.remove(petId);
    remoteDesktopSnapshots.delete(petId);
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
      }
      return;
    }
    if (event.kind === 'state' &&
        event.payload?.scope === 'scene' &&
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
    if (event.kind === 'session.end' &&
        NETWORK_SYNCED_GAME_IDS.has(event.gameId)) {
      const advertised = advertisedGameSessions.get(event.gameId);
      if (advertised?.sessionId === event.sessionId) {
        advertisedGameSessions.delete(event.gameId);
      }
      if (advertisedSceneStates.get(event.gameId)?.sessionId === event.sessionId) {
        advertisedSceneStates.delete(event.gameId);
      }
      remoteScenePoses.clearSession(event.gameId, event.sessionId);
      syncRemoteScenePresentations();
    }
    gameRuntime.receive(event);
    if (!gameRuntime.active) {
      fsm.transition(State.IDLE, 'remote-game-exit');
      gameRuntime.start('default', { announce: false, sessionId: 'desktop-default' });
      syncRemoteScenePresentations();
    }
  });
  window.desktopPet.onRemoteInteractionCommand(({ targetPetId, action }) => {
    window.desktopPet.sendInteraction(targetPetId, action);
  });

  window.addEventListener('resize', resize);
  resize();
  clampPetToSelectedDisplay();
  pet.prevX = pet.x;
  pet.prevY = pet.y;
  requestAnimationFrame(frame);
})();
