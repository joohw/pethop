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
  const SKI_SPEED = 560;
  const MIN_SKI_SPEED = 440;
  const MAX_SKI_SPEED = 760;
  const TRICK_BOOST_MAX_SPEED = 930;
  const TRICK_BOOST_SECONDS = 2.8;
  const TRICK_BOOST_MAX_SECONDS = 4.2;
  const TRICK_BOOST_SPEED_BONUS = 165;
  const BOOST_OBSTACLE_BREAK_CHARGES = 1;
  const OBSTACLE_BREAK_LIFE = 0.42;
  const OBSTACLE_TUMBLE_SECONDS = 2.15;
  const SNOWBANK_TUMBLE_SECONDS = 1.35;
  const CREVASSE_TUMBLE_SECONDS = 2.45;
  const BAD_LANDING_TUMBLE_SECONDS = 0.95;
  const TUMBLE_RECOVERY_SPEED = 330;
  const CAMERA_MIN_ZOOM = 0.82;
  const TERRAIN_BASE_RATIO = 0.25;
  const JUMP_SPEED = 700;
  const AIR_BACKFLIP_RATE = 8.2;
  const AIR_RISE_TILT_RATE = 0.13;
  const AIR_FALL_TILT_RATE = 0.46;
  const LANDING_TOLERANCE = 0.92;
  const PERFECT_LANDING_TOLERANCE = 0.32;
  const COYOTE_TIME = 0.1;
  const JUMP_BUFFER_TIME = 0.12;
<<<<<<< HEAD:src/ski-adventure-game.js
  const SPACE_BACKFLIP_DELAY = 0.14;
=======
  const SKI_APEX_GRAVITY = 1120;
  const SKI_RISE_GRAVITY = 1420;
  const SKI_FALL_GRAVITY = 1680;
  const SLOPE_JUMP_BOOST = 180;
  const LANDING_COMPRESSION_SECONDS = 0.16;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
  const JUMP_FEATURE_SPACING = 1850;
  const SCENE_FEATURE_SPACING = 2600;
  const SCENE_FEATURE_LENGTH = 690;
  const MOUNT_PICKUP_LIFE = 0.5;
  const MOUNT_SPAWN_START_X = 1120;
  const MOUNT_KINDS = ['penguin', 'yeti', 'snowmobile'];
  const MOUNT_TYPES = Object.freeze({
    penguin: Object.freeze({
      label: '企鹅',
      width: 54,
      height: 42,
      speedBonus: 26,
      entryBoost: 14,
      jumpMultiplier: 1.01,
      durability: 1,
      scoreBonus: 90,
      riderYOffset: 4,
      collisionWidthBonus: 4,
      collisionHeightBonus: 3,
      passengerSpeedBonus: 6,
      passengerJumpBonus: 0.005
    }),
    yeti: Object.freeze({
      label: '雪怪',
      width: 72,
      height: 74,
      speedBonus: 36,
      slidingSpeedBonus: 48,
      entryBoost: 18,
      jumpMultiplier: 1.02,
      slidingJumpMultiplier: 1,
      durability: 1,
      scoreBonus: 150,
      riderYOffset: 14,
      slidingRiderYOffset: 7,
      collisionWidthBonus: 10,
      slidingCollisionWidthBonus: 16,
      collisionHeightBonus: 16,
      slidingCollisionHeightBonus: 5,
      passengerSpeedBonus: 10,
      passengerJumpBonus: -0.01
    }),
    snowmobile: Object.freeze({
      label: '雪橇车',
      width: 100,
      height: 44,
      speedBonus: 62,
      entryBoost: 26,
      jumpMultiplier: 0.94,
      durability: 1,
      scoreBonus: 180,
      riderYOffset: 5,
      collisionWidthBonus: 16,
      collisionHeightBonus: 4
    })
  });

  function loadGamePhysics() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGamePhysics) {
      return globalThis.PetGamePhysics;
    }
    if (typeof require === 'function') return require('./physics');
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

  class SkiAdventureGame {
    constructor({
      seed,
      sessionId,
      viewport,
      sprite,
      physics = null,
      resolvePose = () => sprite,
      onPlayerDeath = () => {}
    }) {
      this.seed = seed >>> 0;
      this.sessionId = sessionId;
      this.viewport = viewport;
      this.sprite = sprite;
      this.physics = physics;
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
      this.nextMountX = MOUNT_SPAWN_START_X + this.seed % 360;
      this.mountSerial = 0;
      this.mounts = [];
      this.activeMount = null;
      this.flipDirection = 0;
      this.trickInputUsed = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.jumpHeld = false;
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
      this.deathTimer = 0;
      this.tumbleTimer = 0;
      this.invincibleTimer = 0;
      this.boostTimer = 0;
      this.boostBreakCharges = 0;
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
      this.screenShake = 0;
      this.speedPulse = 0;
<<<<<<< HEAD:src/ski-adventure-game.js
      this.cameraZoom = 1;
=======
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.obstacleCollisionsEnabled = true;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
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
      this.sceneAvatar = new SceneAvatarBinding({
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
<<<<<<< HEAD:src/ski-adventure-game.js
        version: 8,
=======
        version: 6,
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
        fixedHz: 120,
        physics: {
          planck: Boolean(this.physics?.PlanckPhysicsEngine?.available?.())
        },
        gravity: 1500,
<<<<<<< HEAD:src/ski-adventure-game.js
        jumpSpeed: JUMP_SPEED,
=======
        jumpSpeed: 760,
        gravityProfile: {
          rise: SKI_RISE_GRAVITY,
          apex: SKI_APEX_GRAVITY,
          fall: SKI_FALL_GRAVITY
        },
        slopeJumpBoost: SLOPE_JUMP_BOOST,
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
        terrainVersion: 4,
        speedRange: [MIN_SKI_SPEED, TRICK_BOOST_MAX_SPEED],
        controls: ['jump'],
        obstacles: ['rock', 'snowbank', 'crevasse', 'tree'],
        mounts: MOUNT_KINDS,
        features: ['jump-drop', 'cave', 'bridge', 'roof'],
        mechanics: ['one-button-jump-and-flip', 'hold-jump-backflip', 'perfect-flip-boost', 'single-obstacle-break', 'crash-recovery', 'speed-camera-zoom', 'rideable-mounts', 'stackable-mounts', 'standing-yeti-stage', 'passenger-lives']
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

    cameraSpeedRatio() {
      return clamp((this.speed - SKI_SPEED) / (TRICK_BOOST_MAX_SPEED - SKI_SPEED), 0, 1);
    }

    cameraAnchorX() {
      const area = this.viewport();
      const speedRatio = this.cameraSpeedRatio();
      const boostLookAhead = this.boostTimer > 0 ? 30 : 0;
      return Math.max(
        area.width * 0.12,
        this.playerAnchorX() - speedRatio * 74 - boostLookAhead
      );
    }

    cameraAnchorY() {
      return this.playerAnchorY() - this.cameraSpeedRatio() * 26;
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
<<<<<<< HEAD:src/ski-adventure-game.js
      const slope = this.terrainSlope(this.player.x);
      const zoom = clamp(this.cameraZoom || 1, CAMERA_MIN_ZOOM, 1);
      return {
        x: this.player.x - this.cameraAnchorX() / zoom,
        y: this.terrainY(this.player.x) - this.cameraAnchorY() / zoom,
=======
      const player = this.presentation.view().entity;
      const slope = this.terrainSlope(player.x);
      return {
        x: player.x - this.playerAnchorX(),
        y: this.terrainY(player.x) - this.playerAnchorY(),
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
        vx: this.speed,
        vy: Math.tan(slope) * this.speed,
        zoom
      };
    }

    viewBounds() {
      const area = this.viewport();
      const camera = this.publicCamera();
      return {
        x: camera.x,
        y: camera.y,
        width: area.width / (camera.zoom || 1),
        height: area.height / (camera.zoom || 1)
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
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
      this.flipDirection = 0;
<<<<<<< HEAD:src/ski-adventure-game.js
      this.activeMount = null;
    }

    handleInput(input, context) {
      if (context.source === 'remote') {
        return true;
=======
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.syncPhysicsFromPlayer();
    }

    handleInput(input, context) {
      if (context.source === 'remote') return false;
      const grabAccepted = this.handleSceneGrabInput(input);
      if (grabAccepted !== null) return grabAccepted;
      if (input.control === 'rotate-backward' || input.control === 'rotate-forward') {
        const direction = input.control === 'rotate-backward' ? -1 : 1;
        if (input.phase === 'start' || input.phase === 'trigger') {
          this.flipDirection = direction;
          if (!this.player.grounded) this.trickInputUsed = true;
          return true;
        }
        if (input.phase === 'stop') {
          if (this.flipDirection === direction) this.flipDirection = 0;
          return true;
        }
        return false;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      }
      if (input.control !== 'jump') return false;
      if (input.phase === 'stop') {
        this.jumpBufferHeld = false;
        this.jumpHeld = false;
        if (this.spaceFlipActive && this.flipDirection === -1) this.flipDirection = 0;
        this.spaceFlipActive = false;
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
      this.beginJump({ held: input.phase === 'start' });
      return true;
    }

<<<<<<< HEAD:src/ski-adventure-game.js
    beginJump({ held = false } = {}) {
=======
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

    beginJump() {
      const takeoffSlope = this.terrainSlope(this.player.x);
      const slopeBoost = clamp(Math.sin(takeoffSlope), 0, 0.72);
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = held;
      this.jumpHeld = held;
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
      this.coyoteTimer = 0;
      this.trickInputUsed = false;
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
      this.player.grounded = false;
<<<<<<< HEAD:src/ski-adventure-game.js
      this.player.vy = -JUMP_SPEED * this.mountJumpMultiplier();
=======
      this.player.rotation = takeoffSlope;
      this.player.vy = -760 - slopeBoost * SLOPE_JUMP_BOOST;
      this.physics.setGravity(SKI_RISE_GRAVITY);
      this.syncPhysicsFromPlayer();
      if (slopeBoost > 0.12) {
        this.speedPulse = Math.min(1, this.speedPulse + slopeBoost * 0.24);
      }
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      this.trickRotation = 0;
      this.lastAirRotation = this.player.rotation;
      this.completedFlips = 0;
      this.playerState = PlayerState.JUMP_RISE;
      this.emitSnowBurst(this.player.x + this.player.width * 0.45, this.player.y + this.player.height, 8, 1);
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
      this.nextMountX = MOUNT_SPAWN_START_X + this.seed % 360;
      this.mountSerial = 0;
      this.mounts = [];
      this.activeMount = null;
      this.flipDirection = 0;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
      this.jumpHeld = false;
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
      this.deathTimer = 0;
      this.tumbleTimer = 0;
      this.invincibleTimer = 0;
      this.boostTimer = 0;
      this.boostBreakCharges = 0;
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
      this.screenShake = 0;
      this.speedPulse = 0;
      this.cameraZoom = 1;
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
        if (this.boostTimer === 0) this.boostBreakCharges = 0;
      }
      if (this.activeMount) {
        this.activeMount.age += dt;
        this.activeMount.flashTimer = Math.max(0, this.activeMount.flashTimer - dt);
        for (const passenger of this.mountPassengers()) {
          passenger.age = Number(passenger.age || 0) + dt;
          passenger.flashTimer = Math.max(0, Number(passenger.flashTimer || 0) - dt);
        }
      }

      if (this.deathTimer > 0) {
        this.deathTimer = Math.max(0, this.deathTimer - dt);
        this.physics.setGravity(1500);
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        this.player.rotation += 5.2 * dt;
        if (this.deathTimer === 0) this.respawnFromTopLeft();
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
          this.playerState = PlayerState.SKI;
          this.player.rotation = this.terrainSlope(this.player.x);
        }
      } else {
        const groundTop = this.terrainY(this.player.x) - this.player.height;
        if (!this.player.grounded) {
<<<<<<< HEAD:src/ski-adventure-game.js
          this.player.vy += 1500 * dt;
          this.player.y += this.player.vy * dt;
          const naturalForwardTilt = this.player.vy < 0 ? AIR_RISE_TILT_RATE : AIR_FALL_TILT_RATE;
          this.updateSpaceBackflip(dt);
          const activeFlip = this.flipDirection * AIR_BACKFLIP_RATE;
=======
          this.physics.setGravity(this.skiAirGravity());
          this.physics.step(dt);
          this.syncPlayerFromPhysics();
          const naturalForwardTilt = this.player.vy < 0 ? 0.16 : 0.54;
          const activeFlip = this.flipDirection * 9.4;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
          this.player.rotation += (
            this.flipDirection === 0 ? naturalForwardTilt : activeFlip
          ) * dt;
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
              this.player.rotation += angleDifference(slope, this.player.rotation) * 0.45;
            }
            this.player.y = groundTop;
            this.player.vy = 0;
            this.player.grounded = true;
            this.landingCompression = clamp((impactSpeed - 260) / 900, 0.08, 0.24);
            this.landingCompressionTimer = LANDING_COMPRESSION_SECONDS;
            this.syncPhysicsFromPlayer();
            this.resolveLanding(slope);
            this.coyoteTimer = COYOTE_TIME;
            if (this.jumpBufferTimer > 0 &&
                this.deathTimer === 0 &&
                this.tumbleTimer === 0) {
              this.beginJump({ held: this.jumpBufferHeld });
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
      this.constrainPlayerToCameraTop();
      this.updateCamera(dt);

      while (this.nextObstacleX < this.distance + area.width + 180) {
        this.spawnObstacle();
      }
      while (this.nextMountX < this.distance + area.width + 220) {
        this.spawnMount();
      }
      for (const obstacle of this.obstacles) {
        if (obstacle.broken) {
          obstacle.breakTimer = Math.max(0, Number(obstacle.breakTimer || 0) - dt);
        }
      }
      for (const mount of this.mounts) {
        if (mount.collected) {
          mount.collectTimer = Math.max(0, Number(mount.collectTimer || 0) - dt);
        }
      }
      this.obstacles = this.obstacles.filter((obstacle) =>
        obstacle.worldX > this.distance - 100 &&
        (!obstacle.broken || obstacle.breakTimer > 0)
      );
      this.mounts = this.mounts.filter((mount) =>
        mount.worldX > this.distance - 140 &&
        (!mount.collected || mount.collectTimer > 0)
      );

<<<<<<< HEAD:src/ski-adventure-game.js
      const playerBox = this.playerCollisionBox();
      if (this.deathTimer > 0 || this.tumbleTimer > 0) return;
      this.resolveMountPickups(playerBox);
      if (this.invincibleTimer > 0) return;
=======
      const playerBox = {
        x: this.player.x + 9,
        y: this.player.y + 8,
        width: this.player.width - 18,
        height: this.player.height - 12
      };
      if (!this.obstacleCollisionsEnabled ||
          this.deathTimer > 0 || this.tumbleTimer > 0 || this.invincibleTimer > 0) return;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      for (const obstacle of this.obstacles) {
        if (obstacle.broken) continue;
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

    worldScore() {
      return Math.floor(this.distance / 10 + this.elapsed * 3);
    }

    updateSharedSpeed(dt, area) {
      const probeWorldX = this.player.x + area.width * 0.16;
      const slope = this.terrainSlope(probeWorldX);
      const downhill = clamp(Math.sin(slope) / Math.sin(0.7), -1, 1);
      const mountBonus = this.mountSpeedBonus();
      let target = clamp(
        SKI_SPEED + downhill * 145 + mountBonus,
        MIN_SKI_SPEED,
        MAX_SKI_SPEED + mountBonus
      );
      let floor = MIN_SKI_SPEED;
      let ceiling = MAX_SKI_SPEED + mountBonus;
      let response = target > this.speed
        ? this.activeMount ? 0.58 : 0.75
        : 1.05;
      if (this.boostTimer > 0) {
        target = Math.min(TRICK_BOOST_MAX_SPEED + mountBonus, target + TRICK_BOOST_SPEED_BONUS);
        ceiling = TRICK_BOOST_MAX_SPEED + mountBonus;
        response = target > this.speed ? 1.45 : 1.15;
      }
      if (this.tumbleTimer > 0) {
        target = TUMBLE_RECOVERY_SPEED;
        floor = TUMBLE_RECOVERY_SPEED;
        ceiling = Math.max(this.speed, MIN_SKI_SPEED);
        response = 2.4;
      }
      this.speed += (target - this.speed) * response * dt;
      this.speed = clamp(this.speed, floor, ceiling);
    }

    updateCamera(dt) {
      const speedZoom = 1 - this.cameraSpeedRatio() * 0.1;
      const boostZoom = this.boostTimer > 0 ? CAMERA_MIN_ZOOM : speedZoom;
      const target = clamp(Math.min(speedZoom, boostZoom), CAMERA_MIN_ZOOM, 1);
      const response = target < this.cameraZoom ? 1.9 : 1.15;
      this.cameraZoom += (target - this.cameraZoom) * Math.min(1, response * dt);
    }

    constrainPlayerToCameraTop() {
      const bounds = this.viewBounds();
      const minY = bounds.y + 24;
      if (this.player.y >= minY) return;
      this.player.y = minY;
      this.player.vy = Math.max(this.player.vy, -90);
    }

    updateSpaceBackflip(dt) {
      if (!this.jumpHeld) return;
      this.jumpHoldTimer += dt;
      if (this.jumpHoldTimer < SPACE_BACKFLIP_DELAY) return;
      if (!this.canAirFlip()) return;
      if (this.flipDirection !== 0 && !this.spaceFlipActive) return;
      this.flipDirection = -1;
      this.spaceFlipActive = true;
    }

    skiAirGravity() {
      if (this.player.vy > 90) return SKI_FALL_GRAVITY;
      if (Math.abs(this.player.vy) < 150) return SKI_APEX_GRAVITY;
      return SKI_RISE_GRAVITY;
    }

    trackAirTrick() {
      const delta = angleDifference(this.player.rotation, this.lastAirRotation);
      this.trickRotation += delta;
      this.lastAirRotation = this.player.rotation;
      this.completedFlips = Math.floor(Math.abs(this.trickRotation) / (Math.PI * 2));
    }

    mountConfig(kind = this.activeMount?.kind) {
      return MOUNT_TYPES[kind] || null;
    }

    mountPassengers() {
      return Array.isArray(this.activeMount?.passengers)
        ? this.activeMount.passengers
        : [];
    }

    isStandingYeti() {
      return this.activeMount?.kind === 'yeti' && this.activeMount.posture !== 'sliding';
    }

    canAirFlip() {
      return !this.isStandingYeti();
    }

    activeMountStats() {
      if (!this.activeMount) {
        return {
          speedBonus: 0,
          jumpMultiplier: 1,
          riderYOffset: 0,
          collisionWidthBonus: 0,
          collisionHeightBonus: 0,
          width: 0,
          height: 0
        };
      }
      const mount = this.activeMount;
      const config = this.mountConfig(mount.kind) || MOUNT_TYPES.penguin;
      const slidingYeti = mount.kind === 'yeti' && mount.posture === 'sliding';
      let speedBonus = slidingYeti
        ? config.slidingSpeedBonus || config.speedBonus
        : config.speedBonus;
      let jumpMultiplier = slidingYeti
        ? config.slidingJumpMultiplier || config.jumpMultiplier
        : config.jumpMultiplier;
      let collisionWidthBonus = slidingYeti
        ? config.slidingCollisionWidthBonus || config.collisionWidthBonus
        : config.collisionWidthBonus;
      let collisionHeightBonus = slidingYeti
        ? config.slidingCollisionHeightBonus || config.collisionHeightBonus
        : config.collisionHeightBonus;
      for (const passenger of this.mountPassengers()) {
        const passengerConfig = this.mountConfig(passenger.kind);
        if (!passengerConfig) continue;
        speedBonus += passengerConfig.passengerSpeedBonus || 0;
        jumpMultiplier += passengerConfig.passengerJumpBonus || 0;
        collisionWidthBonus += passenger.kind === 'penguin' ? 2 : 8;
        collisionHeightBonus += passenger.kind === 'penguin' ? 2 : 5;
      }
      return {
        speedBonus,
        jumpMultiplier: clamp(jumpMultiplier, 0.9, 1.06),
        riderYOffset: slidingYeti
          ? config.slidingRiderYOffset || config.riderYOffset
          : config.riderYOffset,
        collisionWidthBonus,
        collisionHeightBonus,
        width: config.width,
        height: slidingYeti ? Math.max(42, config.height * 0.72) : config.height
      };
    }

    mountSpeedBonus() {
      return this.activeMountStats().speedBonus;
    }

    mountJumpMultiplier() {
      return this.activeMountStats().jumpMultiplier;
    }

    playerCollisionBox() {
      const stats = this.activeMountStats();
      const widthBonus = this.activeMount ? stats.collisionWidthBonus : 0;
      const heightBonus = this.activeMount ? stats.collisionHeightBonus : 0;
      return {
        x: this.player.x + 9 - widthBonus * 0.5,
        y: this.player.y + 8,
        width: this.player.width - 18 + widthBonus,
        height: this.player.height - 12 + heightBonus
      };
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
          this.activateTrickBoost(flips);
        } else if (perfect) {
          this.speedPulse = Math.min(1, this.speedPulse + 0.38 + flips * 0.12);
          this.screenShake = Math.max(this.screenShake, 0.05);
          this.emitFloatingText('提速!', this.player.x + this.player.width * 0.5, this.player.y - 34, '#fff4a8');
        }
        this.player.rotation = slope;
        this.playerState = PlayerState.LAND;
        this.score = this.worldScore() + this.trickScore;
      } else if (this.invincibleTimer > 0) {
        this.player.rotation = slope;
        this.playerState = PlayerState.LAND;
      } else {
        if (this.activeMount) {
          this.damageMount({ reason: 'bad-landing' });
          this.player.rotation = slope;
          this.playerState = PlayerState.LAND;
          this.lastLanding = { kind: 'mount-save', flips: 0, combo: this.combo, bonus: 0 };
          this.landingMessageTimer = 1;
        } else {
          this.beginTumble('bad-landing');
        }
      }
      this.trickRotation = 0;
      this.lastAirRotation = slope;
      this.completedFlips = 0;
      if (this.spaceFlipActive && this.flipDirection === -1) this.flipDirection = 0;
      this.jumpHeld = false;
      this.jumpHoldTimer = 0;
      this.jumpBufferHeld = false;
      this.spaceFlipActive = false;
    }

    activateTrickBoost(flips) {
      this.boostTimer = Math.min(
        TRICK_BOOST_MAX_SECONDS,
        TRICK_BOOST_SECONDS + Math.max(0, flips - 1) * 0.35
      );
      this.boostBreakCharges = BOOST_OBSTACLE_BREAK_CHARGES;
      this.speedPulse = Math.min(1, this.speedPulse + 0.62 + flips * 0.16);
      this.screenShake = Math.max(this.screenShake, 0.08);
      this.emitFloatingText(
        '破障加速!',
        this.player.x + this.player.width * 0.5,
        this.player.y - 38,
        '#fff4a8'
      );
    }

    hasBoostBreakCharge() {
      return this.boostTimer > 0 && this.boostBreakCharges > 0;
    }

    resolveMountPickups(playerBox) {
      for (const mount of this.mounts) {
        if (mount.collected) continue;
        const x = mount.worldX;
        const y = this.terrainY(mount.worldX) - mount.height - 4;
        if (playerBox.x < x + mount.width &&
            playerBox.x + playerBox.width > x &&
            playerBox.y < y + mount.height &&
            playerBox.y + playerBox.height > y) {
          if (this.pickupMount(mount)) return true;
        }
      }
      return false;
    }

    createMountState(mount) {
      const config = this.mountConfig(mount.kind);
      if (!config) return null;
      return {
        kind: mount.kind,
        label: config.label,
        variant: Number(mount.variant) || 0,
        posture: mount.kind === 'yeti' ? 'standing' : 'riding',
        passengers: [],
        durability: 1,
        maxDurability: 1,
        age: 0,
        flashTimer: 0
      };
    }

    createPassenger(kind, variant = 0, posture = 'riding') {
      const config = this.mountConfig(kind);
      if (!config) return null;
      return {
        kind,
        label: config.label,
        variant: Number(variant) || 0,
        posture,
        age: 0,
        flashTimer: 0
      };
    }

    passengerFromMountState(mount) {
      if (!mount) return null;
      const passenger = this.createPassenger(mount.kind, mount.variant, mount.posture);
      if (!passenger) return null;
      passenger.age = Number(mount.age || 0);
      passenger.flashTimer = Number(mount.flashTimer || 0);
      return passenger;
    }

    mountLifeCount() {
      return this.activeMount ? 1 + this.mountPassengers().length : 0;
    }

    syncMountDurability() {
      if (!this.activeMount) return;
      const lives = this.mountLifeCount();
      this.activeMount.durability = lives;
      this.activeMount.maxDurability = Math.max(
        Number(this.activeMount.maxDurability || 0),
        lives
      );
    }

    validSnowmobilePassengers(passengers) {
      const penguins = passengers.filter((passenger) => passenger.kind === 'penguin').length;
      const yetis = passengers.filter((passenger) => passenger.kind === 'yeti').length;
      return passengers.length <= 2 &&
        penguins <= 2 &&
        yetis <= 1 &&
        (yetis === 0 || penguins <= 1);
    }

    passengerSummary() {
      const passengers = this.mountPassengers();
      const penguins = passengers.filter((passenger) => passenger.kind === 'penguin').length;
      const yetis = passengers.filter((passenger) => passenger.kind === 'yeti').length;
      const parts = [];
      if (penguins > 0) parts.push(`企鹅x${penguins}`);
      if (yetis > 0) parts.push('雪怪');
      return parts.join(' + ');
    }

    mountStackLabel() {
      if (!this.activeMount) return '';
      const passengers = this.passengerSummary();
      if (this.activeMount.kind === 'yeti') {
        const posture = this.activeMount.posture === 'sliding' ? '趴滑雪怪' : '站立雪怪';
        return passengers ? `${posture} + ${passengers}` : posture;
      }
      const base = `${this.activeMount.label}坐骑`;
      return passengers ? `${base} + ${passengers}` : base;
    }

    addPassengerToActive(kind, variant = 0, posture = 'riding') {
      if (!this.activeMount) return false;
      const passenger = this.createPassenger(kind, variant, posture);
      if (!passenger) return false;
      const next = this.mountPassengers().concat(passenger);
      if (this.activeMount.kind === 'snowmobile' &&
          !this.validSnowmobilePassengers(next)) return false;
      if (this.activeMount.kind === 'yeti' &&
          (this.activeMount.posture !== 'sliding' ||
            kind !== 'penguin' ||
            this.mountPassengers().length >= 1)) return false;
      this.activeMount.passengers = next;
      this.syncMountDurability();
      return true;
    }

    upgradeToSnowmobile(mount) {
      if (this.activeMount?.kind === 'snowmobile') return false;
      const vehicle = this.createMountState(mount);
      if (!vehicle) return false;
      const passengers = [];
      const current = this.passengerFromMountState(this.activeMount);
      if (current) passengers.push(current);
      for (const passenger of this.mountPassengers()) {
        passengers.push({ ...passenger });
      }
      vehicle.passengers = passengers.filter((_, index, all) =>
        this.validSnowmobilePassengers(all.slice(0, index + 1))
      );
      this.activeMount = vehicle;
      this.syncMountDurability();
      return true;
    }

    stackMount(mount) {
      if (!this.activeMount) {
        const next = this.createMountState(mount);
        if (!next) return false;
        this.activeMount = next;
        this.syncMountDurability();
        return { kind: 'ride', entryBoostScale: 1, text: `${next.label}加入!` };
      }
      if (mount.kind === 'snowmobile') {
        if (!this.upgradeToSnowmobile(mount)) return false;
        return { kind: 'upgrade', entryBoostScale: 0.85, text: `${this.activeMount.label}接上队伍!` };
      }
      if (this.activeMount.kind === 'snowmobile') {
        if (!this.addPassengerToActive(mount.kind, mount.variant, mount.kind === 'yeti' ? 'sitting' : 'riding')) {
          return false;
        }
        return { kind: 'passenger', entryBoostScale: 0.42, text: `${this.mountConfig(mount.kind).label}搭车!` };
      }
      if (this.activeMount.kind === 'yeti') {
        if (mount.kind === 'penguin' &&
            this.activeMount.posture === 'sliding' &&
            this.addPassengerToActive('penguin', mount.variant)) {
          return { kind: 'passenger', entryBoostScale: 0.38, text: '企鹅搭上雪怪!' };
        }
        return false;
      }
      if (this.activeMount.kind === 'penguin' && mount.kind === 'yeti') {
        const next = this.createMountState(mount);
        if (!next) return false;
        this.activeMount = next;
        this.syncMountDurability();
        return { kind: 'switch', entryBoostScale: 0.7, text: '换乘雪怪!' };
      }
      return false;
    }

    pickupMount(mount) {
      const config = this.mountConfig(mount.kind);
      if (!config) return false;
      const result = this.stackMount(mount);
      if (!result) return false;
      mount.collected = true;
      mount.collectTimer = MOUNT_PICKUP_LIFE;
      this.trickScore += Math.round(config.scoreBonus * (result.kind === 'passenger' ? 0.58 : 1));
      this.score = this.worldScore() + this.trickScore;
      this.speed = Math.min(
        TRICK_BOOST_MAX_SPEED + this.mountSpeedBonus(),
        this.speed + config.entryBoost * result.entryBoostScale
      );
      this.speedPulse = Math.min(1, this.speedPulse + 0.42);
      this.screenShake = Math.max(this.screenShake, 0.07);
      this.emitSnowBurst(mount.worldX + mount.width * 0.5, this.terrainY(mount.worldX) - 8, 14, 1.08);
      this.emitFloatingText(
        result.text,
        mount.worldX + mount.width * 0.5,
        this.terrainY(mount.worldX) - mount.height - 20,
        '#d9fff7'
      );
      return true;
    }

    damageMount({ reason = 'obstacle', obstacle = null } = {}) {
      if (!this.activeMount) return false;
      const mount = this.activeMount;
      mount.flashTimer = 0.35;
      this.screenShake = Math.max(this.screenShake, 0.12);
      this.speedPulse = Math.min(1, this.speedPulse + 0.22);
      const x = obstacle
        ? obstacle.worldX + obstacle.width * 0.5
        : this.player.x + this.player.width * 0.5;
      const y = obstacle
        ? this.terrainY(obstacle.worldX) - obstacle.height - 10
        : this.player.y + this.player.height * 0.58;
      const passengers = this.mountPassengers();
      let text = '';
      let remaining = true;
      if (passengers.length > 0) {
        const lost = passengers.pop();
        text = `${lost.label}掉队!`;
        this.activeMount.passengers = passengers;
      } else if (mount.kind === 'yeti' && mount.posture !== 'sliding') {
        mount.posture = 'sliding';
        text = '雪怪趴下滑行!';
      } else {
        text = `${mount.label}脱离!`;
        this.activeMount = null;
        remaining = false;
        this.speed = Math.min(this.speed, MAX_SKI_SPEED + 20);
      }
      if (this.activeMount) this.syncMountDurability();
      this.emitSnowBurst(x, y + 18, remaining ? 12 : 20, remaining ? 1.05 : 1.32);
      this.emitFloatingText(
        text,
        x,
        y,
        remaining ? '#d9fff7' : '#ffd3c4'
      );
      return true;
    }

    beginTumble(reason = 'stumble') {
      if (this.tumbleTimer > 0 || this.deathTimer > 0 || this.invincibleTimer > 0) return;
      this.activeMount = null;
      this.tumbleTimer = reason === 'snowbank'
        ? SNOWBANK_TUMBLE_SECONDS
        : reason === 'crevasse'
          ? CREVASSE_TUMBLE_SECONDS
          : reason === 'bad-landing'
            ? BAD_LANDING_TUMBLE_SECONDS
            : OBSTACLE_TUMBLE_SECONDS;
      this.boostTimer = 0;
      this.boostBreakCharges = 0;
      this.speed = Math.max(TUMBLE_RECOVERY_SPEED, this.speed * 0.58);
      this.playerState = PlayerState.TUMBLE;
      this.player.vy = -90;
      this.player.grounded = false;
      this.flipDirection = 0;
      this.physics.setGravity(1550);
      this.syncPhysicsFromPlayer();
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpBufferHeld = false;
<<<<<<< HEAD:src/ski-adventure-game.js
      this.jumpHeld = false;
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
=======
      this.landingCompressionTimer = 0;
      this.landingCompression = 0;
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      this.combo = 0;
      this.lastLanding = { kind: reason, flips: 0, combo: 0, bonus: 0 };
      this.landingMessageTimer = 1;
      this.screenShake = reason === 'snowbank' ? 0.14 : 0.24;
      this.emitSnowBurst(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.72, 18, 1.35);
      this.emitFloatingText(this.tumbleLabel(reason), this.player.x + this.player.width * 0.5, this.player.y - 12, '#ffd3c4');
      this.flipDirection = 0;
    }

    tumbleLabel(reason) {
      if (reason === 'snowbank') return '雪堆绊倒!';
      if (reason === 'crevasse') return '裂缝摔倒!';
      if (reason === 'obstacle') return '撞碎了!';
      return '失衡!';
    }

    hitObstacle(obstacle) {
      if (obstacle.kind === 'tree') return;
      if (this.hasBoostBreakCharge()) {
        this.consumeBoostOnObstacle(obstacle);
        return;
      }
      if (this.activeMount) {
        this.breakObstacle(obstacle, 'mount');
        this.damageMount({ reason: obstacle.kind, obstacle });
        return;
      }
      this.breakObstacle(obstacle, 'crash');
      this.beginTumble(obstacle.kind === 'snowbank'
        ? 'snowbank'
        : obstacle.kind === 'crevasse'
          ? 'crevasse'
          : 'obstacle');
    }

    consumeBoostOnObstacle(obstacle) {
      this.breakObstacle(obstacle, 'boost');
      this.boostBreakCharges = Math.max(0, this.boostBreakCharges - 1);
      this.boostTimer = 0;
      this.speedPulse = Math.min(1, this.speedPulse + 0.28);
      this.screenShake = Math.max(this.screenShake, 0.18);
      this.emitFloatingText(
        '破障!',
        obstacle.worldX + obstacle.width * 0.5,
        this.terrainY(obstacle.worldX) - obstacle.height - 16,
        '#fff4a8'
      );
    }

    breakObstacle(obstacle, reason = 'crash') {
      if (!obstacle || obstacle.broken) return false;
      obstacle.broken = true;
      obstacle.breakTimer = OBSTACLE_BREAK_LIFE;
      obstacle.breakReason = reason;
      const x = obstacle.worldX + obstacle.width * 0.5;
      const y = this.terrainY(obstacle.worldX) - obstacle.height * 0.52;
      this.emitObstacleBreak(x, y, obstacle.kind, reason);
      return true;
    }

    beginDeath() {
      if (this.deathTimer > 0 || this.invincibleTimer > 0) return;
      this.deathTimer = 1.15;
      this.deathCount += 1;
      this.playerState = PlayerState.HIT;
      this.player.vy = -180;
      this.player.grounded = false;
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
      this.jumpHeld = false;
      this.jumpHoldTimer = 0;
      this.spaceFlipActive = false;
      this.screenShake = 0.3;
      this.activeMount = null;
      this.emitImpact(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.5);
      this.emitFloatingText('撞击!', this.player.x + this.player.width * 0.5, this.player.y - 12, '#ffd0c0');
      this.onPlayerDeath({
        score: this.score,
        distance: this.distance,
        deathCount: this.deathCount
      });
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
      const kind = roll > 0.76
        ? 'tree'
        : roll > 0.52
          ? 'snowbank'
          : roll > 0.3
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
      const reactionTime = 1.25 + this.random() * 1.05;
      this.nextObstacleX += Math.max(430, this.speed * reactionTime);
    }

    spawnMount() {
      const roll = this.random();
      const kind = roll > 0.84
        ? 'snowmobile'
        : roll > 0.52
          ? 'yeti'
          : 'penguin';
      const variant = Math.floor(this.random() * 6);
      const size = this.mountSize(kind, variant);
      const offset = 80 + this.random() * 190;
      const worldX = this.nextMountX + offset;
      this.mounts.push({
        id: ++this.mountSerial,
        kind,
        variant,
        worldX,
        width: size.width,
        height: size.height
      });
      this.nextMountX = worldX + 1450 + this.random() * 1500;
    }

    obstacleSize(kind, variant = 0) {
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

    mountSize(kind, variant = 0) {
      const config = this.mountConfig(kind) || MOUNT_TYPES.penguin;
      const wobble = Number(variant) % 2 === 0 ? 0 : 4;
      return {
        width: config.width + wobble,
        height: config.height + (Number(variant) % 3 === 2 ? 4 : 0)
      };
    }

    updateFeedback(dt) {
      this.screenShake = Math.max(0, this.screenShake - dt);
      this.landingCompressionTimer = Math.max(0, this.landingCompressionTimer - dt);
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
      const colors = kind === 'snowbank'
        ? ['#ffffff', '#d9f7ff', '#aedbec']
        : kind === 'crevasse'
          ? ['#dff7ff', '#7bc6e8', '#245278']
          : ['#d9e0e4', '#758896', '#4e5b63'];
      const count = reason === 'boost' ? 26 : reason === 'mount' ? 22 : 20;
      const force = reason === 'boost' ? 1.35 : reason === 'mount' ? 1.18 : 1;
      for (let index = 0; index < count; index += 1) {
        const angle = -Math.PI + (Math.PI * 1.8 * index) / Math.max(1, count - 1);
        const speed = (85 + (index % 7) * 18) * force;
        this.feedbackParticles.push({
          x,
          y,
          vx: Math.cos(angle) * speed - this.speed * 0.08,
          vy: Math.sin(angle) * speed - 30,
          radius: 2.3 + (index % 4),
          color: colors[index % colors.length],
          age: 0,
          life: reason === 'boost' ? 0.62 : reason === 'mount' ? 0.56 : 0.5,
          gravity: 210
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
      const snow = ctx.createLinearGradient(0, area.y + area.height * 0.34, 0, area.y + area.height);
      snow.addColorStop(0, 'rgba(250, 254, 255, 0.96)');
      snow.addColorStop(0.45, 'rgba(228, 246, 252, 0.93)');
      snow.addColorStop(1, 'rgba(198, 229, 240, 0.9)');
      ctx.fillStyle = snow;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(103, 174, 205, 0.52)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.save();
      ctx.strokeStyle = 'rgba(116, 176, 200, 0.18)';
      ctx.lineWidth = 1.4;
      const offset = (this.distance * 0.18) % 180;
      for (let x = area.x - offset; x < area.x + area.width + 180; x += 180) {
        const y = this.terrainY(x + 26) + 18 + ((Math.floor(x / 180) % 3) * 10);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 38, y - 5, x + 86, y + 1);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawSkyDetails(ctx, area) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
      const cloudOffset = (this.distance * 0.012) % 340;
      for (let x = area.x - cloudOffset - 120; x < area.x + area.width + 220; x += 340) {
        const y = area.y + area.height * (0.12 + ((Math.floor(x / 340) % 3) * 0.035));
        ctx.beginPath();
        ctx.roundRect(x, y, 104, 7, 4);
        ctx.roundRect(x + 34, y + 10, 148, 6, 3);
        ctx.fill();
      }
      const ridge = area.y + area.height * 0.48;
      ctx.fillStyle = 'rgba(246, 252, 255, 0.58)';
      ctx.beginPath();
      ctx.moveTo(area.x, ridge + 34);
      for (let x = area.x; x <= area.x + area.width + 80; x += 80) {
        ctx.lineTo(x, ridge + Math.sin((x + this.seed) / 210) * 11);
      }
      ctx.lineTo(area.x + area.width, area.y + area.height);
      ctx.lineTo(area.x, area.y + area.height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawMountains(ctx, area) {
      const phase = (this.seed % 613) / 613 * Math.PI * 2;
      const drawLayer = ({ baseRatio, height, period, parallax, color, capColor }) => {
        const offset = (this.distance * parallax) % period;
        ctx.save();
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
        ctx.strokeStyle = capColor;
        ctx.lineWidth = 3;
        ctx.globalAlpha = 0.46;
        for (let x = area.x - period; x <= area.x + area.width + period; x += period / 2) {
          const shiftedX = x - offset;
          const peakX = shiftedX + period * 0.25;
          const peakY = area.y + area.height * baseRatio - height -
            Math.sin((x / period) * Math.PI * 2 + phase) * height * 0.18;
          ctx.beginPath();
          ctx.moveTo(peakX - period * 0.06, peakY + height * 0.22);
          ctx.lineTo(peakX, peakY + 4);
          ctx.lineTo(peakX + period * 0.07, peakY + height * 0.2);
          ctx.stroke();
        }
        ctx.restore();
      };

      drawLayer({
        baseRatio: 0.5,
        height: area.height * 0.19,
        period: 560,
        parallax: 0.008,
        color: 'rgba(84, 124, 151, 0.2)',
        capColor: 'rgba(255, 255, 255, 0.72)'
      });
      drawLayer({
        baseRatio: 0.58,
        height: area.height * 0.13,
        period: 410,
        parallax: 0.018,
        color: 'rgba(142, 181, 197, 0.2)',
        capColor: 'rgba(255, 255, 255, 0.62)'
      });

      ctx.save();
      const forestY = area.y + area.height * 0.56;
      const offset = (this.distance * 0.035) % 96;
      for (let x = area.x - offset - 60; x < area.x + area.width + 120; x += 48) {
        const treeHeight = 26 + ((Math.floor((x + this.seed) / 48) % 4) * 7);
        ctx.fillStyle = 'rgba(56, 105, 103, 0.25)';
        ctx.beginPath();
        ctx.moveTo(x, forestY - treeHeight);
        ctx.lineTo(x - 14, forestY + 5);
        ctx.lineTo(x + 14, forestY + 5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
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
      sky.addColorStop(0, 'rgba(139, 194, 218, 0.24)');
      sky.addColorStop(0.52, 'rgba(209, 234, 241, 0.16)');
      sky.addColorStop(1, 'rgba(248, 252, 255, 0.08)');
      ctx.fillStyle = sky;
      ctx.fillRect(area.x, area.y, area.width, area.height);
      this.drawSkyDetails(ctx, area);
      this.drawMountains(ctx, area);
      this.drawSpeedLines(ctx, area);
      this.drawSceneFeatures(ctx, area);
      this.drawTerrain(ctx, area);

      for (const obstacle of this.obstacles) {
        const x = obstacle.worldX;
        if (x < area.x - 80 || x > area.x + area.width + 80) continue;
        const ground = this.terrainY(obstacle.worldX);
        const slope = this.terrainSlope(obstacle.worldX);
        this.drawObstacle(ctx, obstacle, x, ground, slope);
      }
<<<<<<< HEAD:src/ski-adventure-game.js
      for (const mount of this.mounts) {
        const x = mount.worldX;
        if (x < area.x - 90 || x > area.x + area.width + 90) continue;
        const ground = this.terrainY(mount.worldX);
        const slope = this.terrainSlope(mount.worldX);
        this.drawMountPickup(ctx, mount, x, ground, slope);
      }
      this.drawFeedback(ctx);

      ctx.save();
      ctx.translate(
        this.player.x + this.player.width / 2,
        this.player.y + this.player.height / 2
      );
      ctx.rotate(this.playerState === PlayerState.HIT
        ? this.player.rotation + 0.8
        : this.player.rotation);
      if (this.invincibleTimer > 0 && this.deathTimer === 0) {
        ctx.globalAlpha = Math.floor(this.invincibleTimer * 10) % 2 === 0 ? 0.38 : 1;
      }
      if (this.boostTimer > 0) this.drawBoostTrail(ctx);
      if (this.activeMount) this.drawActiveMount(ctx);
      else this.drawSkiBoard(ctx);
      ctx.imageSmoothingEnabled = false;
=======
      drawTransientFeedback(ctx, this.feedbackParticles, this.floatingTexts, {
        minRadiusScale: 0.55
      });

>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      const image = this.resolvePose(
        playerState,
        basePoseForPlayerState(playerState)
      );
<<<<<<< HEAD:src/ski-adventure-game.js
      if (image?.naturalWidth || image?.width) {
        const riderYOffset = this.activeMount ? -this.activeMountStats().riderYOffset : 0;
        ctx.drawImage(
          image,
          -this.player.width / 2,
          -this.player.height / 2 + riderYOffset,
          this.player.width,
          this.player.height
        );
      }
      ctx.restore();

      ctx.fillStyle = 'rgba(20, 42, 58, 0.82)';
      ctx.fillRect(area.x + 18, area.y + 18, 360, 70);
      ctx.fillStyle = '#effbff';
      ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(
        `滑雪大冒险 · ${Math.floor(this.distance)}m · ${this.score}`,
        area.x + 32,
        area.y + 48
      );
      ctx.font = '13px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(this.statusMessage(), area.x + 32, area.y + 72);
=======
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
        beforeImage: (actorContext) => drawSkiBoard(actorContext, {
          playerWidth: player.width,
          playerHeight: player.height
        })
      });

      const message = deathTimer > 0
        ? '撞到岩石 · 正在复活…'
        : invincibleTimer > 0
          ? `复活无敌 ${invincibleTimer.toFixed(1)} 秒`
          : '空格跳跃 · A 后翻 · D 前翻 · Esc 退出';
      drawGameHud(ctx, area, {
        width: 250,
        height: 70,
        background: 'rgba(20, 42, 58, 0.82)',
        color: '#effbff',
        title: `滑雪大冒险 · ${Math.floor(this.distance)}m · ${this.score}`,
        message
      });
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
      if (this.landingMessageTimer > 0 && this.lastLanding) {
        ctx.font = 'bold 17px "Microsoft YaHei UI", sans-serif';
        ctx.fillStyle = this.lastLanding.kind === 'perfect'
          ? '#fff4a8'
          : this.lastLanding.kind === 'safe'
            ? '#d9fff7'
            : '#ffd3c4';
        ctx.fillText(this.landingLabel(), area.x + 32, area.y + 98);
      }
      ctx.restore();
    }

    statusMessage() {
      if (this.deathTimer > 0) return '撞到岩石 · 正在复活…';
      if (this.tumbleTimer > 0) return `摔倒爬起 ${this.tumbleTimer.toFixed(1)} 秒`;
      if (this.hasBoostBreakCharge()) return `破障加速 ${this.boostTimer.toFixed(1)} 秒 · 可撞碎1个障碍`;
      if (this.activeMount) {
        const hint = this.isStandingYeti() ? ' · 只能跳' : '';
        return `${this.mountStackLabel()} · 搭载 ${this.mountLifeCount()}/${this.activeMount.maxDurability}${hint}`;
      }
      if (this.invincibleTimer > 0) return `复活无敌 ${this.invincibleTimer.toFixed(1)} 秒`;
      return '空格短按跳跃 · 长按后翻 · Esc 退出';
    }

    landingLabel() {
      if (!this.lastLanding) return '';
      if (this.lastLanding.kind === 'perfect') return `完美落地 +${this.lastLanding.bonus}`;
      if (this.lastLanding.kind === 'safe') return `安全落地 +${this.lastLanding.bonus}`;
      if (this.lastLanding.kind === 'snowbank') return '雪堆绊倒';
      if (this.lastLanding.kind === 'crevasse') return '裂缝摔倒';
      if (this.lastLanding.kind === 'obstacle') return '撞碎障碍 · 正在爬起';
      if (this.lastLanding.kind === 'mount-save') return '坐骑救场!';
      return '落地失衡';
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

    drawBoostTrail(ctx) {
      ctx.save();
      const breakReady = this.hasBoostBreakCharge();
      const pulse = 0.62 + Math.sin(this.elapsed * 18) * 0.16;
      ctx.translate(-5, 31);
      ctx.rotate(0.04);
      const gradient = ctx.createLinearGradient(-52, 0, 36, 0);
      gradient.addColorStop(0, 'rgba(255, 244, 168, 0)');
      gradient.addColorStop(0.38, breakReady ? 'rgba(255, 244, 168, 0.42)' : 'rgba(217, 255, 247, 0.32)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0.12)');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 3;
      for (let index = 0; index < 3; index += 1) {
        ctx.globalAlpha = 0.45 + pulse * 0.18 - index * 0.08;
        ctx.beginPath();
        ctx.moveTo(-54 - index * 9, -8 + index * 7);
        ctx.quadraticCurveTo(-20, -13 + index * 5, 32, -3 + index * 4);
        ctx.stroke();
      }
      ctx.globalAlpha = breakReady ? 0.84 : 0.56;
      ctx.fillStyle = breakReady ? '#fff4a8' : '#d9fff7';
      ctx.beginPath();
      ctx.arc(34, -5, breakReady ? 3 : 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawActiveMount(ctx) {
      if (!this.activeMount) return;
      const stats = this.activeMountStats();
      ctx.save();
      const flash = this.activeMount.flashTimer > 0 &&
        Math.floor(this.activeMount.flashTimer * 30) % 2 === 0;
      ctx.globalAlpha = flash ? 0.46 : 1;
      ctx.translate(1, 32);
      ctx.rotate(0.04 + Math.sin(this.elapsed * 12) * 0.025);
      this.drawMountBody(ctx, this.activeMount.kind, this.activeMount.variant, stats.width, stats.height, {
        ridden: true,
        posture: this.activeMount.posture
      });
      this.drawMountedPassengers(ctx, stats);
      ctx.restore();
    }

    drawMountPickup(ctx, mount, x, ground, slope = 0) {
      ctx.save();
      ctx.translate(x + mount.width * 0.5, ground + 1);
      ctx.rotate(slope);
      if (mount.collected) {
        const ratio = clamp(Number(mount.collectTimer || 0) / MOUNT_PICKUP_LIFE, 0, 1);
        ctx.globalAlpha = ratio;
        ctx.translate(0, -(1 - ratio) * 28);
        ctx.scale(0.8 + ratio * 0.2, 0.8 + ratio * 0.2);
      } else {
        ctx.translate(0, Math.sin(this.elapsed * 5 + mount.id) * 2);
      }
      this.drawMountBody(ctx, mount.kind, mount.variant, mount.width, mount.height, {
        ridden: false,
        posture: mount.kind === 'yeti' ? 'standing' : 'riding'
      });
      ctx.restore();
    }

    drawMountedPassengers(ctx, stats) {
      const passengers = this.mountPassengers();
      if (passengers.length === 0) return;
      const slots = this.activeMount.kind === 'snowmobile'
        ? [
            { x: -22, y: -stats.height * 0.78, scale: 0.58 },
            { x: 18, y: -stats.height * 0.82, scale: 0.56 }
          ]
        : [
            { x: 8, y: -stats.height * 0.78, scale: 0.58 }
          ];
      passengers.forEach((passenger, index) => {
        const slot = slots[Math.min(index, slots.length - 1)];
        ctx.save();
        const flash = passenger.flashTimer > 0 &&
          Math.floor(passenger.flashTimer * 30) % 2 === 0;
        ctx.globalAlpha *= flash ? 0.5 : 1;
        ctx.translate(slot.x, slot.y + Math.sin(this.elapsed * 10 + index) * 1.2);
        ctx.scale(slot.scale, slot.scale);
        this.drawMountBody(ctx, passenger.kind, passenger.variant, MOUNT_TYPES[passenger.kind].width, MOUNT_TYPES[passenger.kind].height, {
          ridden: true,
          posture: passenger.kind === 'yeti' ? 'sitting' : 'passenger'
        });
        ctx.restore();
      });
    }

    drawMountBody(ctx, kind, variant, width, height, { ridden = false, posture = 'riding' } = {}) {
      const left = -width * 0.5;
      if (kind === 'snowmobile') {
        const railY = -height * 0.18;
        ctx.strokeStyle = '#7e4a2f';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(left + 8, railY);
        ctx.bezierCurveTo(left + width * 0.3, railY + 9, left + width * 0.72, railY + 8, left + width + 12, railY - 3);
        ctx.stroke();
        ctx.strokeStyle = '#d9f6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(left + 12, railY + 4);
        ctx.bezierCurveTo(left + width * 0.35, railY + 12, left + width * 0.76, railY + 10, left + width + 8, railY + 1);
        ctx.stroke();
        ctx.lineCap = 'butt';
        const body = ctx.createLinearGradient(0, -height, 0, 0);
        body.addColorStop(0, '#f05a42');
        body.addColorStop(1, '#9f2f31');
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.roundRect(left + 5, -height * 0.86, width - 10, height * 0.5, 12);
        ctx.fill();
        ctx.fillStyle = '#ffdca8';
        ctx.beginPath();
        ctx.roundRect(left + width * 0.26, -height * 0.78, width * 0.34, height * 0.16, 6);
        ctx.fill();
        ctx.fillStyle = '#2f6372';
        ctx.beginPath();
        ctx.moveTo(left + width * 0.58, -height * 0.86);
        ctx.lineTo(left + width * 0.74, -height * 1.18);
        ctx.lineTo(left + width * 0.84, -height * 0.77);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#24343d';
        ctx.beginPath();
        ctx.roundRect(left + 13, -height * 0.39, width - 26, height * 0.18, 7);
        ctx.fill();
        ctx.strokeStyle = '#573827';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(left + width * 0.76, -height * 0.4);
        ctx.lineTo(left + width + 12, -height * 0.24);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 236, 190, 0.86)';
        ctx.beginPath();
        ctx.roundRect(left + 12, -height * 0.72, width * 0.24, 5, 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(80, 29, 27, 0.22)';
        ctx.beginPath();
        ctx.roundRect(left + 18, -height * 0.53, width - 34, 5, 2);
        ctx.fill();
        return;
      }

      if (kind === 'yeti') {
        if (posture === 'sliding') {
          const body = ctx.createLinearGradient(0, -height, 0, 0);
          body.addColorStop(0, '#ffffff');
          body.addColorStop(1, '#cfe8f0');
          ctx.fillStyle = body;
          ctx.beginPath();
          ctx.ellipse(0, -height * 0.38, width * 0.5, height * 0.28, -0.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#eefaff';
          ctx.beginPath();
          ctx.ellipse(width * 0.27, -height * 0.48, width * 0.22, height * 0.22, -0.06, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#506c78';
          ctx.beginPath();
          ctx.roundRect(width * 0.19, -height * 0.54, width * 0.2, height * 0.12, 5);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(width * 0.25, -height * 0.49, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#8ec8da';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(left + 10, -5);
          ctx.quadraticCurveTo(0, 2, left + width - 10, -3);
          ctx.stroke();
          ctx.fillStyle = 'rgba(96, 145, 161, 0.28)';
          ctx.beginPath();
          ctx.roundRect(left + 16, -height * 0.24, width - 30, 5, 2);
          ctx.fill();
          return;
        }
        if (posture === 'sitting') {
          ctx.fillStyle = '#f7fcff';
          ctx.beginPath();
          ctx.ellipse(0, -height * 0.42, width * 0.34, height * 0.34, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#d5ecf5';
          ctx.beginPath();
          ctx.ellipse(-width * 0.23, -height * 0.3, width * 0.12, height * 0.2, -0.45, 0, Math.PI * 2);
          ctx.ellipse(width * 0.23, -height * 0.3, width * 0.12, height * 0.2, 0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#4f6a76';
          ctx.beginPath();
          ctx.roundRect(-width * 0.16, -height * 0.54, width * 0.32, height * 0.15, 6);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(-width * 0.06, -height * 0.48, 2, 0, Math.PI * 2);
          ctx.arc(width * 0.06, -height * 0.48, 2, 0, Math.PI * 2);
          ctx.fill();
          return;
        }
        const body = ctx.createLinearGradient(0, -height, 0, 0);
        body.addColorStop(0, '#ffffff');
        body.addColorStop(1, '#d5edf5');
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.ellipse(0, -height * 0.46, width * 0.36, height * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#effbff';
        ctx.beginPath();
        ctx.ellipse(0, -height * 0.88, width * 0.27, height * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c8e2ec';
        ctx.beginPath();
        ctx.ellipse(left + width * 0.18, -height * 0.5, width * 0.13, height * 0.22, -0.4, 0, Math.PI * 2);
        ctx.ellipse(left + width * 0.82, -height * 0.5, width * 0.13, height * 0.22, 0.4, 0, Math.PI * 2);
        ctx.ellipse(-width * 0.16, -height * 0.08, width * 0.16, height * 0.08, 0, 0, Math.PI * 2);
        ctx.ellipse(width * 0.16, -height * 0.08, width * 0.16, height * 0.08, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4d6876';
        ctx.beginPath();
        ctx.roundRect(-width * 0.16, -height * 0.94, width * 0.32, height * 0.12, 6);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(-width * 0.06, -height * 0.89, 2.1, 0, Math.PI * 2);
        ctx.arc(width * 0.06, -height * 0.89, 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#8ec8da';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(left + 14, -4);
        ctx.quadraticCurveTo(0, 4, left + width - 14, -4);
        ctx.stroke();
        return;
      }

      const body = ctx.createLinearGradient(0, -height, 0, 0);
      body.addColorStop(0, '#3fb6cc');
      body.addColorStop(1, '#1e6f91');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(0, -height * 0.46, width * 0.38, height * 0.36, -0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5fbff';
      ctx.beginPath();
      ctx.ellipse(width * 0.04, -height * 0.43, width * 0.22, height * 0.25, -0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d74b47';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-width * 0.18, -height * 0.3);
      ctx.quadraticCurveTo(width * 0.02, -height * 0.22, width * 0.25, -height * 0.32);
      ctx.stroke();
      ctx.fillStyle = '#f0a633';
      ctx.beginPath();
      ctx.moveTo(width * 0.24, -height * 0.56);
      ctx.lineTo(width * 0.42, -height * 0.5);
      ctx.lineTo(width * 0.24, -height * 0.44);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#173947';
      ctx.beginPath();
      ctx.arc(width * 0.16, -height * 0.58, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(width * 0.155, -height * 0.59, 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f0a633';
      ctx.lineWidth = 3;
      ctx.beginPath();
      const footSpread = ridden ? 0.2 : 0.26 + (variant % 2) * 0.03;
      ctx.moveTo(-width * footSpread, -6);
      ctx.lineTo(-width * 0.36, -2);
      ctx.moveTo(width * 0.12, -6);
      ctx.lineTo(width * 0.32, -2);
      ctx.stroke();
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
      if (obstacle.broken) {
        const ratio = clamp(Number(obstacle.breakTimer || 0) / OBSTACLE_BREAK_LIFE, 0, 1);
        ctx.globalAlpha = ratio;
        ctx.translate((variant % 2 === 0 ? -1 : 1) * (1 - ratio) * 15, -(1 - ratio) * 20);
        ctx.rotate((variant % 2 === 0 ? -1 : 1) * (1 - ratio) * 0.34);
      }
      const left = -width * 0.5;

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

<<<<<<< HEAD:src/ski-adventure-game.js
    publicPose() {
      const centerX = this.player.x + this.player.width / 2;
      const centerY = this.player.y + this.player.height / 2;
      return {
        scenePose: this.playerState,
        basePose: basePoseForPlayerState(this.playerState),
        transform: {
          x: centerX,
          y: centerY,
          vx: this.speed,
          vy: this.player.vy,
          rotation: this.playerState === PlayerState.HIT
            ? this.player.rotation + 0.8
            : this.player.rotation,
          direction: 1,
          width: this.player.width,
          height: this.player.height,
          opacity: this.invincibleTimer > 0 &&
            Math.floor(this.invincibleTimer * 10) % 2 === 0
            ? 0.38
            : 1
        },
        sceneWorld: {
          x: centerX,
          y: centerY,
          vx: this.speed,
          vy: this.player.vy,
          distance: this.distance
        },
        collider: {
          radiusX: (this.player.width - 18) / 2,
          radiusY: (this.player.height - 12) / 2,
          offsetX: 0,
          offsetY: 2
        }
      };
    }

=======
>>>>>>> ac261927a5b355faf2f72cc5c729f6bf9ab7c52c:src/game/ski-adventure.js
    exportSceneState() {
      return {
        version: 2,
        sceneTick: this.sceneTick,
        gameState: this.state,
        elapsed: this.elapsed,
        distance: this.distance,
        score: this.score,
        speed: this.speed,
        nextObstacleX: this.nextObstacleX,
        obstacleSerial: this.obstacleSerial,
        nextMountX: this.nextMountX,
        mountSerial: this.mountSerial,
        randomState: this.random.getState(),
        obstacles: this.obstacles.map((obstacle) => ({ ...obstacle })),
        mounts: this.mounts.map((mount) => ({ ...mount }))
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
        'lastAirRotation', 'completedFlips', 'combo', 'trickScore',
        'landingCompressionTimer', 'landingCompression'
      ]) {
        this[key] = Number(state[key]) || 0;
      }
      this.trickInputUsed = Boolean(state.trickInputUsed);
      this.jumpBufferHeld = Boolean(state.jumpBufferHeld);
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
      if (!snapshot || ![1, 2].includes(snapshot.version) ||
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
      if (snapshot.version >= 2 &&
          (!Number.isFinite(snapshot.nextMountX) ||
            snapshot.nextMountX < snapshot.distance - 1000 ||
            !Number.isInteger(snapshot.mountSerial) ||
            snapshot.mountSerial < 0 ||
            !Array.isArray(snapshot.mounts) ||
            snapshot.mounts.length > 48)) return false;
      const obstacles = [];
      for (const obstacle of snapshot.obstacles) {
        if (!obstacle ||
            !Number.isInteger(obstacle.id) ||
            !['tree', 'rock', 'snowbank', 'crevasse'].includes(obstacle.kind) ||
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
            obstacle.height > 240 ||
            (obstacle.broken !== undefined && typeof obstacle.broken !== 'boolean') ||
            (obstacle.breakTimer !== undefined &&
              (!Number.isFinite(Number(obstacle.breakTimer)) ||
                Number(obstacle.breakTimer) < 0 ||
                Number(obstacle.breakTimer) > OBSTACLE_BREAK_LIFE))) return false;
        obstacles.push({ ...obstacle });
      }
      const mounts = [];
      if (snapshot.version >= 2) {
        for (const mount of snapshot.mounts) {
          if (!mount ||
              !Number.isInteger(mount.id) ||
              !MOUNT_KINDS.includes(mount.kind) ||
              (mount.variant !== undefined &&
                (!Number.isInteger(Number(mount.variant)) ||
                  Number(mount.variant) < 0 ||
                  Number(mount.variant) > 8)) ||
              !Number.isFinite(mount.worldX) ||
              mount.worldX < snapshot.distance - 1000 ||
              mount.worldX > snapshot.distance + 100000 ||
              !Number.isFinite(mount.width) ||
              mount.width <= 0 ||
              mount.width > 140 ||
              !Number.isFinite(mount.height) ||
              mount.height <= 0 ||
              mount.height > 100 ||
              (mount.collected !== undefined && typeof mount.collected !== 'boolean') ||
              (mount.collectTimer !== undefined &&
                (!Number.isFinite(Number(mount.collectTimer)) ||
                  Number(mount.collectTimer) < 0 ||
                  Number(mount.collectTimer) > MOUNT_PICKUP_LIFE))) return false;
          mounts.push({ ...mount });
        }
      }
      const wasFresh = this.sceneTick === 0 && this.elapsed === 0;
      this.sceneTick = snapshot.sceneTick;
      this.state = snapshot.gameState;
      this.elapsed = snapshot.elapsed;
      this.distance = snapshot.distance;
      this.speed = snapshot.speed;
      this.nextObstacleX = snapshot.nextObstacleX;
      this.obstacleSerial = snapshot.obstacleSerial;
      this.obstacles = obstacles;
      this.nextMountX = snapshot.version >= 2
        ? snapshot.nextMountX
        : MOUNT_SPAWN_START_X + this.seed % 360;
      this.mountSerial = snapshot.version >= 2 ? snapshot.mountSerial : 0;
      this.mounts = mounts;
      this.random.setState(snapshot.randomState);
      this.score = this.worldScore() + this.trickScore;
      this.accumulator = 0;
      if (wasFresh) {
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
        boostTimer: this.boostTimer,
        boostBreakCharges: this.boostBreakCharges,
        nextObstacleX: this.nextObstacleX,
        deathTimer: this.deathTimer,
        tumbleTimer: this.tumbleTimer,
        invincibleTimer: this.invincibleTimer,
        deathCount: this.deathCount,
        combo: this.combo,
        trickScore: this.trickScore,
        completedFlips: this.completedFlips,
        lastLanding: this.lastLanding && { ...this.lastLanding },
        speedPulse: this.speedPulse,
        cameraZoom: this.cameraZoom,
        activeMount: this.activeMount && {
          ...this.activeMount,
          passengers: this.mountPassengers().map((passenger) => ({ ...passenger }))
        },
        nextMountX: this.nextMountX,
        mountSerial: this.mountSerial,
        jumpBufferTimer: this.jumpBufferTimer,
        coyoteTimer: this.coyoteTimer,
        player: { ...this.player },
        obstacles: this.obstacles.map((obstacle) => ({ ...obstacle })),
        mounts: this.mounts.map((mount) => ({ ...mount }))
      };
    }
  }

  return {
    GameState,
    PlayerState,
    SkiAdventureGame,
    drawSkiBoard,
    seededRandom,
    terrainNoise,
    DOWNHILL_GRADE,
    SKI_SPEED,
    TERRAIN_BASE_RATIO
  };
});
