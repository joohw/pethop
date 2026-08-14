(function exposeSkiAdventure(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSkiAdventure = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const GameState = Object.freeze({
    READY: 'ready',
    PLAYING: 'playing',
    GAME_OVER: 'game-over'
  });

  const PlayerState = Object.freeze({
    SKI: 'ski-glide',
    JUMP_RISE: 'ski-jump-rise',
    JUMP_FALL: 'ski-jump-fall',
    LAND: 'ski-land',
    TUMBLE: 'ski-tumble',
    HIT: 'ski-hit',
    RESPAWN_FALL: 'ski-respawn-fall'
  });
  const DOWNHILL_GRADE = 0.46;
  const SKI_SPEED = 520;
  const MIN_SKI_SPEED = 390;
  const MAX_SKI_SPEED = 710;
  const MAX_BOOSTED_SKI_SPEED = 890;
  const TERRAIN_BASE_RATIO = 0.25;
  const LANDING_TOLERANCE = 1.08;
  const PERFECT_LANDING_TOLERANCE = 0.38;
  const BACKFLIP_HOLD_DELAY = 0.24;
  const BACKFLIP_RAMP_SECONDS = 0.28;
  const BACKFLIP_ROTATION_SPEED = -9.1;
  const SHORT_HOP_RELEASE_SECONDS = 0.18;
  const SHORT_HOP_VELOCITY_SCALE = 0.52;
  const SHORT_HOP_MAX_UPWARD_SPEED = 310;
  const COYOTE_TIME = 0.1;
  const JUMP_BUFFER_TIME = 0.12;
  const SKI_APEX_GRAVITY = 1260;
  const SKI_RISE_GRAVITY = 1540;
  const SKI_FALL_GRAVITY = 1800;
  const SKI_JUMP_SPEED = 640;
  const SLOPE_JUMP_BOOST = 110;
  const LANDING_COMPRESSION_SECONDS = 0.16;
  const CRASH_RECOVERY_SECONDS = 1.65;
  const POST_CRASH_GRACE_SECONDS = 0.72;
  const PERFECT_BOOST_SECONDS = 1.55;
  const PERFECT_SHIELD_SECONDS = 1.55;
  const PERFECT_BOOST_SPEED = 165;
  const MOUNT_POP_GRACE_SECONDS = 0.22;
  const JUMP_FEATURE_SPACING = 1850;
  const SCENE_FEATURE_SPACING = 2600;
  const SCENE_FEATURE_LENGTH = 690;
  const HAZARD_KINDS = Object.freeze(['rock', 'snowbank', 'crevasse']);
  const RIDE_KINDS = Object.freeze(['penguin', 'yeti', 'sled']);
  const SCENERY_KINDS = Object.freeze(['tree']);

  function loadGamePhysics() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGamePhysics) {
      return globalThis.PetGamePhysics;
    }
    if (typeof require === 'function') return require('../engine/game/physics');
    throw new Error('Game physics runtime is unavailable');
  }

  function loadGameRuntime() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGameRuntime) {
      return globalThis.PetGameRuntime;
    }
    if (typeof require === 'function') return require('../engine/game/runtime');
    throw new Error('Game mode runtime is unavailable');
  }

  function loadScenePresentation() {
    if (typeof globalThis !== 'undefined' && globalThis.PetScenePresentation) {
      return globalThis.PetScenePresentation;
    }
    if (typeof require === 'function') return require('../engine/player/presentation');
    throw new Error('Scene presentation runtime is unavailable');
  }

  function loadGameRender() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGameRender) {
      return globalThis.PetGameRender;
    }
    if (typeof require === 'function') return require('../engine/scene/game-render');
    throw new Error('Game render runtime is unavailable');
  }

  function seededRandom(seed) {
    let value = seed >>> 0;
    const random = () => {
      value += 0x6D2B79F5;
      let result = value;
      result = Math.imul(result ^ result >>> 15, result | 1);
      result ^= result + Math.imul(result ^ result >>> 7, result | 61);
      return ((result ^ result >>> 14) >>> 0) / 4294967296;
    };
    random.getState = () => value >>> 0;
    random.setState = (next) => {
      value = Number(next) >>> 0;
    };
    return random;
  }

  function terrainNoise(seed, worldX) {
    const phase = (seed % 997) / 997 * Math.PI * 2;
    return Math.sin(worldX / 260 + phase) * 55 +
      Math.sin(worldX / 520 + phase * 1.7) * 65 +
      Math.sin(worldX / 940 + phase * 0.4) * 45 +
      Math.sin(worldX / 1550 + phase * 2.3) * 78;
  }

  function smoothstep(edge0, edge1, value) {
    const x = clamp((value - edge0) / Math.max(1, edge1 - edge0), 0, 1);
    return x * x * (3 - 2 * x);
  }

  function terrainFeatureOffset(seed, worldX) {
    const phase = 520 + (seed % 431);
    const local = ((worldX + phase) % JUMP_FEATURE_SPACING + JUMP_FEATURE_SPACING) %
      JUMP_FEATURE_SPACING;
    const drop = 78 + (seed % 5) * 6;
    if (local < 240) return smoothstep(0, 240, local) * drop;
    if (local < 780) return drop - smoothstep(240, 780, local) * 22;
    if (local < 1460) return drop - 22 - smoothstep(780, 1460, local) * 34;
    return drop - 56 - smoothstep(1460, JUMP_FEATURE_SPACING, local) * (drop - 56);
  }

  function sceneFeatureForIndex(seed, index) {
    return ['cave', 'bridge', 'roof'][(seed + index * 7) % 3];
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function angleDifference(a, b) {
    let value = a - b;
    while (value > Math.PI) value -= Math.PI * 2;
    while (value < -Math.PI) value += Math.PI * 2;
    return value;
  }

  function isHazardKind(kind) {
    return HAZARD_KINDS.includes(kind);
  }

  function isRideKind(kind) {
    return RIDE_KINDS.includes(kind);
  }

  function isSceneryKind(kind) {
    return SCENERY_KINDS.includes(kind);
  }

  function isSceneEntityKind(kind) {
    return isHazardKind(kind) || isRideKind(kind) || isSceneryKind(kind);
  }

  function cloneMount(mount) {
    if (!mount) return null;
    return {
      ...mount,
      passengers: Array.isArray(mount.passengers) ? [...mount.passengers] : undefined
    };
  }

  function mountDisplayName(type) {
    const names = {
      penguin: '企鹅',
      yeti: '雪怪',
      sled: '雪橇'
    };
    return names[type] || '搭载物';
  }

  function basePoseForPlayerState(state) {
    const poses = {
      [PlayerState.SKI]: 'run',
      [PlayerState.JUMP_RISE]: 'jump',
      [PlayerState.JUMP_FALL]: 'jump',
      [PlayerState.LAND]: 'run',
      [PlayerState.TUMBLE]: 'dizzy',
      [PlayerState.HIT]: 'hit',
      [PlayerState.RESPAWN_FALL]: 'jump'
    };
    return poses[state] || 'idle';
  }

  function drawSkiBoard(ctx, { playerWidth = 66, playerHeight = 68 } = {}) {
    const scale = Math.min(
      Math.max(1, Number(playerWidth) || 66) / 66,
      Math.max(1, Number(playerHeight) || 68) / 68
    );
    ctx.save();
    ctx.translate(scale, playerHeight * 32 / 68);
    ctx.rotate(0.06);
    const width = 72 * scale;
    const height = 8 * scale;
    const x = -width / 2;
    const y = -height / 2;
    const radius = height / 2;
    ctx.fillStyle = '#d94a35';
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 210, 170, 0.82)';
    ctx.beginPath();
    ctx.roundRect(x + 8 * scale, y + scale, width - 18 * scale, 2 * scale, scale);
    ctx.fill();
    ctx.fillStyle = 'rgba(91, 31, 24, 0.28)';
    ctx.beginPath();
    ctx.roundRect(
      x + 6 * scale,
      y + height - 2 * scale,
      width - 12 * scale,
      2 * scale,
      scale
    );
    ctx.fill();
    ctx.restore();
  }

  function mountPassengerKind(kind) {
    return kind === 'penguin' || kind === 'yeti' ? kind : null;
  }

  function sledPassengerSlotLayout(passengers = [], index = 0, type = 'penguin') {
    const normalizedPassengers = (Array.isArray(passengers) ? passengers : [])
      .map(mountPassengerKind)
      .filter(Boolean);
    const passengerCount = Math.max(1, normalizedPassengers.length);
    const passengerKind = mountPassengerKind(type) || 'penguin';
    const single = passengerCount === 1;
    const side = single ? -1 : index === 0 ? -1 : 1;
    const scale = passengerKind === 'yeti'
      ? single ? 0.26 : 0.28
      : single ? 0.3 : 0.32;
    return {
      x: side * (single ? 72 : 66),
      y: passengerKind === 'yeti' ? single ? 5 : 2 : single ? 4 : 1,
      scale,
      depth: 'rear',
      kind: passengerKind,
      pose: 'passenger',
      form: passengerKind === 'yeti' ? 'seated' : undefined
    };
  }

  function skiMountLayout(mount, options = {}) {
    const layout = {
      group: { x: 0, y: 0, rotation: 0 },
      root: null,
      passengers: [],
      player: { x: 0, y: 0 }
    };
    if (!mount || typeof mount.type !== 'string') return layout;

    const phase = Number(options.phase) || 0;
    const elapsed = Number(options.elapsed) || 0;
    const speedRatio = clamp(Number(options.speedRatio) || 0, 0, 1);
    const grounded = options.grounded !== false;
    layout.phase = phase;
    layout.speedRatio = speedRatio;
    layout.grounded = grounded;
    const stride = grounded ? Math.sin(phase) : 0;
    const bounce = grounded ? stride * 1.2 : Math.sin(elapsed * 4.2) * 0.55;
    const popTimer = Math.max(0, Number(options.popTimer) || 0);
    const pop = popTimer > 0 ? Math.sin(popTimer * 38) * popTimer * 0.05 : 0;
    const vy = Number(options.vy) || 0;
    const airLean = grounded ? 0 : clamp(vy / 1500, -0.06, 0.08);
    const gaitLean = grounded ? Math.cos(phase) * 0.01 : 0;

    let baseY = 44;
    if (mount.type === 'sled') {
      baseY = 46;
      layout.player.y = -19;
      layout.root = {
        kind: 'sled',
        x: 0,
        y: 8,
        scale: 1,
        options: { loaded: true }
      };
      const passengers = (Array.isArray(mount.passengers) ? mount.passengers : [])
        .map(mountPassengerKind)
        .filter(Boolean)
        .slice(0, 2);
      layout.passengers = passengers.map((kind, index) => ({
        ...sledPassengerSlotLayout(passengers, index, kind),
        phaseOffset: index * 1.1
      }));
    } else if (mount.type === 'penguin') {
      baseY = 48;
      layout.player.y = -18;
      layout.root = {
        kind: 'penguin',
        x: -8,
        y: 2,
        scale: 0.82,
        pose: 'mount'
      };
    } else if (mount.type === 'yeti') {
      if (mount.form === 'standing') {
        baseY = 44;
        layout.player.y = -24;
        layout.root = {
          kind: 'yeti',
          form: 'standing',
          x: -28,
          y: 3,
          scale: 0.55,
          options: { mounted: true }
        };
      } else {
        baseY = 46;
        layout.player.y = -20;
        layout.root = {
          kind: 'yeti',
          form: 'sliding',
          x: -4,
          y: 2,
          scale: 0.66,
          options: { mounted: true }
        };
        if (mount.passenger === 'penguin') {
          layout.passengers.push({
            kind: 'penguin',
            x: 64,
            y: 4,
            scale: 0.32,
            depth: 'rear',
            pose: 'passenger',
            phaseOffset: 1.4
          });
        }
      }
    }

    if (!layout.root) return {
      group: { x: 0, y: 0, rotation: 0 },
      root: null,
      passengers: [],
      player: { x: 0, y: 0 }
    };
    layout.group.y = baseY + bounce;
    layout.group.rotation = pop + airLean + gaitLean;
    return layout;
  }

  class SkiAdventureGame {
    constructor({
      seed,
      sessionId,
      viewport,
      sprite,
      resolvePose = () => sprite,
      onPlayerDeath = () => {}
    }) {
      this.seed = seed >>> 0;
      this.sessionId = sessionId;
      this.viewport = viewport;
      this.sprite = sprite;
      this.resolvePose = resolvePose;
      this.onPlayerDeath = onPlayerDeath;
      this.random = seededRandom(this.seed);
      this.fixedStep = 1 / 120;
      this.accumulator = 0;
      this.sceneTick = 0;
      this.state = GameState.READY;
      this.playerState = PlayerState.SKI;
      this.elapsed = 0;
      this.distance = 0;
      this.score = 0;
      this.speed = SKI_SPEED;
      this.nextObstacleX = 720;
      this.obstacleSerial = 0;
      this.obstacles = [];
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.flipDirection = 0;
      this.trickInputUsed = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.deathTimer = 0;
      this.tumbleTimer = 0;
      this.invincibleTimer = 0;
      this.boostTimer = 0;
      this.stuntShieldTimer = 0;
      this.stuntBreaks = 0;
      this.mountPopGraceTimer = 0;
      this.deathCount = 0;
      this.trickRotation = 0;
      this.lastAirRotation = 0;
      this.completedFlips = 0;
      this.combo = 0;
      this.trickScore = 0;
      this.lastLanding = null;
      this.landingMessageTimer = 0;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.feedbackParticles = [];
      this.floatingTexts = [];
      this.clearedObstacles = new Map();
      this.mount = null;
      this.mountMessageTimer = 0;
      this.mountPopTimer = 0;
      this.screenShake = 0;
      this.speedPulse = 0;
      this.cameraZoom = 1;
      this.cameraOffsetY = 0;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.obstacleCollisionsEnabled = true;
      this.player = {
        x: 175,
        y: 0,
        vy: 0,
        width: 66,
        height: 68,
        grounded: true,
        rotation: 0
      };
      this.physics = new (loadGamePhysics().ArcadeBody)({
        gravity: 1500,
        x: this.player.x,
        y: this.player.y,
        width: this.player.width,
        height: this.player.height
      });
      const {
        SceneAvatarBinding,
        SceneCoordinateSystem,
        blinkOpacity
      } = loadGameRuntime();
      this.coordinates = new SceneCoordinateSystem();
      const sceneAvatar = new SceneAvatarBinding({
        entity: this.player,
        scenePose: () => this.playerState,
        basePose: (state) => basePoseForPlayerState(state),
        velocity: (player) => ({ vx: this.speed, vy: player.vy }),
        rotation: (player) => this.playerState === PlayerState.HIT
          ? player.rotation + 0.8
          : player.rotation,
        opacity: () => blinkOpacity(this.invincibleTimer),
        collider: (player) => ({
          radiusX: (player.width - 18) / 2,
          radiusY: (player.height - 12) / 2,
          offsetX: 0,
          offsetY: 2
        })
      });
      const readSceneAvatar = sceneAvatar.snapshot.bind(sceneAvatar);
      sceneAvatar.snapshot = () => {
        const pose = readSceneAvatar();
        return pose ? { ...pose, gameplay: this.gameplaySummary() } : pose;
      };
      this.sceneAvatar = sceneAvatar;
      this.presentation = new (loadScenePresentation().SceneActorPresentation)({
        entity: () => this.player,
        state: () => ({
          player: this.player,
          playerState: this.playerState,
          deathTimer: this.deathTimer,
          invincibleTimer: this.invincibleTimer,
          landingCompressionTimer: this.landingCompressionTimer,
          landingCompression: this.landingCompression
        })
      });
    }

    rules() {
      return {
        version: 9,
        fixedHz: 120,
        gravity: 1500,
        jumpSpeed: SKI_JUMP_SPEED,
        gravityProfile: {
          rise: SKI_RISE_GRAVITY,
          apex: SKI_APEX_GRAVITY,
          fall: SKI_FALL_GRAVITY
        },
        slopeJumpBoost: SLOPE_JUMP_BOOST,
        terrainVersion: 4,
        speedRange: [MIN_SKI_SPEED, MAX_SKI_SPEED],
        boostedSpeedRange: [MIN_SKI_SPEED, MAX_BOOSTED_SKI_SPEED],
        controls: ['jump'],
        obstacles: [...HAZARD_KINDS],
        rideables: [...RIDE_KINDS],
        scenery: [...SCENERY_KINDS],
        features: [
          'jump-drop',
          'cave',
          'bridge',
          'roof',
          'perfect-flip-boost',
          'single-hit-shield',
          'mount-lives',
          'offscreen-racer-summary'
        ]
      };
    }

    start() {
      this.state = GameState.PLAYING;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.resetPlayer();
    }

    stop() {}

    playerAnchorX() {
      const area = this.viewport();
      return Math.min(175, area.width * 0.2);
    }

    playerAnchorY() {
      return this.viewport().height * 0.55;
    }

    terrainY(worldX) {
      const area = this.viewport();
      return area.height * TERRAIN_BASE_RATIO + worldX * DOWNHILL_GRADE +
        terrainNoise(this.seed, worldX) +
        terrainFeatureOffset(this.seed, worldX);
    }

    terrainSlope(worldX) {
      return Math.atan2(
        this.terrainY(worldX + 3) - this.terrainY(worldX - 3),
        6
      );
    }

    publicCamera() {
      const player = this.presentation.view().entity;
      const slope = this.terrainSlope(player.x);
      const zoom = clamp(this.cameraZoom, 0.82, 1);
      return {
        x: player.x - this.playerAnchorX() / zoom,
        y: this.terrainY(player.x) - this.playerAnchorY() / zoom -
          this.cameraOffsetY / zoom,
        vx: this.speed,
        vy: Math.tan(slope) * this.speed,
        zoom
      };
    }

    viewBounds() {
      const area = this.viewport();
      const camera = this.publicCamera();
      const zoom = Math.max(0.01, Number(camera.zoom) || 1);
      return {
        x: camera.x,
        y: camera.y,
        width: area.width / zoom,
        height: area.height / zoom
      };
    }

    resetPlayer() {
      this.player.x = this.distance + this.playerAnchorX();
      this.player.y = this.terrainY(this.player.x) - this.player.height;
      this.player.vy = 0;
      this.player.grounded = true;
      this.player.rotation = 0;
      this.playerState = PlayerState.SKI;
      this.trickRotation = 0;
      this.lastAirRotation = 0;
      this.completedFlips = 0;
      this.coyoteTimer = COYOTE_TIME;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.flipDirection = 0;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.syncPhysicsFromPlayer();
    }

    handleInput(input, context) {
      if (context.source === 'remote') return false;
      const grabAccepted = this.handleSceneGrabInput(input);
      if (grabAccepted !== null) return grabAccepted;
      if (input.control === 'rotate-backward' || input.control === 'rotate-forward') {
        return false;
      }
      if (input.control !== 'jump') return false;
      if (input.phase === 'stop') {
        if (this.jumpHeld &&
            !this.player.grounded &&
            this.player.vy < -SHORT_HOP_MAX_UPWARD_SPEED &&
            this.jumpHoldTime <= SHORT_HOP_RELEASE_SECONDS) {
          this.player.vy = Math.max(
            this.player.vy * SHORT_HOP_VELOCITY_SCALE,
            -SHORT_HOP_MAX_UPWARD_SPEED
          );
          this.syncPhysicsFromPlayer();
        }
        this.jumpHeld = false;
        this.jumpBufferHeld = false;
        this.backflipHeld = false;
        return true;
      }
      if (input.phase !== 'trigger' && input.phase !== 'start') return false;
      if (this.deathTimer > 0) return false;
      if (this.state === GameState.GAME_OVER) this.restart();
      if (!this.player.grounded && this.coyoteTimer <= 0) {
        this.jumpBufferTimer = JUMP_BUFFER_TIME;
        this.jumpBufferHeld = input.phase === 'start';
        return true;
      }
      this.beginJump(input.phase === 'start');
      return true;
    }

    handleSceneGrabInput(input) {
      if (input.control !== 'pet-grab') return null;
      const grabId = input.data?.grabId;
      if (typeof grabId !== 'string' || !grabId || grabId.length > 100) return false;
      const x = Number(input.data?.x);
      const y = Number(input.data?.y);
      const anchorU = Number(input.data?.anchorU);
      const anchorV = Number(input.data?.anchorV);
      if (!Number.isFinite(x) || !Number.isFinite(y) ||
          Math.abs(x) > 1000000000 || Math.abs(y) > 1000000000 ||
          !Number.isFinite(anchorU) || anchorU < 0 || anchorU > 1 ||
          !Number.isFinite(anchorV) || anchorV < 0 || anchorV > 1) return false;
      if (input.phase === 'stop') {
        if (!this.sceneGrab || this.sceneGrab.grabId !== grabId) return false;
        this.sceneGrab.x = x;
        this.sceneGrab.y = y;
        this.sceneGrab.anchorU = anchorU;
        this.sceneGrab.anchorV = anchorV;
        this.applySceneGrabPosition();
        this.releasedSceneGrab = { ...this.sceneGrab };
        this.sceneGrab = null;
        this.player.vy = 0;
        this.player.grounded = false;
        this.syncPhysicsFromPlayer();
        return true;
      }
      if (input.phase !== 'start' && input.phase !== 'change') return false;
      if (input.phase === 'change' &&
          (!this.sceneGrab || this.sceneGrab.grabId !== grabId)) return false;
      if (input.phase === 'start' && this.sceneGrab &&
          this.sceneGrab.grabId !== grabId) return false;
      this.releasedSceneGrab = null;
      this.sceneGrab = { grabId, x, y, anchorU, anchorV, elapsed: 0 };
      this.applySceneGrabPosition();
      return true;
    }

    applySceneGrabPosition(grab = this.sceneGrab) {
      if (!grab) return;
      this.player.x = grab.x - grab.anchorU * this.player.width;
      this.player.y = grab.y - grab.anchorV * this.player.height;
      this.player.vy = 0;
      this.player.grounded = false;
      this.deathTimer = 0;
      this.tumbleTimer = 0;
      this.physics.setSize(this.player.width, this.player.height);
      this.syncPhysicsFromPlayer();
    }

    releaseSceneGrabAfterPublish() {
      this.releasedSceneGrab = null;
    }

    queueAuthorityInput(input, targetTick, context = {}) {
      if (!Number.isInteger(targetTick) || targetTick < 0) return false;
      this.scheduledAuthorityInputs.push({ input, targetTick, context });
      this.scheduledAuthorityInputs.sort((a, b) => a.targetTick - b.targetTick);
      return true;
    }

    drainAuthorityInputs() {
      while (this.scheduledAuthorityInputs[0]?.targetTick <= this.sceneTick) {
        const pending = this.scheduledAuthorityInputs.shift();
        this.handleInput(pending.input, {
          ...pending.context,
          source: 'authority'
        });
      }
    }

    beginJump(held = false) {
      const takeoffSlope = this.terrainSlope(this.player.x);
      const slopeBoost = clamp(Math.sin(takeoffSlope), 0, 0.72);
      this.jumpHeld = held;
      this.backflipHeld = held && this.canBackflip();
      this.jumpHoldTime = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.coyoteTimer = 0;
      this.trickInputUsed = false;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.player.grounded = false;
      this.player.rotation = takeoffSlope;
      this.player.vy = -this.jumpSpeedForMount() - slopeBoost * SLOPE_JUMP_BOOST;
      this.physics.setGravity(SKI_RISE_GRAVITY);
      this.syncPhysicsFromPlayer();
      if (slopeBoost > 0.12) {
        this.speedPulse = Math.min(1, this.speedPulse + slopeBoost * 0.24);
      }
      this.trickRotation = 0;
      this.lastAirRotation = this.player.rotation;
      this.completedFlips = 0;
      this.playerState = PlayerState.JUMP_RISE;
      this.emitSnowBurst(this.player.x + this.player.width * 0.45, this.player.y + this.player.height, 8, 1);
      if (held && !this.canBackflip()) {
        this.emitFloatingText('站立雪怪只能跳', this.player.x + this.player.width * 0.5, this.player.y - 18, '#d9fff7');
      }
    }

    receive(event) {
      return event.kind === 'scene.event';
    }

    restart() {
      this.random = seededRandom(this.seed);
      this.state = GameState.PLAYING;
      this.elapsed = 0;
      this.distance = 0;
      this.score = 0;
      this.speed = SKI_SPEED;
      this.nextObstacleX = 720;
      this.obstacleSerial = 0;
      this.obstacles = [];
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.flipDirection = 0;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.deathTimer = 0;
      this.tumbleTimer = 0;
      this.invincibleTimer = 0;
      this.boostTimer = 0;
      this.stuntShieldTimer = 0;
      this.stuntBreaks = 0;
      this.mountPopGraceTimer = 0;
      this.deathCount = 0;
      this.trickRotation = 0;
      this.lastAirRotation = 0;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.completedFlips = 0;
      this.combo = 0;
      this.trickScore = 0;
      this.lastLanding = null;
      this.landingMessageTimer = 0;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.feedbackParticles = [];
      this.floatingTexts = [];
      this.clearedObstacles = new Map();
      this.mount = null;
      this.mountMessageTimer = 0;
      this.mountPopTimer = 0;
      this.screenShake = 0;
      this.speedPulse = 0;
      this.cameraZoom = 1;
      this.cameraOffsetY = 0;
      this.resetPlayer();
    }

    update(dt) {
      this.accumulator = Math.min(0.25, this.accumulator + dt);
      while (this.accumulator >= this.fixedStep) {
        this.step(this.fixedStep);
        this.accumulator -= this.fixedStep;
      }
    }

    step(dt) {
      if (this.state !== GameState.PLAYING) return;
      this.sceneTick += 1;
      this.drainAuthorityInputs();
      if (this.releasedSceneGrab) {
        this.applySceneGrabPosition(this.releasedSceneGrab);
        return;
      }
      if (this.sceneGrab) {
        this.sceneGrab.elapsed += dt;
        if (this.sceneGrab.elapsed >= 2) {
          this.sceneGrab = null;
        } else {
          this.applySceneGrabPosition();
          return;
        }
      }
      const area = this.viewport();
      this.elapsed += dt;
      this.player.x += this.speed * dt;
      this.distance = Math.max(0, this.player.x - this.playerAnchorX());
      this.updateSharedSpeed(dt, area);
      this.score = this.worldScore() + this.trickScore;
      this.updateFeedback(dt);
      if (this.speedPulse > 0) this.speedPulse = Math.max(0, this.speedPulse - dt * 1.7);
      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      }
      if (!this.player.grounded && this.coyoteTimer > 0) {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      }
      if (this.landingMessageTimer > 0) {
        this.landingMessageTimer = Math.max(0, this.landingMessageTimer - dt);
      }
      if (this.invincibleTimer > 0) {
        this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
      }
      if (this.boostTimer > 0) {
        this.boostTimer = Math.max(0, this.boostTimer - dt);
      }
      if (this.stuntShieldTimer > 0) {
        this.stuntShieldTimer = Math.max(0, this.stuntShieldTimer - dt);
        if (this.stuntShieldTimer === 0) this.stuntBreaks = 0;
      }
      if (this.mountPopGraceTimer > 0) {
        this.mountPopGraceTimer = Math.max(0, this.mountPopGraceTimer - dt);
      }
      if (this.mountMessageTimer > 0) {
        this.mountMessageTimer = Math.max(0, this.mountMessageTimer - dt);
      }
      if (this.mountPopTimer > 0) {
        this.mountPopTimer = Math.max(0, this.mountPopTimer - dt);
      }

      if (this.deathTimer > 0) {
        this.deathTimer = Math.max(0, this.deathTimer - dt);
        this.physics.setGravity(1500);
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        this.player.rotation += 5.2 * dt;
        const groundTop = this.terrainY(this.player.x) - this.player.height;
        if (this.player.y >= groundTop) {
          this.player.y = groundTop;
          this.player.vy = 0;
          this.syncPhysicsFromPlayer();
        }
        if (this.deathTimer === 0) this.recoverFromCrash();
      } else if (this.tumbleTimer > 0) {
        this.tumbleTimer = Math.max(0, this.tumbleTimer - dt);
        this.physics.setGravity(1550);
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        this.player.rotation += 4.4 * dt;
        this.playerState = PlayerState.TUMBLE;
        const groundTop = this.terrainY(this.player.x) - this.player.height;
        if (this.player.y >= groundTop) {
          this.player.y = groundTop;
          this.player.vy = 0;
          this.syncPhysicsFromPlayer();
        }
        if (this.tumbleTimer === 0) {
          this.player.grounded = true;
          this.jumpHeld = false;
          this.backflipHeld = false;
          this.jumpHoldTime = 0;
          this.playerState = PlayerState.SKI;
          this.player.rotation = this.terrainSlope(this.player.x);
        }
      } else {
        const groundTop = this.terrainY(this.player.x) - this.player.height;
        if (!this.player.grounded) {
          this.physics.setGravity(this.skiAirGravity());
          this.physics.step(dt);
          this.syncPlayerFromPhysics();
          if (this.jumpHeld) this.jumpHoldTime += dt;
          const backflipRamp = this.backflipHeld && this.canBackflip()
            ? clamp((this.jumpHoldTime - BACKFLIP_HOLD_DELAY) / BACKFLIP_RAMP_SECONDS, 0, 1)
            : 0;
          const activeBackflip = BACKFLIP_ROTATION_SPEED * backflipRamp;
          const naturalForwardTilt = this.player.vy < 0 ? 0.12 : 0.46;
          this.player.rotation += (activeBackflip + naturalForwardTilt) * dt;
          if (backflipRamp > 0) this.trickInputUsed = true;
          this.trackAirTrick();
          this.playerState = this.playerState === PlayerState.RESPAWN_FALL
            ? PlayerState.RESPAWN_FALL
            : this.player.vy < 0
              ? PlayerState.JUMP_RISE
              : PlayerState.JUMP_FALL;
          if (this.player.y >= groundTop - 14 && this.player.vy >= 0) {
            const slope = this.terrainSlope(this.player.x);
            if (!this.trickInputUsed) this.player.rotation = slope;
            const landingError = Math.abs(angleDifference(this.player.rotation, slope));
            const impactSpeed = this.player.vy;
            if (landingError <= LANDING_TOLERANCE) {
              this.player.rotation += angleDifference(slope, this.player.rotation) * 0.72;
            }
            this.player.y = groundTop;
            this.player.vy = 0;
            this.player.grounded = true;
            this.jumpHeld = false;
            this.backflipHeld = false;
            this.jumpHoldTime = 0;
            this.landingCompression = clamp((impactSpeed - 260) / 900, 0.08, 0.24);
            this.landingCompressionTimer = LANDING_COMPRESSION_SECONDS;
            this.syncPhysicsFromPlayer();
            this.resolveLanding(slope);
            this.coyoteTimer = COYOTE_TIME;
            if (this.jumpBufferTimer > 0 &&
                this.deathTimer === 0 &&
                this.tumbleTimer === 0) {
              this.beginJump(this.jumpBufferHeld);
            }
          }
        } else {
          this.player.y = groundTop;
          this.player.vy = 0;
          this.syncPhysicsFromPlayer();
          this.player.rotation = this.terrainSlope(this.player.x);
          this.coyoteTimer = COYOTE_TIME;
          this.playerState = this.playerState === PlayerState.LAND
            ? PlayerState.SKI
            : this.playerState;
        }
      }

      while (this.nextObstacleX < this.distance + area.width + 180) {
        this.spawnObstacle();
      }
      this.pruneClearedObstacles();
      this.obstacles = this.obstacles.filter((obstacle) =>
        obstacle.worldX > this.distance - 100
      );

      const playerBox = this.playerCollisionBox();
      if (!this.obstacleCollisionsEnabled ||
          this.deathTimer > 0 || this.tumbleTimer > 0 ||
          this.mountPopGraceTimer > 0 ||
          (this.invincibleTimer > 0 && !this.hasStuntShield())) return;
      for (const obstacle of this.obstacles) {
        if (this.isObstacleCleared(obstacle)) continue;
        if (!isHazardKind(obstacle.kind) && !isRideKind(obstacle.kind)) continue;
        const x = obstacle.worldX;
        const y = this.terrainY(obstacle.worldX) - obstacle.height;
        if (loadGamePhysics().rectanglesOverlap(
          playerBox,
          { x, y, width: obstacle.width, height: obstacle.height },
          { inset: 0, rotationB: this.terrainSlope(obstacle.worldX) }
        )) {
          this.hitObstacle(obstacle);
          break;
        }
      }
    }

    playerCollisionBox() {
      const mountPadding = this.mount ? 5 : 0;
      return {
        x: this.player.x + 9 - mountPadding,
        y: this.player.y + 8,
        width: this.player.width - 18 + mountPadding * 2,
        height: this.player.height - 12 + (this.mount ? 8 : 0)
      };
    }

    worldScore() {
      return Math.floor(this.distance / 10 + this.elapsed * 3);
    }

    updateSharedSpeed(dt, area) {
      const probeWorldX = this.player.x + area.width * 0.16;
      const slope = this.terrainSlope(probeWorldX);
      const downhill = clamp(Math.sin(slope) / Math.sin(0.7), -1, 1);
      const boostRatio = this.boostTimer > 0
        ? clamp(this.boostTimer / PERFECT_BOOST_SECONDS, 0, 1)
        : 0;
      const mountBonus = this.mountSpeedBonus();
      const boostBonus = this.boostTimer > 0
        ? PERFECT_BOOST_SPEED * (0.62 + boostRatio * 0.38)
        : 0;
      const target = clamp(
        SKI_SPEED + downhill * 125 + mountBonus + boostBonus,
        MIN_SKI_SPEED,
        this.boostTimer > 0 || mountBonus > 0 ? MAX_BOOSTED_SKI_SPEED : MAX_SKI_SPEED
      );
      const response = target > this.speed ? 0.86 : 1.18;
      this.speed += (target - this.speed) * response * dt;
      this.speed = clamp(
        this.speed,
        MIN_SKI_SPEED,
        this.boostTimer > 0 || mountBonus > 0 ? MAX_BOOSTED_SKI_SPEED : MAX_SKI_SPEED
      );
    }

    skiAirGravity() {
      if (this.player.vy > 90) return SKI_FALL_GRAVITY;
      if (Math.abs(this.player.vy) < 150) return SKI_APEX_GRAVITY;
      return SKI_RISE_GRAVITY;
    }

    canBackflip() {
      return !(this.mount?.type === 'yeti' && this.mount.form === 'standing');
    }

    jumpSpeedForMount() {
      if (!this.mount) return SKI_JUMP_SPEED;
      if (this.mount.type === 'penguin') return SKI_JUMP_SPEED + 10;
      if (this.mount.type === 'sled') return SKI_JUMP_SPEED - 42;
      if (this.mount.type === 'yeti' && this.mount.form === 'standing') {
        return SKI_JUMP_SPEED - 72;
      }
      if (this.mount.type === 'yeti') return SKI_JUMP_SPEED - 18;
      return SKI_JUMP_SPEED;
    }

    mountSpeedBonus() {
      if (!this.mount) return 0;
      if (this.mount.type === 'penguin') return 34;
      if (this.mount.type === 'sled') {
        return 88 + Math.min(2, this.mount.passengers?.length || 0) * 14;
      }
      if (this.mount.type === 'yeti') {
        return this.mount.form === 'standing' ? 18 : 62;
      }
      return 0;
    }

    mountLifeCount() {
      if (!this.mount) return 0;
      if (this.mount.type === 'penguin') return 1;
      if (this.mount.type === 'sled') return 1 + (this.mount.passengers?.length || 0);
      if (this.mount.type === 'yeti') {
        return (this.mount.form === 'standing' ? 2 : 1) +
          (this.mount.passenger === 'penguin' ? 1 : 0);
      }
      return 0;
    }

    canAddSledPassenger(type) {
      if (!this.mount || this.mount.type !== 'sled') return false;
      const passengers = this.mount.passengers || [];
      if (passengers.length >= 2) return false;
      if (type === 'yeti') return !passengers.includes('yeti');
      if (type === 'penguin') return true;
      return false;
    }

    addMount(kind) {
      if (kind === 'sled') return this.addSled();
      if (kind === 'penguin') return this.addPenguin();
      if (kind === 'yeti') return this.addYeti();
      return false;
    }

    addSled() {
      if (!this.mount) {
        this.mount = { type: 'sled', passengers: [] };
        return true;
      }
      if (this.mount.type === 'sled') return false;
      const passenger = this.mount.type === 'penguin' || this.mount.type === 'yeti'
        ? this.mount.type
        : null;
      this.mount = { type: 'sled', passengers: [] };
      if (passenger && this.canAddSledPassenger(passenger)) {
        this.mount.passengers.push(passenger);
      }
      return true;
    }

    addPenguin() {
      if (!this.mount) {
        this.mount = { type: 'penguin' };
        return true;
      }
      if (this.mount.type === 'sled' && this.canAddSledPassenger('penguin')) {
        this.mount.passengers.push('penguin');
        return true;
      }
      if (this.mount.type === 'yeti' &&
          this.mount.form === 'sliding' &&
          this.mount.passenger !== 'penguin') {
        this.mount.passenger = 'penguin';
        return true;
      }
      return false;
    }

    addYeti() {
      if (!this.mount || this.mount.type === 'penguin') {
        this.mount = { type: 'yeti', form: 'standing', passenger: null };
        return true;
      }
      if (this.mount.type === 'sled' && this.canAddSledPassenger('yeti')) {
        this.mount.passengers.push('yeti');
        return true;
      }
      return false;
    }

    consumeMountLife() {
      if (!this.mount) return null;
      if (this.mount.type === 'sled') {
        const passengers = this.mount.passengers || [];
        if (passengers.length > 0) {
          return { removed: passengers.pop(), remaining: cloneMount(this.mount) };
        }
        const removed = this.mount.type;
        this.mount = null;
        return { removed, remaining: null };
      }
      if (this.mount.type === 'yeti') {
        if (this.mount.form === 'standing') {
          this.mount.form = 'sliding';
          this.mount.passenger = null;
          return { removed: 'yeti-stance', remaining: cloneMount(this.mount) };
        }
        if (this.mount.passenger === 'penguin') {
          this.mount.passenger = null;
          return { removed: 'penguin', remaining: cloneMount(this.mount) };
        }
        const removed = this.mount.type;
        this.mount = null;
        return { removed, remaining: null };
      }
      const removed = this.mount.type;
      this.mount = null;
      return { removed, remaining: null };
    }

    mountSummary() {
      if (!this.mount) return null;
      if (this.mount.type === 'sled') {
        return {
          type: 'sled',
          passengers: [...(this.mount.passengers || [])],
          lives: this.mountLifeCount()
        };
      }
      if (this.mount.type === 'yeti') {
        return {
          type: 'yeti',
          form: this.mount.form,
          passenger: this.mount.passenger || null,
          lives: this.mountLifeCount()
        };
      }
      return { type: this.mount.type, lives: this.mountLifeCount() };
    }

    gameplaySummary() {
      return {
        distance: Math.floor(this.distance),
        speed: Math.round(this.speed),
        score: this.score,
        combo: this.combo,
        boost: this.boostTimer > 0,
        shieldBreaks: this.stuntBreaks,
        mount: this.mountSummary()
      };
    }

    mountHudLabel() {
      if (!this.mount) return '无搭载';
      if (this.mount.type === 'sled') {
        const passengers = this.mount.passengers || [];
        const passengerLabel = passengers.length
          ? passengers.map(mountDisplayName).join('+')
          : '空座';
        return `雪橇 ${passengerLabel}`;
      }
      if (this.mount.type === 'yeti') {
        const form = this.mount.form === 'standing' ? '站立' : '滑行';
        return this.mount.passenger === 'penguin'
          ? `${form}雪怪+企鹅`
          : `${form}雪怪`;
      }
      return mountDisplayName(this.mount.type);
    }

    trackAirTrick() {
      const delta = angleDifference(this.player.rotation, this.lastAirRotation);
      this.trickRotation += delta;
      this.lastAirRotation = this.player.rotation;
      this.completedFlips = Math.floor(Math.abs(this.trickRotation) / (Math.PI * 2));
    }

    resolveLanding(slope) {
      const error = Math.abs(angleDifference(this.player.rotation, slope));
      if (error <= LANDING_TOLERANCE) {
        const perfect = error <= PERFECT_LANDING_TOLERANCE;
        const flips = this.completedFlips;
        this.combo = flips > 0 || perfect ? this.combo + 1 : Math.max(0, this.combo - 1);
        const landingBonus = (perfect ? 45 : 18) + flips * 120 * Math.max(1, this.combo);
        this.trickScore += landingBonus;
        this.lastLanding = {
          kind: perfect ? 'perfect' : 'safe',
          flips,
          combo: this.combo,
          bonus: landingBonus
        };
        this.landingMessageTimer = 1.2;
        this.emitLandingFeedback(perfect, flips);
        if (perfect && flips > 0) {
          this.boostTimer = PERFECT_BOOST_SECONDS;
          this.stuntShieldTimer = PERFECT_SHIELD_SECONDS;
          this.stuntBreaks = 1;
          this.speedPulse = Math.min(1, this.speedPulse + 0.38 + flips * 0.12);
          this.screenShake = Math.max(this.screenShake, 0.06);
          this.emitFloatingText('完美空翻!', this.player.x + this.player.width * 0.5, this.player.y - 34, '#fff4a8');
        } else if (perfect) {
          this.speedPulse = Math.min(1, this.speedPulse + 0.18);
        }
        this.player.rotation = slope;
        this.playerState = PlayerState.LAND;
        this.score = this.worldScore() + this.trickScore;
      } else if (this.invincibleTimer > 0) {
        this.player.rotation = slope;
        this.playerState = PlayerState.LAND;
      } else {
        this.beginTumble('bad-landing');
      }
      this.trickRotation = 0;
      this.lastAirRotation = slope;
      this.completedFlips = 0;
    }

    beginTumble(reason = 'stumble') {
      if (this.tumbleTimer > 0 || this.deathTimer > 0) return;
      this.tumbleTimer = reason === 'snowbank' ? 0.55 : 0.85;
      this.playerState = PlayerState.TUMBLE;
      this.player.vy = -90;
      this.player.grounded = false;
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.flipDirection = 0;
      this.physics.setGravity(1550);
      this.syncPhysicsFromPlayer();
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.combo = 0;
      this.lastLanding = { kind: reason, flips: 0, combo: 0, bonus: 0 };
      this.landingMessageTimer = 1;
      this.screenShake = reason === 'snowbank' ? 0.12 : 0.2;
      this.emitSnowBurst(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.72, 16, 1.25);
      this.emitFloatingText(reason === 'snowbank' ? '雪堆!' : '失衡!', this.player.x + this.player.width * 0.5, this.player.y - 12, '#ffd3c4');
      this.flipDirection = 0;
    }

    hitObstacle(obstacle) {
      if (this.isObstacleCleared(obstacle)) return;
      if (isRideKind(obstacle.kind)) {
        this.collectRide(obstacle);
        return;
      }
      if (!isHazardKind(obstacle.kind)) return;
      if (this.hasStuntShield()) {
        this.breakObstacle(obstacle, 'shield');
        this.consumeStuntShield();
        return;
      }
      this.breakObstacle(obstacle, 'hit');
      const mountLoss = this.consumeMountLife();
      if (mountLoss) {
        this.resolveMountHit(mountLoss);
        return;
      }
      this.beginDeath();
    }

    beginDeath() {
      if (this.deathTimer > 0 || this.invincibleTimer > 0) return;
      this.deathTimer = CRASH_RECOVERY_SECONDS;
      this.deathCount += 1;
      this.playerState = PlayerState.HIT;
      this.player.vy = -150;
      this.player.grounded = false;
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.flipDirection = 0;
      this.physics.setGravity(1500);
      this.syncPhysicsFromPlayer();
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.combo = 0;
      this.trickRotation = 0;
      this.completedFlips = 0;
      this.screenShake = 0.3;
      this.boostTimer = 0;
      this.stuntShieldTimer = 0;
      this.stuntBreaks = 0;
      this.speed = Math.max(MIN_SKI_SPEED, this.speed * 0.72);
      this.emitImpact(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.5);
      this.emitFloatingText('摔倒!', this.player.x + this.player.width * 0.5, this.player.y - 12, '#ffd0c0');
      this.onPlayerDeath({
        score: this.score,
        distance: this.distance,
        deathCount: this.deathCount
      });
    }

    recoverFromCrash() {
      this.player.x = this.distance + this.playerAnchorX();
      const groundTop = this.terrainY(this.player.x) - this.player.height;
      this.player.y = groundTop;
      this.player.vy = 0;
      this.player.grounded = true;
      this.jumpHeld = false;
      this.backflipHeld = false;
      this.jumpHoldTime = 0;
      this.player.rotation = this.terrainSlope(this.player.x);
      this.playerState = PlayerState.SKI;
      this.invincibleTimer = POST_CRASH_GRACE_SECONDS;
      this.coyoteTimer = COYOTE_TIME;
      this.syncPhysicsFromPlayer();
    }

    hasStuntShield() {
      return this.stuntShieldTimer > 0 && this.stuntBreaks > 0;
    }

    consumeStuntShield() {
      this.stuntBreaks = 0;
      this.stuntShieldTimer = 0;
      this.boostTimer = 0;
      this.speedPulse = Math.min(1, this.speedPulse + 0.28);
      this.screenShake = Math.max(this.screenShake, 0.16);
      this.emitFloatingText('撞碎!', this.player.x + this.player.width * 0.5, this.player.y - 18, '#fff4a8');
    }

    resolveMountHit(mountLoss) {
      this.mountPopGraceTimer = MOUNT_POP_GRACE_SECONDS;
      this.mountPopTimer = 0.42;
      this.speed = Math.max(MIN_SKI_SPEED, this.speed * 0.86);
      this.screenShake = Math.max(this.screenShake, 0.18);
      this.speedPulse = Math.max(0, this.speedPulse - 0.2);
      this.combo = 0;
      const label = mountLoss.removed === 'yeti-stance'
        ? '雪怪卧倒!'
        : `${mountDisplayName(mountLoss.removed)}脱离!`;
      this.emitImpact(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.72);
      this.emitFloatingText(label, this.player.x + this.player.width * 0.5, this.player.y - 18, '#d9fff7');
    }

    collectRide(obstacle) {
      this.clearObstacle(obstacle, 'ride');
      const added = this.addMount(obstacle.kind);
      this.mountMessageTimer = 1.3;
      this.speedPulse = Math.min(1, this.speedPulse + 0.26);
      this.screenShake = Math.max(this.screenShake, 0.04);
      this.emitSnowBurst(
        this.player.x + this.player.width * 0.5,
        this.player.y + this.player.height,
        12,
        1.05
      );
      this.emitFloatingText(
        added ? `搭上${mountDisplayName(obstacle.kind)}!` : '座位已满',
        this.player.x + this.player.width * 0.5,
        this.player.y - 22,
        added ? '#d9fff7' : '#fff4a8'
      );
      if (added) this.trickScore += 35;
    }

    breakObstacle(obstacle, reason) {
      this.clearObstacle(obstacle, reason);
      const x = obstacle.worldX + obstacle.width * 0.5;
      const y = this.terrainY(obstacle.worldX) - obstacle.height * 0.45;
      this.emitObstacleBreak(x, y, obstacle.kind, reason);
    }

    clearObstacle(obstacle, reason) {
      if (!obstacle || !Number.isInteger(obstacle.id)) return;
      this.clearedObstacles.set(obstacle.id, {
        reason,
        worldX: obstacle.worldX
      });
    }

    isObstacleCleared(obstacle) {
      return Boolean(obstacle && this.clearedObstacles.has(obstacle.id));
    }

    pruneClearedObstacles() {
      for (const [id, cleared] of this.clearedObstacles) {
        if (!cleared || cleared.worldX < this.distance - 320) {
          this.clearedObstacles.delete(id);
        }
      }
    }

    respawnFromTopLeft() {
      const camera = this.publicCamera();
      this.player.y = camera.y + 18;
      this.player.vy = 0;
      this.player.grounded = false;
      this.player.rotation = 0;
      this.playerState = PlayerState.RESPAWN_FALL;
      this.invincibleTimer = 3;
      this.tumbleTimer = 0;
      this.flipDirection = 0;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.physics.setGravity(1500);
      this.syncPhysicsFromPlayer();
    }

    syncPhysicsFromPlayer() {
      this.physics.setTopLeft(this.player.x, this.player.y);
      this.physics.setVelocity(0, this.player.vy);
    }

    syncPlayerFromPhysics() {
      const position = this.physics.topLeft();
      const velocity = this.physics.velocity();
      this.player.y = position.y;
      this.player.vy = velocity.vy;
    }

    spawnObstacle() {
      const roll = this.random();
      const kind = roll > 0.91
        ? 'sled'
        : roll > 0.83
          ? (this.random() > 0.54 ? 'yeti' : 'penguin')
          : roll > 0.66
            ? 'tree'
            : roll > 0.45
              ? 'snowbank'
              : roll > 0.24
                ? 'crevasse'
                : 'rock';
      const variant = Math.floor(this.random() * 6);
      const size = this.obstacleSize(kind, variant);
      this.obstacles.push({
        id: ++this.obstacleSerial,
        kind,
        variant,
        worldX: this.nextObstacleX,
        width: size.width,
        height: size.height
      });
      const reactionTime = isRideKind(kind)
        ? 1.65 + this.random() * 1.15
        : 1.28 + this.random() * 1.02;
      this.nextObstacleX += Math.max(isRideKind(kind) ? 520 : 430, this.speed * reactionTime);
    }

    obstacleSize(kind, variant = 0) {
      if (kind === 'penguin') {
        return { width: variant % 3 === 1 ? 50 : 42, height: variant % 3 === 2 ? 48 : 42 };
      }
      if (kind === 'yeti') {
        return { width: variant % 3 === 1 ? 76 : 66, height: variant % 3 === 2 ? 84 : 74 };
      }
      if (kind === 'sled') {
        return { width: variant % 3 === 2 ? 108 : 94, height: variant % 3 === 1 ? 46 : 40 };
      }
      if (kind === 'tree') {
        return { width: variant % 3 === 2 ? 56 : 42, height: variant % 3 === 1 ? 94 : 78 };
      }
      if (kind === 'snowbank') {
        return { width: variant % 3 === 1 ? 92 : 68, height: variant % 3 === 2 ? 34 : 24 };
      }
      if (kind === 'crevasse') {
        return { width: variant % 3 === 2 ? 112 : 78, height: variant > 2 ? 30 : 24 };
      }
      return { width: variant % 3 === 1 ? 58 : 48, height: variant % 3 === 2 ? 52 : 38 };
    }

    updateFeedback(dt) {
      this.screenShake = Math.max(0, this.screenShake - dt);
      this.landingCompressionTimer = Math.max(0, this.landingCompressionTimer - dt);
      const speedZoom = clamp((this.speed - SKI_SPEED) / (MAX_BOOSTED_SKI_SPEED - SKI_SPEED), 0, 1);
      const targetZoom = clamp(1 - speedZoom * 0.11 - (this.boostTimer > 0 ? 0.045 : 0), 0.84, 1);
      this.cameraZoom += (targetZoom - this.cameraZoom) * Math.min(1, dt * 2.8);
      const area = this.viewport();
      const topComfort = area.y + Math.min(112, area.height * 0.18);
      const highAirTarget = !this.player.grounded &&
        this.deathTimer === 0 &&
        this.tumbleTimer === 0
        ? clamp(topComfort - this.player.y, 0, area.height * 0.28)
        : 0;
      const cameraResponse = highAirTarget > this.cameraOffsetY ? 7.5 : 3.4;
      this.cameraOffsetY += (highAirTarget - this.cameraOffsetY) *
        Math.min(1, dt * cameraResponse);
      if (this.state === GameState.PLAYING &&
          this.player.grounded &&
          this.deathTimer === 0 &&
          this.tumbleTimer === 0 &&
          this.sceneTick % 5 === 0) {
        this.emitSnowTrail();
      }
      for (const particle of this.feedbackParticles) {
        particle.age += dt;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += (particle.gravity || 0) * dt;
      }
      this.feedbackParticles = this.feedbackParticles.filter((particle) => particle.age < particle.life);
      for (const text of this.floatingTexts) {
        text.age += dt;
        text.y -= 38 * dt;
      }
      this.floatingTexts = this.floatingTexts.filter((text) => text.age < text.life);
    }

    emitSnowTrail() {
      const footX = this.player.x + this.player.width * 0.46;
      const footY = this.player.y + this.player.height - 2;
      this.feedbackParticles.push({
        x: footX - 22,
        y: footY,
        vx: -38 - this.speedPulse * 24,
        vy: -18,
        radius: 3,
        color: 'rgba(235, 250, 255, 0.85)',
        age: 0,
        life: 0.42,
        gravity: 55
      });
      this.feedbackParticles.push({
        x: footX + 18,
        y: footY + 2,
        vx: -24 - this.speedPulse * 18,
        vy: -12,
        radius: 2.4,
        color: 'rgba(183, 225, 243, 0.72)',
        age: 0,
        life: 0.35,
        gravity: 50
      });
    }

    emitSnowBurst(x, y, count, force = 1) {
      for (let index = 0; index < count; index += 1) {
        const angle = -Math.PI * 0.9 + (Math.PI * 0.8 * index) / Math.max(1, count - 1);
        const speed = (75 + (index % 5) * 18) * force;
        this.feedbackParticles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: 2.5 + (index % 4),
          color: index % 3 === 0 ? '#ffffff' : '#ccefff',
          age: 0,
          life: 0.55,
          gravity: 150
        });
      }
    }

    emitLandingFeedback(perfect, flips) {
      const x = this.player.x + this.player.width * 0.5;
      const y = this.player.y + this.player.height;
      this.emitSnowBurst(x, y, perfect ? 22 : 14, perfect ? 1.35 : 1);
      if (perfect || flips > 0) {
        this.emitFloatingText(
          flips > 0 ? `${flips}圈翻转!` : '完美!',
          x,
          this.player.y - 16,
          perfect ? '#fff4a8' : '#d9fff7'
        );
      }
    }

    emitImpact(x, y) {
      const colors = ['#fff8e8', '#c8efff', '#83bdda'];
      for (let index = 0; index < 20; index += 1) {
        const angle = (Math.PI * 2 * index) / 20;
        const speed = 90 + (index % 6) * 22;
        this.feedbackParticles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: 2 + (index % 4),
          color: colors[index % colors.length],
          age: 0,
          life: 0.5,
          gravity: 170
        });
      }
    }

    emitObstacleBreak(x, y, kind, reason) {
      const palette = kind === 'tree'
        ? ['#7b4a2d', '#2f8b6e', '#f1fbff']
        : kind === 'snowbank'
          ? ['#ffffff', '#d5f4ff', '#92cfe4']
          : kind === 'crevasse'
            ? ['#7dd7ff', '#23638b', '#e9fbff']
            : ['#647887', '#bcd6df', '#4b5d67'];
      for (let index = 0; index < 24; index += 1) {
        const angle = -Math.PI + (Math.PI * 1.35 * index) / 23;
        const speed = 80 + (index % 7) * 18 + (reason === 'shield' ? 38 : 0);
        this.feedbackParticles.push({
          x,
          y,
          vx: Math.cos(angle) * speed - this.speed * 0.16,
          vy: Math.sin(angle) * speed - 28,
          radius: 2.2 + (index % 4),
          color: palette[index % palette.length],
          age: 0,
          life: 0.48 + (index % 3) * 0.05,
          gravity: 190
        });
      }
    }

    emitFloatingText(text, x, y, color) {
      this.floatingTexts.push({ text, x, y, color, age: 0, life: 1 });
    }

    drawTerrain(ctx, area) {
      ctx.beginPath();
      ctx.moveTo(area.x, area.y + area.height);
      for (let x = area.x; x <= area.x + area.width + 12; x += 12) {
        ctx.lineTo(x, this.terrainY(x));
      }
      ctx.lineTo(area.x + area.width, area.y + area.height);
      ctx.closePath();
      ctx.fillStyle = 'rgba(224, 246, 255, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(115, 188, 222, 0.82)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    drawMountains(ctx, area) {
      const phase = (this.seed % 613) / 613 * Math.PI * 2;
      const drawLayer = ({ baseRatio, height, period, parallax, color }) => {
        const offset = (this.distance * parallax) % period;
        ctx.beginPath();
        ctx.moveTo(area.x, area.y + area.height);
        ctx.lineTo(area.x, area.y + area.height * baseRatio);
        for (let x = area.x - period; x <= area.x + area.width + period; x += period / 2) {
          const shiftedX = x - offset;
          const wave = Math.sin((x / period) * Math.PI * 2 + phase) * height * 0.18;
          ctx.lineTo(shiftedX, area.y + area.height * baseRatio);
          ctx.lineTo(
            shiftedX + period * 0.25,
            area.y + area.height * baseRatio - height - wave
          );
          ctx.lineTo(shiftedX + period * 0.5, area.y + area.height * baseRatio);
        }
        ctx.lineTo(area.x + area.width, area.y + area.height);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };

      drawLayer({
        baseRatio: 0.53,
        height: area.height * 0.16,
        period: 520,
        parallax: 0.012,
        color: 'rgba(103, 145, 172, 0.16)'
      });
      drawLayer({
        baseRatio: 0.59,
        height: area.height * 0.12,
        period: 410,
        parallax: 0.025,
        color: 'rgba(167, 205, 224, 0.18)'
      });
    }

    draw(ctx) {
      const { drawGameHud, drawSceneActor, drawTransientFeedback } = loadGameRender();
      const area = this.viewBounds();
      const presentation = this.presentation.view();
      const player = presentation.entity;
      const playerState = presentation.state.playerState;
      const deathTimer = Math.max(0, Number(presentation.state.deathTimer) || 0);
      const invincibleTimer = Math.max(0,
        Number(presentation.state.invincibleTimer) || 0);
      const landingCompressionTimer = Math.max(0,
        Number(presentation.state.landingCompressionTimer) || 0);
      const landingCompression = Math.max(0,
        Number(presentation.state.landingCompression) || 0);
      ctx.save();
      if (this.screenShake > 0) {
        const shake = Math.sin(this.elapsed * 110) * this.screenShake * 9;
        ctx.translate(shake, -shake * 0.4);
      }
      const sky = ctx.createLinearGradient(0, area.y, 0, area.y + area.height);
      sky.addColorStop(0, 'rgba(94, 167, 207, 0.12)');
      sky.addColorStop(1, 'rgba(222, 246, 255, 0.06)');
      ctx.fillStyle = sky;
      ctx.fillRect(area.x, area.y, area.width, area.height);

      this.drawMountains(ctx, area);
      this.drawSpeedLines(ctx, area);
      this.drawSceneFeatures(ctx, area);
      this.drawTerrain(ctx, area);

      for (const obstacle of this.obstacles) {
        if (this.isObstacleCleared(obstacle)) continue;
        const x = obstacle.worldX;
        if (x < area.x - 80 || x > area.x + area.width + 80) continue;
        const ground = this.terrainY(obstacle.worldX);
        const slope = this.terrainSlope(obstacle.worldX);
        this.drawObstacle(ctx, obstacle, x, ground, slope);
      }
      drawTransientFeedback(ctx, this.feedbackParticles, this.floatingTexts, {
        minRadiusScale: 0.55
      });

      const image = this.resolvePose(
        playerState,
        basePoseForPlayerState(playerState)
      );
      drawSceneActor(ctx, {
        entity: player,
        image,
        rotation: playerState === PlayerState.HIT
          ? player.rotation + 0.8
          : player.rotation,
        opacity: invincibleTimer > 0 && deathTimer === 0
          ? (Math.floor(invincibleTimer * 10) % 2 === 0 ? 0.38 : 1)
          : 1,
        transform: (actorContext) => {
          if (!(landingCompressionTimer > 0 && player.grounded)) return;
          const ratio = landingCompressionTimer / LANDING_COMPRESSION_SECONDS;
          const compression = landingCompression * ratio;
          actorContext.translate(0, player.height * 0.12 * compression);
          actorContext.scale(1 + compression * 0.16, 1 - compression * 0.22);
        },
        imageTransform: (actorContext) => {
          const lift = this.mountPlayerVisualLift();
          if (lift) actorContext.translate(0, lift);
        },
        beforeImage: (actorContext) => {
          if (this.mount) this.drawRideMount(actorContext);
          else {
            drawSkiBoard(actorContext, {
              playerWidth: player.width,
              playerHeight: player.height
            });
          }
        }
      });

      const message = this.state === GameState.READY
        ? '空格起跳 · 长按空翻'
        : deathTimer > 0
          ? '撞碎障碍 · 正在爬起...'
          : this.hasStuntShield()
            ? `完美空翻加速 · 可撞碎 ${this.stuntBreaks} 个`
            : this.mount
              ? `${this.mountHudLabel()} · 生命 ${this.mountLifeCount()}`
              : '短按跳跃 · 长按后空翻 · Esc 退出';
      drawGameHud(ctx, area, {
        width: 292,
        height: this.boostTimer > 0 || this.mountMessageTimer > 0 ? 92 : 72,
        background: 'rgba(20, 42, 58, 0.82)',
        color: '#effbff',
        title: `滑雪大冒险 · ${Math.floor(this.distance)}m · ${this.score}`,
        message
      });
      if (this.boostTimer > 0 || this.mountMessageTimer > 0) {
        ctx.fillStyle = this.boostTimer > 0 ? '#fff4a8' : '#d9fff7';
        ctx.font = '13px "Microsoft YaHei UI", sans-serif';
        ctx.fillText(
          this.boostTimer > 0
            ? `速度 ${(this.speed / SKI_SPEED).toFixed(1)}x · 镜头拉远`
            : this.mountHudLabel(),
          area.x + 32,
          area.y + 92
        );
      }
      if (this.landingMessageTimer > 0 && this.lastLanding) {
        ctx.font = 'bold 17px "Microsoft YaHei UI", sans-serif';
        ctx.fillStyle = this.lastLanding.kind === 'perfect'
          ? '#fff4a8'
          : this.lastLanding.kind === 'safe'
            ? '#d9fff7'
            : '#ffd3c4';
        const label = this.lastLanding.kind === 'perfect'
          ? `完美落地 +${this.lastLanding.bonus}`
          : this.lastLanding.kind === 'safe'
            ? `安全落地 +${this.lastLanding.bonus}`
            : this.lastLanding.kind === 'snowbank'
              ? '雪堆绊倒'
              : '落地失衡';
        ctx.fillText(label, area.x + 32, area.y + 122);
      }
      ctx.restore();
    }

    cameraFocus(area) {
      return {
        x: area.x + area.width * 0.36,
        y: area.y + area.height * 0.52
      };
    }

    applyCamera(ctx, area) {
      if (this.cameraZoom >= 0.997 && this.cameraOffsetY <= 0.1) return;
      const focus = this.cameraFocus(area);
      ctx.translate(0, this.cameraOffsetY);
      ctx.translate(focus.x, focus.y);
      ctx.scale(this.cameraZoom, this.cameraZoom);
      ctx.translate(-focus.x, -focus.y);
    }

    cameraPoint(x, y) {
      const area = this.viewport();
      if (this.cameraZoom >= 0.997 && this.cameraOffsetY <= 0.1) return { x, y };
      const focus = this.cameraFocus(area);
      return {
        x: focus.x + (x - focus.x) * this.cameraZoom,
        y: focus.y + (y - focus.y) * this.cameraZoom + this.cameraOffsetY
      };
    }

    drawSpeedLines(ctx, area) {
      if (this.state !== GameState.PLAYING ||
          (this.speed < MAX_SKI_SPEED - 40 && this.speedPulse <= 0)) return;
      ctx.save();
      ctx.strokeStyle = `rgba(235, 250, 255, ${0.12 + this.speedPulse * 0.16})`;
      ctx.lineWidth = this.speedPulse > 0 ? 1.5 : 1;
      const offset = (this.distance * (0.9 + this.speedPulse * 0.55)) % 220;
      for (let y = area.y + 120; y < area.y + area.height * 0.64; y += 130) {
        for (let x = area.x - offset; x < area.x + area.width + 280; x += 280) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 42 + this.speedPulse * 26, y + 9);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    drawSkiBoard(ctx) {
      drawSkiBoard(ctx, {
        playerWidth: this.player.width,
        playerHeight: this.player.height
      });
    }

    drawRemoteAccessory(ctx, remote) {
      drawSkiBoard(ctx, {
        playerWidth: remote?.renderWidth,
        playerHeight: remote?.renderHeight
      });
    }

    currentMountLayout() {
      const speedRatio = clamp(
        (this.speed - MIN_SKI_SPEED) / Math.max(1, MAX_BOOSTED_SKI_SPEED - MIN_SKI_SPEED),
        0,
        1
      );
      return skiMountLayout(this.mount, {
        phase: this.elapsed * (7.2 + speedRatio * 6.4),
        elapsed: this.elapsed,
        speedRatio,
        grounded: this.player.grounded && this.deathTimer === 0 && this.tumbleTimer === 0,
        popTimer: this.mountPopTimer,
        vy: this.player.vy
      });
    }

    mountPlayerVisualLift() {
      return this.currentMountLayout().player.y;
    }

    sledPassengerSlot(passengers = [], index = 0, type = 'penguin') {
      return sledPassengerSlotLayout(passengers, index, type);
    }

    drawRideMount(ctx) {
      if (!this.mount) return;
      const layout = this.currentMountLayout();
      if (!layout.root) return;
      ctx.save();
      const phase = layout.phase;
      const speedRatio = layout.speedRatio;
      ctx.translate(layout.group.x, layout.group.y);
      ctx.rotate(layout.group.rotation);

      const rootOptions = {
        phase,
        speedRatio,
        ...(layout.root.options || {})
      };
      if (layout.root.kind === 'sled') {
        this.drawSledBody(
          ctx,
          layout.root.x,
          layout.root.y,
          layout.root.scale,
          rootOptions
        );
      } else if (layout.root.kind === 'yeti') {
        this.drawYeti(
          ctx,
          layout.root.x,
          layout.root.y,
          layout.root.scale,
          layout.root.form,
          rootOptions
        );
      } else if (layout.root.kind === 'penguin') {
        this.drawPenguin(
          ctx,
          layout.root.x,
          layout.root.y,
          layout.root.scale,
          { phase, speedRatio, pose: layout.root.pose || 'mount' }
        );
      }

      for (const passenger of layout.passengers) {
        const passengerPhase = phase + (Number(passenger.phaseOffset) || 0);
        const passengerBob = this.player.grounded && this.deathTimer === 0 && this.tumbleTimer === 0
          ? Math.sin(passengerPhase + 0.5) * 0.6
          : 0;
        if (passenger.kind === 'yeti') {
          this.drawYeti(
            ctx,
            passenger.x,
            passenger.y + passengerBob,
            passenger.scale,
            passenger.form || 'seated',
            { phase: passengerPhase, speedRatio }
          );
        } else if (passenger.kind === 'penguin') {
          this.drawPenguin(ctx, passenger.x, passenger.y + passengerBob, passenger.scale, {
            phase: passengerPhase,
            speedRatio,
            pose: passenger.pose || 'passenger'
          });
        }
      }
      ctx.restore();
    }

    drawSledBody(ctx, x, y, scale = 1, options = {}) {
      const phase = Number(options.phase) || 0;
      const speedRatio = clamp(Number(options.speedRatio) || 0, 0, 1);
      const runnerFlex = Math.sin(phase) * speedRatio * 1.2;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = 'rgba(20, 43, 54, 0.16)';
      ctx.beginPath();
      ctx.ellipse(0, 20, 58, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#6e3025';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-53, 8 + runnerFlex);
      ctx.quadraticCurveTo(-63, 18, -42, 20);
      ctx.lineTo(40, 20);
      ctx.quadraticCurveTo(60, 18, 49, 5 - runnerFlex);
      ctx.stroke();
      ctx.strokeStyle = '#8f4a32';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-45, 12);
      ctx.lineTo(43, 12);
      ctx.stroke();
      ctx.fillStyle = '#b94335';
      ctx.beginPath();
      ctx.roundRect(-50, -20, 100, 25, 12);
      ctx.fill();
      ctx.fillStyle = '#d85e48';
      ctx.beginPath();
      ctx.roundRect(-44, -25, 88, 13, 7);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 222, 174, 0.82)';
      ctx.beginPath();
      ctx.roundRect(-38, -24, 20, 9, 4);
      ctx.roundRect(-10, -25, 20, 10, 4);
      ctx.roundRect(18, -24, 20, 9, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(96, 42, 30, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-41, -7);
      ctx.lineTo(42, -7);
      ctx.moveTo(-35, 4);
      ctx.lineTo(34, 4);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 232, 189, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-34, -17);
      ctx.lineTo(31, -17);
      ctx.stroke();
      ctx.restore();
    }

    drawPenguin(ctx, x, y, scale = 1, options = {}) {
      const phase = Number(options.phase) || 0;
      const speedRatio = clamp(Number(options.speedRatio) || 0, 0, 1);
      const pose = options.pose || 'idle';
      const waddleScale = pose === 'passenger' ? 0.35 : 1;
      const waddle = Math.sin(phase) * 0.075 * waddleScale;
      const flap = Math.sin(phase + 0.7) * (0.14 + speedRatio * 0.08) * waddleScale;
      const step = Math.sin(phase) * (pose === 'passenger' ? 0.7 : 1.6);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      if (pose === 'mount') {
        ctx.rotate(-0.08 + waddle * 0.32);
        ctx.fillStyle = 'rgba(20, 43, 54, 0.15)';
        ctx.beginPath();
        ctx.ellipse(-1, 16, 34, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef8f2e';
        ctx.beginPath();
        ctx.ellipse(-18, 8 + step * 0.42, 10, 4, -0.18, 0, Math.PI * 2);
        ctx.ellipse(8, 12 - step * 0.42, 10, 4, 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1f303d';
        ctx.beginPath();
        ctx.ellipse(-7, -2, 34, 20, -0.06, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f3fbff';
        ctx.beginPath();
        ctx.ellipse(-2, 0, 21, 13, -0.04, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22313f';
        ctx.beginPath();
        ctx.ellipse(21, -15, 15, 13, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f5fbff';
        ctx.beginPath();
        ctx.ellipse(25, -14, 8, 7, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f6a33b';
        ctx.beginPath();
        ctx.moveTo(34, -13);
        ctx.lineTo(48, -9);
        ctx.lineTo(35, -5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#101820';
        ctx.beginPath();
        ctx.arc(27, -17, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#71c7df';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-18, -12);
        ctx.quadraticCurveTo(-3, -19, 17, -17);
        ctx.stroke();
        ctx.restore();
        return;
      }
      ctx.rotate(waddle);
      ctx.fillStyle = 'rgba(20, 43, 54, 0.14)';
      ctx.beginPath();
      ctx.ellipse(0, 13, 24, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ef8f2e';
      ctx.beginPath();
      ctx.ellipse(-9, 9 + step, 10, 4, -0.16, 0, Math.PI * 2);
      ctx.ellipse(11, 9 - step, 10, 4, 0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b2935';
      ctx.beginPath();
      ctx.ellipse(-18, -16, 6, 18, -0.44 - flap, 0, Math.PI * 2);
      ctx.ellipse(20, -16, 6, 18, 0.5 + flap, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pose === 'passenger' ? '#273a48' : '#22313f';
      ctx.beginPath();
      ctx.ellipse(0, -20, 22, 30, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f3fbff';
      ctx.beginPath();
      ctx.ellipse(3, -14, 14, 21, 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#22313f';
      ctx.beginPath();
      ctx.ellipse(2, -41, 17, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5fbff';
      ctx.beginPath();
      ctx.ellipse(6, -39, 9, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f6a33b';
      ctx.beginPath();
      ctx.moveTo(18, -38);
      ctx.lineTo(33, -34);
      ctx.lineTo(18, -30);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#101820';
      ctx.beginPath();
      ctx.arc(8, -42, 2.5, 0, Math.PI * 2);
      ctx.fill();
      if (pose === 'mount' || pose === 'passenger') {
        ctx.strokeStyle = '#71c7df';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-11, -28);
        ctx.quadraticCurveTo(1, -23, 15, -27);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawYeti(ctx, x, y, scale = 1, form = 'standing', options = {}) {
      const phase = Number(options.phase) || 0;
      const speedRatio = clamp(Number(options.speedRatio) || 0, 0, 1);
      const armSwing = Math.sin(phase) * (0.12 + speedRatio * 0.08);
      const sway = Math.sin(phase * 0.72) * 0.035;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      if (form === 'sliding') {
        ctx.rotate(-0.11 + Math.sin(phase) * 0.022);
        ctx.fillStyle = 'rgba(20, 43, 54, 0.14)';
        ctx.beginPath();
        ctx.ellipse(0, 16, 50, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ecf8fb';
        ctx.beginPath();
        ctx.roundRect(-48, -25, 96, 38, 18);
        ctx.fill();
        ctx.fillStyle = '#c4e2eb';
        ctx.beginPath();
        ctx.roundRect(6, -22, 30, 17, 8);
        ctx.fill();
        ctx.fillStyle = '#2f5263';
        ctx.beginPath();
        ctx.arc(18, -16, 2.6, 0, Math.PI * 2);
        ctx.arc(29, -16, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#d9eef5';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-37, -4);
        ctx.lineTo(-52, 8);
        ctx.moveTo(-20, 11);
        ctx.lineTo(34, 14);
        ctx.stroke();
        ctx.fillStyle = '#a7ceda';
        ctx.beginPath();
        ctx.ellipse(-31, -24, 10, 6, -0.12, 0, Math.PI * 2);
        ctx.ellipse(-8, -26, 10, 6, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
      if (form === 'seated') {
        ctx.rotate(sway * 0.65);
        ctx.fillStyle = '#8db7c5';
        ctx.beginPath();
        ctx.roundRect(-23, -6, 15, 17, 7);
        ctx.roundRect(8, -6, 15, 17, 7);
        ctx.fill();
        ctx.fillStyle = '#edf8fb';
        ctx.beginPath();
        ctx.roundRect(-30, -44, 60, 43, 20);
        ctx.fill();
        ctx.fillStyle = '#c1dde7';
        ctx.beginPath();
        ctx.roundRect(-17, -35, 34, 18, 9);
        ctx.fill();
        ctx.strokeStyle = '#e0f3f8';
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-24, -27);
        ctx.lineTo(-38, -12);
        ctx.moveTo(23, -27);
        ctx.lineTo(38, -13);
        ctx.stroke();
        ctx.fillStyle = '#2f5263';
        ctx.beginPath();
        ctx.arc(-7, -31, 2.5, 0, Math.PI * 2);
        ctx.arc(7, -31, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
      ctx.rotate(sway);
      ctx.fillStyle = 'rgba(20, 43, 54, 0.13)';
      ctx.beginPath();
      ctx.ellipse(0, 20, 31, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8db7c5';
      ctx.beginPath();
      ctx.roundRect(-17, 0 + Math.max(0, armSwing * 5), 13, 21, 6);
      ctx.roundRect(4, 0 + Math.max(0, -armSwing * 5), 13, 21, 6);
      ctx.fill();
      ctx.strokeStyle = '#e0f4f8';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-20, -25);
      ctx.lineTo(-36, -10 + armSwing * 7);
      ctx.moveTo(20, -25);
      ctx.lineTo(36, -10 - armSwing * 7);
      ctx.stroke();
      ctx.fillStyle = '#eef9fd';
      ctx.beginPath();
      ctx.ellipse(0, -31, 26, 36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c6e1ea';
      ctx.beginPath();
      ctx.ellipse(0, -28, 15, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#eef9fd';
      ctx.beginPath();
      ctx.ellipse(0, -60, 19, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d5edf4';
      ctx.beginPath();
      ctx.moveTo(-14, -69);
      ctx.lineTo(-5, -76);
      ctx.lineTo(0, -66);
      ctx.lineTo(7, -76);
      ctx.lineTo(15, -68);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#2f5263';
      ctx.beginPath();
      ctx.arc(-7, -61, 2.6, 0, Math.PI * 2);
      ctx.arc(7, -61, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#79a9ba';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, -52);
      ctx.quadraticCurveTo(0, -49, 7, -52);
      ctx.stroke();
      ctx.restore();
    }

    drawSceneFeatures(ctx, area) {
      const startIndex = Math.floor((area.x - SCENE_FEATURE_LENGTH) / SCENE_FEATURE_SPACING) - 1;
      const endIndex = Math.ceil((area.x + area.width + SCENE_FEATURE_LENGTH) / SCENE_FEATURE_SPACING) + 1;
      for (let index = startIndex; index <= endIndex; index += 1) {
        const featureStart = index * SCENE_FEATURE_SPACING + 980 + (this.seed % 317);
        const featureEnd = featureStart + SCENE_FEATURE_LENGTH;
        const x0 = featureStart;
        const x1 = featureEnd;
        if (x1 < area.x - 80 || x0 > area.x + area.width + 80) continue;
        const type = sceneFeatureForIndex(this.seed, index);
        if (type === 'cave') this.drawCaveFeature(ctx, area, x0, x1, index);
        else if (type === 'bridge') this.drawBridgeFeature(ctx, area, x0, x1, index);
        else this.drawRoofFeature(ctx, area, x0, x1, index);
      }
    }

    drawCaveFeature(ctx, area, x0, x1, index) {
      const top = area.y + 8;
      const base = area.y + area.height * 0.32;
      const width = x1 - x0;
      ctx.save();
      const wall = ctx.createLinearGradient(0, top, 0, base + 60);
      wall.addColorStop(0, 'rgba(35, 58, 73, 0.44)');
      wall.addColorStop(1, 'rgba(64, 92, 105, 0.12)');
      ctx.fillStyle = wall;
      const visibleLeft = Math.max(area.x, x0);
      const visibleRight = Math.min(area.x + area.width, x1);
      if (visibleRight > visibleLeft) {
        ctx.fillRect(visibleLeft, top, visibleRight - visibleLeft, base - top);
      }
      ctx.fillStyle = 'rgba(28, 45, 57, 0.74)';
      ctx.beginPath();
      ctx.moveTo(x0, top);
      for (let x = x0; x <= x1 + 18; x += 42) {
        const spike = 28 + ((Math.floor((x + index * 31) / 42) % 4) * 11);
        ctx.lineTo(x, base - spike);
        ctx.lineTo(x + 21, base - 10);
      }
      ctx.lineTo(x1, top);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(201, 235, 246, 0.22)';
      for (let x = x0 + 54; x < x1; x += 118) {
        ctx.beginPath();
        ctx.ellipse(x, base - 32, 26, 5, -0.12, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawBridgeFeature(ctx, area, x0, x1) {
      const y = area.y + area.height * 0.42;
      ctx.save();
      ctx.strokeStyle = 'rgba(119, 82, 49, 0.5)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y + 18);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(94, 64, 42, 0.38)';
      ctx.lineWidth = 3;
      for (let x = x0 + 28; x < x1; x += 78) {
        ctx.beginPath();
        ctx.moveTo(x, y - 2);
        ctx.lineTo(x - 18, area.y + area.height * 0.62);
        ctx.moveTo(x, y - 2);
        ctx.lineTo(x + 26, area.y + area.height * 0.62);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(242, 250, 255, 0.55)';
      ctx.fillRect(x0, y - 8, x1 - x0, 4);
      ctx.restore();
    }

    drawRoofFeature(ctx, area, x0, x1) {
      const y = area.y + area.height * 0.28;
      ctx.save();
      ctx.fillStyle = 'rgba(128, 78, 45, 0.28)';
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y + 34);
      ctx.lineTo(x1, y + 62);
      ctx.lineTo(x0, y + 28);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(91, 54, 34, 0.42)';
      ctx.lineWidth = 4;
      for (let x = x0; x < x1; x += 70) {
        ctx.beginPath();
        ctx.moveTo(x, y + 4);
        ctx.lineTo(x + 40, y + 42);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(235, 248, 252, 0.46)';
      ctx.fillRect(x0 + 18, y + 48, Math.max(0, x1 - x0 - 36), 4);
      ctx.restore();
    }

    drawObstacle(ctx, obstacle, x, ground, slope = 0) {
      const width = obstacle.width;
      const height = obstacle.height;
      const variant = Number(obstacle.variant) || 0;
      ctx.save();
      ctx.translate(x + width * 0.5, ground + 1);
      ctx.rotate(slope);
      const left = -width * 0.5;
      const ridePhase = this.elapsed * (5.4 + this.speed / 210) + variant * 1.17;
      const rideSpeedRatio = clamp((this.speed - MIN_SKI_SPEED) / 360, 0, 1);

      if (obstacle.kind === 'penguin') {
        this.drawPenguin(ctx, 0, -3, 0.78, {
          phase: ridePhase,
          speedRatio: rideSpeedRatio,
          pose: 'rideable'
        });
        ctx.restore();
        return;
      }

      if (obstacle.kind === 'yeti') {
        this.drawYeti(ctx, 0, 5, 0.7, 'standing', {
          phase: ridePhase,
          speedRatio: rideSpeedRatio
        });
        ctx.restore();
        return;
      }

      if (obstacle.kind === 'sled') {
        this.drawSledBody(ctx, 0, -2, 0.86, {
          phase: ridePhase,
          speedRatio: rideSpeedRatio
        });
        ctx.restore();
        return;
      }

      if (obstacle.kind === 'tree') {
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = '#6b4229';
        ctx.fillRect(-4, -38, 8, 38);
        ctx.fillStyle = '#287a62';
        ctx.beginPath();
        ctx.moveTo(0, -height);
        ctx.lineTo(left, -27);
        ctx.lineTo(left + width, -27);
        ctx.closePath();
        ctx.fill();
        if (variant > 2) {
          ctx.fillStyle = '#1f684f';
          ctx.beginPath();
          ctx.moveTo(3, -height * 0.86);
          ctx.lineTo(left + 7, -47);
          ctx.lineTo(left + width - 8, -43);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(231, 250, 255, 0.82)';
        ctx.beginPath();
        ctx.moveTo(0, -height + 10);
        ctx.lineTo(left + width * 0.18, -39);
        ctx.lineTo(left + width * 0.76, -39);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.restore();
        return;
      }

      if (obstacle.kind === 'snowbank') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.beginPath();
        ctx.ellipse(
          0,
          -height * 0.35,
          width * 0.5,
          height * 0.68,
          0,
          Math.PI,
          0
        );
        ctx.fill();
        if (variant > 2) {
          ctx.beginPath();
          ctx.ellipse(
            left + width * 0.75,
            -height * 0.42,
            width * 0.28,
            height * 0.5,
            0,
            Math.PI,
            0
          );
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(139, 205, 229, 0.5)';
        ctx.fillRect(left + 8, -7, width - 16, 3);
        ctx.restore();
        return;
      }

      if (obstacle.kind === 'crevasse') {
        const y = -height * 0.55;
        const gradient = ctx.createLinearGradient(0, y, 0, 8);
        gradient.addColorStop(0, '#7bc6e8');
        gradient.addColorStop(1, '#183f62');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.moveTo(left, y + 5);
        ctx.lineTo(left + width * 0.18, y);
        ctx.lineTo(left + width * 0.42, y + (variant > 2 ? 13 : 8));
        ctx.lineTo(left + width * 0.66, y + 2);
        ctx.lineTo(left + width, y + 7);
        ctx.lineTo(left + width - 7, 4);
        ctx.lineTo(left + 4, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(229, 250, 255, 0.8)';
        ctx.lineWidth = 2;
        ctx.stroke();
        if (variant > 2) {
          ctx.strokeStyle = 'rgba(183, 232, 255, 0.62)';
          ctx.beginPath();
          ctx.moveTo(left + width * 0.24, y + 5);
          ctx.lineTo(left + width * 0.38, -2);
          ctx.moveTo(left + width * 0.7, y + 6);
          ctx.lineTo(left + width * 0.58, 1);
          ctx.stroke();
        }
        ctx.restore();
        return;
      }

      if (variant > 2) {
        ctx.fillStyle = '#8a6b50';
        ctx.beginPath();
        ctx.roundRect(left + 2, -height + 6, width - 4, height - 8, 10);
        ctx.fill();
        ctx.strokeStyle = '#5c422f';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(left + 10, -height + 13);
        ctx.lineTo(left + width - 12, -12);
        ctx.moveTo(left + width * 0.3, -height + 8);
        ctx.lineTo(left + width * 0.18, -8);
        ctx.stroke();
        ctx.fillStyle = 'rgba(238, 250, 255, 0.65)';
        ctx.fillRect(left + 8, -height + 4, width - 18, 5);
      } else {
        ctx.fillStyle = variant === 1 ? '#5d8193' : '#687985';
        ctx.beginPath();
        ctx.roundRect(left, -height, width, height, 12);
        ctx.fill();
        ctx.fillStyle = variant === 1 ? '#bfe5f0' : '#aebbc1';
        ctx.fillRect(left + 9, -height + 8, width - 20, 5);
        ctx.fillStyle = 'rgba(45, 61, 70, 0.32)';
        ctx.fillRect(left + 6, -9, width - 12, 5);
      }
      ctx.restore();
    }

    exportSceneState() {
      return {
        version: 1,
        sceneTick: this.sceneTick,
        gameState: this.state,
        elapsed: this.elapsed,
        distance: this.distance,
        score: this.score,
        speed: this.speed,
        nextObstacleX: this.nextObstacleX,
        obstacleSerial: this.obstacleSerial,
        randomState: this.random.getState(),
        obstacles: this.obstacles.map((obstacle) => ({ ...obstacle }))
      };
    }

    exportActorState() {
      return {
        version: 1,
        sceneTick: this.sceneTick,
        playerState: this.playerState,
        player: { ...this.player },
        deathTimer: this.deathTimer,
        tumbleTimer: this.tumbleTimer,
        invincibleTimer: this.invincibleTimer,
        deathCount: this.deathCount,
        flipDirection: this.flipDirection,
        trickInputUsed: this.trickInputUsed,
        coyoteTimer: this.coyoteTimer,
        jumpBufferTimer: this.jumpBufferTimer,
        jumpBufferHeld: this.jumpBufferHeld,
        jumpHeld: this.jumpHeld,
        backflipHeld: this.backflipHeld,
        jumpHoldTime: this.jumpHoldTime,
        trickRotation: this.trickRotation,
        lastAirRotation: this.lastAirRotation,
        completedFlips: this.completedFlips,
        combo: this.combo,
        trickScore: this.trickScore,
        landingCompressionTimer: this.landingCompressionTimer,
        landingCompression: this.landingCompression,
        sceneGrab: this.sceneGrab ? { ...this.sceneGrab } : null
      };
    }

    applyActorState(state) {
      if (!state || state.version !== 1 ||
          !Number.isInteger(state.sceneTick) || state.sceneTick < 0 ||
          !Object.values(PlayerState).includes(state.playerState) ||
          !state.player ||
          !Number.isFinite(state.player.x) || !Number.isFinite(state.player.y) ||
          !Number.isFinite(state.player.vy) || !Number.isFinite(state.player.rotation) ||
          !Number.isFinite(state.player.width) || state.player.width <= 0 ||
          !Number.isFinite(state.player.height) || state.player.height <= 0) return false;
      this.scheduledAuthorityInputs = [];
      this.releasedSceneGrab = null;
      this.sceneTick = state.sceneTick;
      this.playerState = state.playerState;
      Object.assign(this.player, {
        x: state.player.x,
        y: state.player.y,
        vy: state.player.vy,
        rotation: state.player.rotation,
        width: state.player.width,
        height: state.player.height,
        grounded: Boolean(state.player.grounded)
      });
      for (const key of [
        'deathTimer', 'tumbleTimer', 'invincibleTimer', 'deathCount',
        'flipDirection', 'coyoteTimer', 'jumpBufferTimer', 'trickRotation',
        'jumpHoldTime', 'lastAirRotation', 'completedFlips', 'combo', 'trickScore',
        'landingCompressionTimer', 'landingCompression'
      ]) {
        this[key] = Number(state[key]) || 0;
      }
      this.trickInputUsed = Boolean(state.trickInputUsed);
      this.jumpBufferHeld = Boolean(state.jumpBufferHeld);
      this.jumpHeld = Boolean(state.jumpHeld);
      this.backflipHeld = Boolean(state.backflipHeld);
      this.sceneGrab = state.sceneGrab &&
          typeof state.sceneGrab.grabId === 'string' &&
          Number.isFinite(state.sceneGrab.x) && Number.isFinite(state.sceneGrab.y) &&
          Number.isFinite(state.sceneGrab.anchorU) &&
          state.sceneGrab.anchorU >= 0 && state.sceneGrab.anchorU <= 1 &&
          Number.isFinite(state.sceneGrab.anchorV) &&
          state.sceneGrab.anchorV >= 0 && state.sceneGrab.anchorV <= 1
        ? {
            grabId: state.sceneGrab.grabId,
            x: state.sceneGrab.x,
            y: state.sceneGrab.y,
            anchorU: state.sceneGrab.anchorU,
            anchorV: state.sceneGrab.anchorV,
            elapsed: Math.max(0, Number(state.sceneGrab.elapsed) || 0)
          }
        : null;
      this.physics.setSize(this.player.width, this.player.height);
      this.syncPhysicsFromPlayer();
      return true;
    }

    applySceneState(snapshot) {
      if (!snapshot || snapshot.version !== 1 ||
          !Number.isInteger(snapshot.sceneTick) ||
          snapshot.sceneTick < 0 ||
          !Object.values(GameState).includes(snapshot.gameState) ||
          !Number.isFinite(snapshot.elapsed) ||
          snapshot.elapsed < 0 ||
          !Number.isFinite(snapshot.distance) ||
          snapshot.distance < 0 ||
          !Number.isFinite(snapshot.speed) ||
          snapshot.speed <= 0 ||
          !Number.isFinite(snapshot.nextObstacleX) ||
          snapshot.nextObstacleX < snapshot.distance - 1000 ||
          !Number.isInteger(snapshot.obstacleSerial) ||
          snapshot.obstacleSerial < 0 ||
          !Number.isInteger(snapshot.randomState) ||
          !Array.isArray(snapshot.obstacles) ||
          snapshot.obstacles.length > 96) return false;
      const obstacles = [];
      for (const obstacle of snapshot.obstacles) {
        if (!obstacle ||
            !Number.isInteger(obstacle.id) ||
            !isSceneEntityKind(obstacle.kind) ||
            (obstacle.variant !== undefined &&
              (!Number.isInteger(Number(obstacle.variant)) ||
                Number(obstacle.variant) < 0 ||
                Number(obstacle.variant) > 8)) ||
            !Number.isFinite(obstacle.worldX) ||
            obstacle.worldX < snapshot.distance - 1000 ||
            obstacle.worldX > snapshot.distance + 100000 ||
            !Number.isFinite(obstacle.width) ||
            obstacle.width <= 0 ||
            obstacle.width > 200 ||
            !Number.isFinite(obstacle.height) ||
            obstacle.height <= 0 ||
            obstacle.height > 240) return false;
        obstacles.push({ ...obstacle });
      }
      const wasFresh = this.sceneTick === 0 && this.elapsed === 0;
      const preserveLocalPace = !wasFresh && (
        this.boostTimer > 0 ||
        this.mount ||
        this.deathTimer > 0 ||
        this.tumbleTimer > 0
      );
      this.sceneTick = snapshot.sceneTick;
      this.state = snapshot.gameState;
      this.elapsed = snapshot.elapsed;
      this.distance = preserveLocalPace
        ? Math.max(this.distance, snapshot.distance)
        : snapshot.distance;
      this.speed = preserveLocalPace
        ? Math.max(this.speed, snapshot.speed)
        : snapshot.speed;
      this.nextObstacleX = snapshot.nextObstacleX;
      this.obstacleSerial = snapshot.obstacleSerial;
      this.obstacles = obstacles;
      this.random.setState(snapshot.randomState);
      this.score = this.worldScore() + this.trickScore;
      this.accumulator = 0;
      if (wasFresh) {
        this.clearedObstacles.clear();
        this.resetPlayer();
        this.invincibleTimer = 3;
      } else {
        this.player.x = this.distance + this.playerAnchorX();
        if (this.player.grounded && this.deathTimer === 0) {
          this.player.y = this.terrainY(this.player.x) - this.player.height;
        }
      }
      return true;
    }

    snapshot() {
      return {
        sceneTick: this.sceneTick,
        gameState: this.state,
        playerState: this.playerState,
        elapsed: this.elapsed,
        distance: this.distance,
        score: this.score,
        speed: this.speed,
        nextObstacleX: this.nextObstacleX,
        deathTimer: this.deathTimer,
        tumbleTimer: this.tumbleTimer,
        invincibleTimer: this.invincibleTimer,
        boostTimer: this.boostTimer,
        stuntShieldTimer: this.stuntShieldTimer,
        stuntBreaks: this.stuntBreaks,
        mountPopGraceTimer: this.mountPopGraceTimer,
        deathCount: this.deathCount,
        combo: this.combo,
        trickScore: this.trickScore,
        mount: this.mountSummary(),
        cameraZoom: this.cameraZoom,
        cameraOffsetY: this.cameraOffsetY,
        completedFlips: this.completedFlips,
        lastLanding: this.lastLanding && { ...this.lastLanding },
        speedPulse: this.speedPulse,
        jumpBufferTimer: this.jumpBufferTimer,
        coyoteTimer: this.coyoteTimer,
        player: { ...this.player },
        obstacles: this.obstacles.map((obstacle) => ({ ...obstacle }))
      };
    }
  }

  return {
    GameState,
    PlayerState,
    SkiAdventureGame,
    drawSkiBoard,
    skiMountLayout,
    seededRandom,
    terrainNoise,
    DOWNHILL_GRADE,
    SKI_SPEED,
    TERRAIN_BASE_RATIO
  };
});
