(function exposeRunnerGame(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetRunnerGame = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const GameState = Object.freeze({
    READY: 'ready',
    PLAYING: 'playing',
    GAME_OVER: 'game-over'
  });

  const PlayerState = Object.freeze({
    RUN: 'runner-run',
    DUCK: 'runner-duck',
    JUMP_RISE: 'runner-jump-rise',
    JUMP_FALL: 'runner-jump-fall',
    LAND: 'runner-land',
    HIT: 'runner-hit'
  });
  const SPAWN_INVINCIBLE_SECONDS = 3;
  const RESPAWN_CAMERA_HOLD_SECONDS = 1;
  const RESPAWN_CAMERA_MOVE_SECONDS = 1;
  const HIT_RECOVERY_SECONDS =
    RESPAWN_CAMERA_HOLD_SECONDS + RESPAWN_CAMERA_MOVE_SECONDS;
  const STANDING_PLAYER = Object.freeze({ width: 62, height: 68 });
  const DUCKING_PLAYER = Object.freeze({ width: 78, height: 44 });
  const RUNNER_GRAVITY = 2200;
  const RUNNER_APEX_GRAVITY = 1450;
  const RUNNER_FALL_GRAVITY = 2500;
  const RUNNER_JUMP_SPEED = 840;
  const RUNNER_JUMP_CUT_SPEED = -360;
  const COYOTE_TIME = 0.08;
  const JUMP_BUFFER_TIME = 0.1;
  const LANDING_SQUASH_SECONDS = 0.12;
  const ACTOR_LANE_SPACING = 14;
  const RUNNER_CAMERA_SPEED = 300;
  const RUNNER_RIGHT_BOOST = 260;
  const RUNNER_LEFT_SPEED = 80;
  const RESPAWN_BEHIND_DISTANCE = 140;
  const SOLO_RESPAWN_BEHIND_DISTANCE = 64;
  const RUNNER_WORLD_GROUND_Y = 646;
  const RUNNER_CAMERA_BOTTOM_MARGIN = 74;
  const RUNNER_CULL_BEHIND = 180;
  const RUNNER_WORLD_GENERATOR_VERSION = 1;
  const RUNNER_CHUNK_WIDTH = 720;
  const RUNNER_CHUNK_EDGE_MARGIN = 120;
  const RUNNER_FIRST_OBSTACLE_CHUNK = 1;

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

  function mixSeed(seed, chunkIndex) {
    let value = (seed >>> 0) ^ Math.imul(chunkIndex >>> 0, 0x9E3779B1);
    value = Math.imul(value ^ value >>> 16, 0x7FEB352D);
    value = Math.imul(value ^ value >>> 15, 0x846CA68B);
    return (value ^ value >>> 16) >>> 0;
  }

  function runnerObstacleDimensions(type, variant = 0) {
    if (type === 'ptero') return { width: 64, height: variant === 2 ? 34 : 38 };
    if (type === 'rock') return { width: variant === 1 ? 50 : 42, height: variant === 2 ? 38 : 34 };
    return {
      width: variant === 2 ? 58 : variant === 1 ? 44 : 34,
      height: variant === 0 ? 68 : 58
    };
  }

  function runnerChunkObstacles(seed, chunkIndex) {
    if (!Number.isInteger(chunkIndex) || chunkIndex < RUNNER_FIRST_OBSTACLE_CHUNK) {
      return [];
    }
    const random = seededRandom(mixSeed(seed, chunkIndex));
    const roll = random();
    const type = chunkIndex >= 4 && roll > 0.64
      ? 'ptero'
      : roll > 0.32
        ? 'cactus'
        : 'rock';
    const variant = Math.floor(random() * 3);
    const dimensions = runnerObstacleDimensions(type, variant);
    const availableWidth = RUNNER_CHUNK_WIDTH -
      RUNNER_CHUNK_EDGE_MARGIN * 2 - dimensions.width;
    const x = chunkIndex * RUNNER_CHUNK_WIDTH + RUNNER_CHUNK_EDGE_MARGIN +
      Math.round(random() * availableWidth);
    const yOffset = type === 'ptero' ? [50, 60, 92][variant] : 0;
    return [{
      id: chunkIndex,
      type,
      variant,
      x,
      y: RUNNER_WORLD_GROUND_Y - dimensions.height - yOffset,
      width: dimensions.width,
      height: dimensions.height,
      yOffset
    }];
  }

  function runnerObstaclesForRange(seed, minX, maxX) {
    const left = Number(minX);
    const right = Number(maxX);
    if (!Number.isFinite(left) || !Number.isFinite(right) || right < left) return [];
    const firstChunk = Math.max(
      RUNNER_FIRST_OBSTACLE_CHUNK,
      Math.floor((left - 64) / RUNNER_CHUNK_WIDTH)
    );
    const lastChunk = Math.floor(right / RUNNER_CHUNK_WIDTH);
    const obstacles = [];
    for (let chunkIndex = firstChunk; chunkIndex <= lastChunk; chunkIndex += 1) {
      for (const obstacle of runnerChunkObstacles(seed, chunkIndex)) {
        if (obstacle.x + obstacle.width >= left && obstacle.x <= right) {
          obstacles.push(obstacle);
        }
      }
    }
    return obstacles;
  }

  function basePoseForPlayerState(state) {
    const poses = {
      [PlayerState.RUN]: 'run',
      [PlayerState.DUCK]: 'run',
      [PlayerState.JUMP_RISE]: 'jump',
      [PlayerState.JUMP_FALL]: 'jump',
      [PlayerState.LAND]: 'run',
      [PlayerState.HIT]: 'hit'
    };
    return poses[state] || 'idle';
  }

  function playerVisualRotation(state, hitTimer = 0) {
    if (state !== PlayerState.HIT) return 0;
    return 0.55 + (HIT_RECOVERY_SECONDS - hitTimer) * 4.2;
  }

  class RunnerGame {
    constructor({
      seed,
      sessionId,
      viewport,
      sprite,
      resolvePose = () => sprite,
      onFinish = () => {},
      actorIndex = 0,
      resolveRespawnWorldX = () => null
    }) {
      this.seed = seed >>> 0;
      this.sessionId = sessionId;
      this.viewport = viewport;
      this.sprite = sprite;
      this.resolvePose = resolvePose;
      this.onFinish = onFinish;
      this.resolveRespawnWorldX = resolveRespawnWorldX;
      this.actorIndex = Math.max(0, Math.floor(Number(actorIndex) || 0));
      this.fixedStep = 1 / 120;
      this.accumulator = 0;
      this.sceneTick = 0;
      this.state = GameState.READY;
      this.playerState = PlayerState.RUN;
      this.elapsed = 0;
      this.score = 0;
      this.speed = RUNNER_CAMERA_SPEED;
      this.cameraOffset = 0;
      this.respawnCameraStartX = null;
      this.respawnCameraVelocity = 0;
      this.respawnOriginX = null;
      this.obstacles = [];
      this.hitTimer = 0;
      this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
      this.hitCount = 0;
      this.feedbackParticles = [];
      this.floatingTexts = [];
      this.screenShake = 0;
      this.jumpHeld = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = COYOTE_TIME;
      this.landingSquashTimer = 0;
      this.moveLeftHeld = false;
      this.moveRightHeld = false;
      this.obstacleCollisionsEnabled = true;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.player = {
        x: 140,
        y: 0,
        vx: 0,
        vy: 0,
        direction: 1,
        width: STANDING_PLAYER.width,
        height: STANDING_PLAYER.height,
        grounded: true,
        ducking: false
      };
      this.physics = new (loadGamePhysics().ArcadeBody)({
        gravity: RUNNER_GRAVITY,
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
        velocity: (player) => ({
          vx: this.state === GameState.PLAYING ? player.vx : 0,
          vy: player.vy
        }),
        direction: (player) => player.direction,
        rotation: () => 0,
        opacity: () => blinkOpacity(this.invincibleTimer),
        collider: (player) => ({
          radiusX: player.width / 2,
          radiusY: player.height / 2,
          offsetX: 0,
          offsetY: 0
        })
      });
      this.presentation = new (loadScenePresentation().SceneActorPresentation)({
        entity: () => this.player,
        state: () => ({
          player: this.player,
          playerState: this.playerState,
          hitTimer: this.hitTimer,
          invincibleTimer: this.invincibleTimer,
          landingSquashTimer: this.landingSquashTimer,
          respawnCameraStartX: this.respawnCameraStartX,
          respawnCameraVelocity: this.respawnCameraVelocity,
          respawnOriginX: this.respawnOriginX
        })
      });
    }

    rules() {
      return {
        version: 15,
        fixedHz: 120,
        worldGeneratorVersion: RUNNER_WORLD_GENERATOR_VERSION,
        chunkWidth: RUNNER_CHUNK_WIDTH,
        gravity: RUNNER_GRAVITY,
        jumpSpeed: RUNNER_JUMP_SPEED,
        coyoteTime: COYOTE_TIME,
        jumpBufferTime: JUMP_BUFFER_TIME,
        jumpCutSpeed: RUNNER_JUMP_CUT_SPEED,
        controls: ['jump', 'duck', 'move-left', 'move-right'],
        cameraSpeed: RUNNER_CAMERA_SPEED,
        rightBoost: RUNNER_RIGHT_BOOST,
        leftSpeed: RUNNER_LEFT_SPEED,
        respawnBehindDistance: RESPAWN_BEHIND_DISTANCE,
        soloRespawnBehindDistance: SOLO_RESPAWN_BEHIND_DISTANCE,
        respawnCameraHoldSeconds: RESPAWN_CAMERA_HOLD_SECONDS,
        respawnCameraMoveSeconds: RESPAWN_CAMERA_MOVE_SECONDS,
        obstacleTypes: ['cactus', 'rock', 'ptero']
      };
    }

    start() {
      this.state = GameState.READY;
      this.cameraOffset = 0;
      this.respawnCameraStartX = null;
      this.respawnCameraVelocity = 0;
      this.respawnOriginX = null;
      this.moveLeftHeld = false;
      this.moveRightHeld = false;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.resetPlayer();
      this.refreshObstacles();
    }

    stop() {}

    playerAnchorX() {
      return Math.max(0, (this.viewport().width - STANDING_PLAYER.width) / 2);
    }

    publicCamera() {
      const area = this.viewport();
      const view = this.presentation.view();
      if (view.actor) {
        const transition = this.respawnCameraTransition(view.state);
        return {
          x: transition?.x ??
            view.entity.x + view.entity.width / 2 - Math.max(1, area.width) / 2,
          y: this.groundY() - Math.max(1, area.height) + RUNNER_CAMERA_BOTTOM_MARGIN,
          vx: transition?.vx ?? view.entity.vx,
          vy: 0
        };
      }
      return {
        x: this.cameraWorldX(),
        y: this.groundY() - Math.max(1, area.height) + RUNNER_CAMERA_BOTTOM_MARGIN,
        vx: this.state === GameState.PLAYING ? this.cameraVelocityX() : 0,
        vy: 0
      };
    }

    cameraWorldX() {
      const transition = this.respawnCameraTransition();
      if (transition) return transition.x;
      const area = this.viewport();
      return this.player.x + this.player.width / 2 - Math.max(1, area.width) / 2;
    }

    cameraVelocityX() {
      return this.respawnCameraTransition()?.vx ?? this.player.vx;
    }

    respawnLeaderWorldX() {
      const value = this.resolveRespawnWorldX?.();
      if (value === null || value === undefined || value === '') return null;
      const worldX = Number(value);
      return Number.isFinite(worldX) ? worldX : null;
    }

    respawnCameraTransition(source = this) {
      if (!(source.hitTimer > 0) || !Number.isFinite(source.respawnCameraStartX)) {
        return null;
      }
      const elapsed = Math.max(0, HIT_RECOVERY_SECONDS - source.hitTimer);
      const startX = source.respawnCameraStartX;
      const startVelocity = Number.isFinite(source.respawnCameraVelocity)
        ? source.respawnCameraVelocity
        : 0;
      const stopDuration = Math.max(Number.EPSILON, RESPAWN_CAMERA_HOLD_SECONDS);
      if (elapsed <= stopDuration) {
        const progress = Math.max(0, Math.min(1, elapsed / stopDuration));
        return {
          x: startX + startVelocity * stopDuration *
            (progress - progress * progress / 2),
          vx: startVelocity * (1 - progress)
        };
      }
      const stoppedX = startX + startVelocity * stopDuration / 2;
      const respawnX = this.respawnWorldX(source);
      if (!Number.isFinite(respawnX)) return { x: stoppedX, vx: 0 };
      const moveDuration = Math.max(Number.EPSILON, RESPAWN_CAMERA_MOVE_SECONDS);
      const progress = Math.max(0, Math.min(1,
        (elapsed - stopDuration) / moveDuration
      ));
      const eased = progress * progress * (3 - 2 * progress);
      const targetX = respawnX - this.playerAnchorX();
      return {
        x: stoppedX + (targetX - stoppedX) * eased,
        vx: (targetX - stoppedX) * 6 * progress * (1 - progress) / moveDuration
      };
    }

    respawnWorldX(source = this) {
      const originX = Number.isFinite(source.respawnOriginX)
        ? source.respawnOriginX
        : source.player?.x ?? this.player.x;
      const leaderX = this.respawnLeaderWorldX();
      return Number.isFinite(leaderX)
        ? leaderX - RESPAWN_BEHIND_DISTANCE
        : originX - SOLO_RESPAWN_BEHIND_DISTANCE;
    }

    initializeLateJoin() {
      const leaderX = this.respawnLeaderWorldX();
      const spawnX = Number.isFinite(leaderX)
        ? Math.max(this.player.x, leaderX - RESPAWN_BEHIND_DISTANCE)
        : this.cameraWorldX() + this.playerAnchorX();
      this.player.x = spawnX;
      this.cameraOffset = spawnX - this.playerAnchorX() -
        this.elapsed * RUNNER_CAMERA_SPEED;
      this.respawnCameraStartX = null;
      this.respawnCameraVelocity = 0;
      this.respawnOriginX = null;
      this.resetPlayer({ preserveWorldX: true });
      this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
      this.refreshObstacles();
      return true;
    }

    updateRespawnCamera() {
      const respawnX = this.respawnWorldX();
      if (!Number.isFinite(respawnX)) return null;
      return respawnX;
    }

    viewBounds() {
      const area = this.viewport();
      const camera = this.publicCamera();
      return { x: camera.x, y: camera.y, width: area.width, height: area.height };
    }

    refreshObstacles() {
      const bounds = this.viewBounds();
      const minX = bounds.x - RUNNER_CULL_BEHIND;
      const maxX = bounds.x + bounds.width + RUNNER_CHUNK_WIDTH;
      this.obstacles = runnerObstaclesForRange(this.seed, minX, maxX);
      return this.obstacles;
    }

    resetPlayer({ preserveWorldX = false } = {}) {
      if (!preserveWorldX) {
        this.player.x = this.playerAnchorX() + actorLaneOffset(this.actorIndex);
      }
      this.player.width = STANDING_PLAYER.width;
      this.player.height = STANDING_PLAYER.height;
      this.player.y = this.groundY() - this.player.height;
      this.player.vx = this.state === GameState.PLAYING ? this.horizontalVelocity() : 0;
      this.player.vy = 0;
      this.syncDirectionFromVelocity();
      this.player.grounded = true;
      this.player.ducking = false;
      this.playerState = PlayerState.RUN;
      this.jumpHeld = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = COYOTE_TIME;
      this.syncPhysicsFromPlayer();
    }

    groundY() {
      return RUNNER_WORLD_GROUND_Y;
    }

    handleInput(input, context) {
      if (context.source === 'remote') return false;
      const grabAccepted = this.handleSceneGrabInput(input);
      if (grabAccepted !== null) return grabAccepted;
      if (input.control === 'move-left' || input.control === 'move-right') {
        if (input.phase !== 'start' && input.phase !== 'stop') return false;
        if (this.state === GameState.GAME_OVER) return false;
        if (this.state === GameState.READY) this.state = GameState.PLAYING;
        const held = input.phase === 'start';
        if (input.control === 'move-left') this.moveLeftHeld = held;
        else this.moveRightHeld = held;
        this.player.vx = this.horizontalVelocity();
        this.syncDirectionFromVelocity();
        return true;
      }
      if (input.control === 'duck') {
        if (input.phase !== 'start' && input.phase !== 'stop') return false;
        if (this.state === GameState.GAME_OVER) return false;
        if (this.state === GameState.READY) this.state = GameState.PLAYING;
        this.setDucking(input.phase === 'start');
        return true;
      }
      if (input.control !== 'jump') return false;
      if (input.phase === 'stop') {
        this.jumpHeld = false;
        this.jumpBufferTimer = 0;
        if (!this.player.grounded && this.player.vy < RUNNER_JUMP_CUT_SPEED) {
          this.player.vy = RUNNER_JUMP_CUT_SPEED;
          this.syncPhysicsFromPlayer();
        }
        return true;
      }
      if (input.phase !== 'trigger' && input.phase !== 'start') return false;
      if (this.state === GameState.GAME_OVER) {
        this.restart();
      }
      if (this.state === GameState.READY) this.state = GameState.PLAYING;
      this.jumpHeld = input.phase === 'start';
      if (!this.player.grounded && this.coyoteTimer <= 0) {
        this.jumpBufferTimer = JUMP_BUFFER_TIME;
        return true;
      }
      this.beginJump();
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
        this.player.vx = 0;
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
      this.state = GameState.PLAYING;
      this.sceneGrab = { grabId, x, y, anchorU, anchorV, elapsed: 0 };
      this.applySceneGrabPosition();
      return true;
    }

    applySceneGrabPosition(grab = this.sceneGrab) {
      if (!grab) return;
      this.player.x = grab.x - grab.anchorU * this.player.width;
      this.player.y = grab.y - grab.anchorV * this.player.height;
      this.player.vx = 0;
      this.player.vy = 0;
      this.player.grounded = false;
      this.player.ducking = false;
      this.hitTimer = 0;
      this.respawnCameraStartX = null;
      this.respawnCameraVelocity = 0;
      this.respawnOriginX = null;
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
      this.setDucking(false);
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.landingSquashTimer = 0;
      this.player.grounded = false;
      this.player.vy = -RUNNER_JUMP_SPEED;
      this.physics.setGravity(RUNNER_GRAVITY);
      this.physics.setVelocity(0, this.player.vy);
      this.playerState = PlayerState.JUMP_RISE;
      this.emitDust(this.player.x + this.player.width * 0.45, this.groundY() - 4, 7, '#f2d99a');
    }

    receive(event) {
      // Actor input is scheduled through queueAuthorityInput. Only discrete
      // authority-approved scene facts reach the generic scene event hook.
      return event.kind === 'scene.event';
    }

    restart() {
      this.state = GameState.READY;
      this.elapsed = 0;
      this.score = 0;
      this.speed = RUNNER_CAMERA_SPEED;
      this.cameraOffset = 0;
      this.respawnCameraStartX = null;
      this.respawnCameraVelocity = 0;
      this.respawnOriginX = null;
      this.obstacles = [];
      this.hitTimer = 0;
      this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
      this.hitCount = 0;
      this.feedbackParticles = [];
      this.floatingTexts = [];
      this.screenShake = 0;
      this.jumpHeld = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = COYOTE_TIME;
      this.landingSquashTimer = 0;
      this.scheduledAuthorityInputs = [];
      this.sceneGrab = null;
      this.releasedSceneGrab = null;
      this.resetPlayer();
      this.refreshObstacles();
    }

    horizontalVelocity() {
      if (this.moveLeftHeld && !this.moveRightHeld) return RUNNER_LEFT_SPEED;
      if (this.moveRightHeld && !this.moveLeftHeld) {
        return RUNNER_CAMERA_SPEED + RUNNER_RIGHT_BOOST;
      }
      return RUNNER_CAMERA_SPEED;
    }

    syncDirectionFromVelocity() {
      if (this.player.vx > 0) this.player.direction = 1;
      else if (this.player.vx < 0) this.player.direction = -1;
      return this.player.direction;
    }

    configureSimulation({ worldX, obstacleCollisions = true } = {}) {
      if (Number.isFinite(Number(worldX))) this.player.x = Number(worldX);
      this.obstacleCollisionsEnabled = obstacleCollisions !== false;
      this.state = GameState.PLAYING;
      this.invincibleTimer = 0;
      this.player.vx = this.horizontalVelocity();
      this.syncDirectionFromVelocity();
      this.syncPhysicsFromPlayer();
      this.refreshObstacles();
    }

    setDucking(value) {
      const ducking = Boolean(value) && this.player.grounded && this.hitTimer === 0;
      if (this.player.ducking === ducking) return;
      const footY = this.player.y + this.player.height;
      const centerX = this.player.x + this.player.width / 2;
      this.player.ducking = ducking;
      this.player.width = ducking ? DUCKING_PLAYER.width : STANDING_PLAYER.width;
      this.player.height = ducking ? DUCKING_PLAYER.height : STANDING_PLAYER.height;
      this.player.x = centerX - this.player.width / 2;
      this.player.y = footY - this.player.height;
      this.physics.setSize(this.player.width, this.player.height);
      if (this.player.grounded) {
        this.player.y = this.groundY() - this.player.height;
        this.playerState = ducking ? PlayerState.DUCK : PlayerState.RUN;
      }
      this.syncPhysicsFromPlayer();
    }

    syncPhysicsFromPlayer() {
      this.physics.setTopLeft(this.player.x, this.player.y);
      this.physics.setVelocity(0, this.player.vy);
    }

    syncPlayerFromPhysics() {
      const position = this.physics.topLeft();
      const velocity = this.physics.velocity();
      this.player.x = position.x;
      this.player.y = position.y;
      this.player.vy = velocity.vy;
    }

    update(dt) {
      this.accumulator = Math.min(0.25, this.accumulator + dt);
      while (this.accumulator >= this.fixedStep) {
        this.step(this.fixedStep);
        this.accumulator -= this.fixedStep;
      }
    }

    step(dt) {
      this.sceneTick += 1;
      this.drainAuthorityInputs();
      if (this.state !== GameState.PLAYING) return;
      if (this.releasedSceneGrab) {
        this.applySceneGrabPosition(this.releasedSceneGrab);
        return;
      }
      if (this.sceneGrab) {
        this.applySceneGrabPosition();
        return;
      }
      this.elapsed += dt;
      this.score = Math.floor(this.elapsed * 10);
      this.speed = RUNNER_CAMERA_SPEED;
      this.player.vx = this.horizontalVelocity();
      this.syncDirectionFromVelocity();
      this.updateFeedback(dt);
      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      }
      if (!this.player.grounded && this.coyoteTimer > 0) {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      }
      if (this.invincibleTimer > 0) {
        this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
      }

      let respawnedThisStep = false;
      if (this.hitTimer > 0) {
        this.hitTimer = Math.max(0, this.hitTimer - dt);
        this.physics.setGravity(1500);
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        const respawnX = this.updateRespawnCamera();
        if (this.hitTimer === 0) {
          this.physics.setGravity(RUNNER_GRAVITY);
          if (Number.isFinite(respawnX)) {
            this.player.x = respawnX;
            this.cameraOffset = respawnX - this.playerAnchorX() -
              this.elapsed * RUNNER_CAMERA_SPEED;
          }
          this.respawnCameraStartX = null;
          this.respawnCameraVelocity = 0;
          this.respawnOriginX = null;
          this.resetPlayer({ preserveWorldX: true });
          this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
          respawnedThisStep = true;
        }
      } else if (!this.player.grounded) {
        this.physics.setGravity(this.runnerAirGravity());
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        this.player.ducking = false;
        this.player.width = STANDING_PLAYER.width;
        this.player.height = STANDING_PLAYER.height;
        this.physics.setSize(this.player.width, this.player.height);
        this.playerState = this.player.vy < 0
          ? PlayerState.JUMP_RISE
          : PlayerState.JUMP_FALL;
        const groundTop = this.groundY() - this.player.height;
        if (this.player.y >= groundTop) {
          this.player.y = groundTop;
          this.player.vy = 0;
          this.player.grounded = true;
          this.coyoteTimer = COYOTE_TIME;
          this.landingSquashTimer = LANDING_SQUASH_SECONDS;
          this.syncPhysicsFromPlayer();
          this.playerState = PlayerState.LAND;
          this.emitDust(this.player.x + this.player.width * 0.5, this.groundY() - 3, 12, '#f4dfaa');
          this.emitFloatingText('落地!', this.player.x + this.player.width * 0.5, this.player.y - 10, '#fff2a8');
          if (this.jumpBufferTimer > 0) this.beginJump();
        }
      } else if (this.player.ducking) {
        this.playerState = PlayerState.DUCK;
        this.coyoteTimer = COYOTE_TIME;
      } else if (this.playerState === PlayerState.LAND) {
        this.playerState = PlayerState.RUN;
        this.coyoteTimer = COYOTE_TIME;
      } else {
        this.coyoteTimer = COYOTE_TIME;
      }

      if (!respawnedThisStep) this.player.x += this.player.vx * dt;
      this.syncPhysicsFromPlayer();
      this.refreshObstacles();

      if (!this.obstacleCollisionsEnabled ||
          this.hitTimer > 0 || this.invincibleTimer > 0) return;
      for (const obstacle of this.obstacles) {
        if (loadGamePhysics().rectanglesOverlap(this.player, obstacle, { inset: 7 })) {
          this.beginHit();
          break;
        }
      }
    }

    runnerAirGravity() {
      if (this.player.vy > 80) return RUNNER_FALL_GRAVITY;
      if (Math.abs(this.player.vy) < 140) return RUNNER_APEX_GRAVITY;
      return RUNNER_GRAVITY;
    }

    beginHit() {
      if (this.hitTimer > 0 || this.invincibleTimer > 0) return;
      const cameraStartX = this.cameraWorldX();
      const cameraStartVelocity = this.player.vx;
      this.hitTimer = HIT_RECOVERY_SECONDS;
      this.respawnOriginX = this.player.x;
      this.respawnCameraStartX = Number.isFinite(this.respawnWorldX())
        ? cameraStartX
        : null;
      this.respawnCameraVelocity = cameraStartVelocity;
      this.hitCount += 1;
      this.playerState = PlayerState.HIT;
      this.player.vy = -180;
      this.player.grounded = false;
      this.jumpHeld = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.physics.setSize(this.player.width, this.player.height);
      this.syncPhysicsFromPlayer();
      this.screenShake = 0.28;
      this.emitImpact(this.player.x + this.player.width * 0.5, this.player.y + this.player.height * 0.55);
      this.emitFloatingText('碰撞!', this.player.x + this.player.width * 0.5, this.player.y - 12, '#ffd2bd');
      this.onFinish({
        score: this.score,
        elapsed: this.elapsed,
        hitCount: this.hitCount
      });
    }

    obstacleDimensions(type, variant = 0) {
      return runnerObstacleDimensions(type, variant);
    }

    updateFeedback(dt) {
      this.screenShake = Math.max(0, this.screenShake - dt);
      this.landingSquashTimer = Math.max(0, this.landingSquashTimer - dt);
      for (const particle of this.feedbackParticles) {
        particle.age += dt;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += (particle.gravity || 0) * dt;
      }
      this.feedbackParticles = this.feedbackParticles.filter((particle) => particle.age < particle.life);
      for (const text of this.floatingTexts) {
        text.age += dt;
        text.y -= 34 * dt;
      }
      this.floatingTexts = this.floatingTexts.filter((text) => text.age < text.life);
    }

    emitDust(x, y, count, color) {
      for (let index = 0; index < count; index += 1) {
        const spread = (index / Math.max(1, count - 1) - 0.5) * 2;
        this.feedbackParticles.push({
          x,
          y,
          vx: -this.speed * 0.18 + spread * 95,
          vy: -30 - Math.abs(spread) * 28,
          radius: 3 + (index % 3),
          color,
          age: 0,
          life: 0.45 + (index % 4) * 0.04,
          gravity: 120
        });
      }
    }

    emitImpact(x, y) {
      const colors = ['#ffd2bd', '#fff2a8', '#d77854'];
      for (let index = 0; index < 18; index += 1) {
        const angle = (Math.PI * 2 * index) / 18;
        const speed = 90 + (index % 5) * 24;
        this.feedbackParticles.push({
          x,
          y,
          vx: Math.cos(angle) * speed - this.speed * 0.08,
          vy: Math.sin(angle) * speed,
          radius: 2 + (index % 4),
          color: colors[index % colors.length],
          age: 0,
          life: 0.42,
          gravity: 180
        });
      }
    }

    emitFloatingText(text, x, y, color) {
      this.floatingTexts.push({ text, x, y, color, age: 0, life: 0.9 });
    }

    drawBackground(ctx, area, ground) {
      const sky = ctx.createLinearGradient(0, area.y, 0, ground);
      sky.addColorStop(0, 'rgba(255, 244, 216, 0.28)');
      sky.addColorStop(0.55, 'rgba(255, 220, 159, 0.18)');
      sky.addColorStop(1, 'rgba(200, 128, 72, 0.16)');
      ctx.fillStyle = sky;
      ctx.fillRect(area.x, area.y, area.width, Math.max(0, ground - area.y));

      this.drawParallaxHills(ctx, area, ground, 0.12, '#6f8f89', 132);
      this.drawParallaxHills(ctx, area, ground, 0.22, '#917861', 84);

      ctx.fillStyle = 'rgba(255, 248, 224, 0.72)';
      for (let index = 0; index < 5; index += 1) {
        const base = area.x + ((index * 260 - area.x * 0.08) % (area.width + 320));
        const x = base < area.x - 180 ? base + area.width + 320 : base;
        const y = area.y + 58 + (index % 3) * 32;
        ctx.beginPath();
        ctx.ellipse(x, y, 42, 12, 0, 0, Math.PI * 2);
        ctx.ellipse(x + 34, y + 2, 30, 10, 0, 0, Math.PI * 2);
        ctx.ellipse(x - 30, y + 4, 24, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawParallaxHills(ctx, area, ground, factor, color, height) {
      const width = 260;
      const offset = ((area.x * factor) % width + width) % width;
      ctx.fillStyle = color;
      ctx.globalAlpha = factor < 0.2 ? 0.28 : 0.34;
      ctx.beginPath();
      ctx.moveTo(area.x, ground);
      for (let x = area.x - offset - width; x <= area.x + area.width + width; x += width) {
        ctx.lineTo(x + width * 0.35, ground - height);
        ctx.lineTo(x + width * 0.72, ground - height * 0.42);
        ctx.lineTo(x + width, ground);
      }
      ctx.lineTo(area.x + area.width, ground);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    drawObstacle(ctx, obstacle) {
      if (obstacle.type === 'ptero') {
        this.drawPtero(ctx, obstacle);
      } else if (obstacle.type === 'rock') {
        this.drawRock(ctx, obstacle);
      } else {
        this.drawCactus(ctx, obstacle);
      }
    }

    drawCactus(ctx, obstacle) {
      const x = obstacle.x;
      const y = obstacle.y;
      const w = obstacle.width;
      const h = obstacle.height;
      ctx.fillStyle = '#2f8f5b';
      ctx.strokeStyle = 'rgba(23, 64, 44, 0.5)';
      ctx.lineWidth = 2;
      const trunk = Math.max(16, w * 0.44);
      const trunkX = x + (w - trunk) / 2;
      this.roundRect(ctx, trunkX, y, trunk, h, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#3fbf7b';
      if (w > 38) {
        this.roundRect(ctx, x + 2, y + h * 0.32, trunk * 0.72, h * 0.34, 6);
        ctx.fill();
        this.roundRect(ctx, x + w - trunk * 0.72 - 2, y + h * 0.18, trunk * 0.72, h * 0.38, 6);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(trunkX + trunk * 0.3, y + 8, 3, h - 16);
    }

    drawRock(ctx, obstacle) {
      const x = obstacle.x;
      const y = obstacle.y;
      const w = obstacle.width;
      const h = obstacle.height;
      ctx.fillStyle = '#836b5b';
      ctx.beginPath();
      ctx.moveTo(x + 5, y + h);
      ctx.lineTo(x + w * 0.2, y + h * 0.28);
      ctx.lineTo(x + w * 0.48, y + 4);
      ctx.lineTo(x + w * 0.78, y + h * 0.24);
      ctx.lineTo(x + w - 4, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#b19075';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.28, y + h * 0.34);
      ctx.lineTo(x + w * 0.48, y + 8);
      ctx.lineTo(x + w * 0.62, y + h * 0.44);
      ctx.closePath();
      ctx.fill();
    }

    drawPtero(ctx, obstacle) {
      const x = obstacle.x;
      const y = obstacle.y;
      const w = obstacle.width;
      const h = obstacle.height;
      const flap = Math.sin(this.elapsed * 16 + obstacle.id) > 0 ? -9 : 7;
      ctx.fillStyle = '#8f4b65';
      ctx.beginPath();
      ctx.ellipse(x + w * 0.48, y + h * 0.52, w * 0.22, h * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b65d7c';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.42, y + h * 0.46);
      ctx.lineTo(x + 4, y + h * 0.34 + flap);
      ctx.lineTo(x + w * 0.34, y + h * 0.74);
      ctx.closePath();
      ctx.moveTo(x + w * 0.55, y + h * 0.44);
      ctx.lineTo(x + w - 5, y + h * 0.28 + flap);
      ctx.lineTo(x + w * 0.64, y + h * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#4c2636';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.68, y + h * 0.42);
      ctx.lineTo(x + w - 2, y + h * 0.48);
      ctx.lineTo(x + w * 0.7, y + h * 0.56);
      ctx.closePath();
      ctx.fill();
    }

    roundRect(ctx, x, y, width, height, radius) {
      const r = Math.min(radius, width / 2, height / 2);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + width - r, y);
      ctx.quadraticCurveTo(x + width, y, x + width, y + r);
      ctx.lineTo(x + width, y + height - r);
      ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
      ctx.lineTo(x + r, y + height);
      ctx.quadraticCurveTo(x, y + height, x, y + height - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
    }

    draw(ctx) {
      const { drawGameHud, drawSceneActor, drawTransientFeedback } = loadGameRender();
      const area = this.viewBounds();
      const ground = this.groundY();
      const presentation = this.presentation.view();
      const player = presentation.entity;
      const playerState = presentation.state.playerState;
      const hitTimer = Math.max(0, Number(presentation.state.hitTimer) || 0);
      const invincibleTimer = Math.max(0,
        Number(presentation.state.invincibleTimer) || 0);
      const landingSquashTimer = Math.max(0,
        Number(presentation.state.landingSquashTimer) || 0);
      this.refreshObstacles();
      ctx.save();
      if (this.screenShake > 0) {
        const shake = Math.sin(this.elapsed * 90) * this.screenShake * 10;
        ctx.translate(shake, -shake * 0.35);
      }

      this.drawBackground(ctx, area, ground);
      this.drawSpeedLines(ctx, area, ground);

      ctx.fillStyle = 'rgba(46, 38, 29, 0.74)';
      ctx.fillRect(area.x, ground, area.width, 5);
      ctx.fillStyle = 'rgba(96, 75, 53, 0.35)';
      ctx.fillRect(area.x, ground + 5, area.width, Math.max(0, area.y + area.height - ground - 5));
      ctx.fillStyle = 'rgba(255, 222, 143, 0.8)';
      for (let x = Math.floor(area.x / 42) * 42; x < area.x + area.width; x += 42) {
        ctx.fillRect(x, ground + 12, 22, 3);
      }

      for (const obstacle of this.obstacles) {
        this.drawObstacle(ctx, obstacle);
      }
      drawTransientFeedback(ctx, this.feedbackParticles, this.floatingTexts);

      const bob = playerState === PlayerState.RUN || playerState === PlayerState.DUCK
        ? -Math.abs(Math.sin(this.elapsed * 12)) * 3
        : 0;
      const visualRotation = playerVisualRotation(playerState, hitTimer);
      const image = this.resolvePose(
        playerState,
        basePoseForPlayerState(playerState),
        playerState === PlayerState.HIT
          ? HIT_RECOVERY_SECONDS - hitTimer
          : this.elapsed
      );
      drawSceneActor(ctx, {
        entity: player,
        image,
        rotation: visualRotation,
        offsetY: bob,
        opacity: invincibleTimer > 0 && hitTimer === 0
          ? (Math.floor(invincibleTimer * 10) % 2 === 0 ? 0.38 : 1)
          : 1,
        transform: (actorContext) => {
          if (!(landingSquashTimer > 0 && player.grounded)) return;
          const ratio = landingSquashTimer / LANDING_SQUASH_SECONDS;
          actorContext.translate(0, player.height * 0.06 * ratio);
          actorContext.scale(1 + 0.1 * ratio, 1 - 0.13 * ratio);
        }
      });

      const message = this.state === GameState.READY
        ? '空格跳跃 · A 减速 / D 加速'
        : hitTimer > 0
          ? '撞到障碍 · 正在复活…'
          : invincibleTimer > 0
            ? `复活无敌 ${invincibleTimer.toFixed(1)} 秒`
          : '空格跳跃 · A 减速 / D 加速 · S 下蹲 · Esc 退出';
      drawGameHud(ctx, area, {
        width: 210,
        height: 68,
        background: 'rgba(28, 18, 9, 0.82)',
        color: '#fff4d6',
        title: `跳跃模式 · ${this.score}`,
        message
      });
      ctx.restore();
    }

    drawSpeedLines(ctx, area, ground) {
      if (this.state !== GameState.PLAYING || this.speed < 650) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 241, 203, 0.12)';
      ctx.lineWidth = 1;
      for (let y = area.y + 130; y < ground - 60; y += 140) {
        for (let x = Math.floor(area.x / 320) * 320;
          x < area.x + area.width + 320;
          x += 320) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 42, y - 5);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    exportSceneState() {
      return {
        version: 3,
        seed: this.seed,
        worldGeneratorVersion: RUNNER_WORLD_GENERATOR_VERSION,
        sceneTick: this.sceneTick,
        gameState: this.state,
        elapsed: this.elapsed,
        score: this.score,
        speed: this.speed
      };
    }

    exportActorState() {
      return {
        version: 4,
        actorIndex: this.actorIndex,
        sceneTick: this.sceneTick,
        playerState: this.playerState,
        player: {
          x: this.player.x,
          y: this.player.y,
          vx: this.player.vx,
          vy: this.player.vy,
          direction: this.player.direction,
          width: this.player.width,
          height: this.player.height,
          grounded: this.player.grounded,
          ducking: this.player.ducking
        },
        hitTimer: this.hitTimer,
        invincibleTimer: this.invincibleTimer,
        hitCount: this.hitCount,
        jumpHeld: this.jumpHeld,
        jumpBufferTimer: this.jumpBufferTimer,
        coyoteTimer: this.coyoteTimer,
        landingSquashTimer: this.landingSquashTimer,
        moveLeftHeld: this.moveLeftHeld,
        moveRightHeld: this.moveRightHeld,
        cameraOffset: this.cameraOffset,
        respawnCameraStartX: this.respawnCameraStartX,
        respawnCameraVelocity: this.respawnCameraVelocity,
        respawnOriginX: this.respawnOriginX,
        sceneGrab: this.sceneGrab ? { ...this.sceneGrab } : null
      };
    }

    applyActorState(state) {
      if (!state || state.version !== 4 ||
          !Number.isInteger(state.sceneTick) || state.sceneTick < 0 ||
          !Object.values(PlayerState).includes(state.playerState) ||
          !state.player ||
          !Number.isFinite(state.player.x) || !Number.isFinite(state.player.y) ||
          !Number.isFinite(state.player.vx) ||
          !Number.isFinite(state.player.vy) ||
          (state.player.direction !== -1 && state.player.direction !== 1) ||
          !Number.isFinite(state.player.width) || state.player.width <= 0 ||
          !Number.isFinite(state.player.height) || state.player.height <= 0 ||
          !Number.isFinite(state.cameraOffset) ||
          (state.respawnCameraStartX !== null &&
            !Number.isFinite(state.respawnCameraStartX)) ||
          (state.respawnCameraVelocity !== undefined &&
            !Number.isFinite(state.respawnCameraVelocity)) ||
          (state.respawnOriginX !== undefined && state.respawnOriginX !== null &&
            !Number.isFinite(state.respawnOriginX)) ||
          (state.actorIndex !== undefined && (
            !Number.isInteger(state.actorIndex) || state.actorIndex < 0 || state.actorIndex > 15
          ))) return false;
      this.scheduledAuthorityInputs = [];
      this.releasedSceneGrab = null;
      this.actorIndex = state.actorIndex === undefined ? this.actorIndex : state.actorIndex;
      this.sceneTick = state.sceneTick;
      this.playerState = state.playerState;
      this.player.x = state.player.x;
      this.player.y = state.player.y;
      this.player.vx = state.player.vx;
      this.player.vy = state.player.vy;
      this.player.direction = state.player.direction;
      this.syncDirectionFromVelocity();
      this.player.width = state.player.width;
      this.player.height = state.player.height;
      this.player.grounded = Boolean(state.player.grounded);
      this.player.ducking = Boolean(state.player.ducking);
      this.hitTimer = Math.max(0, Number(state.hitTimer) || 0);
      this.invincibleTimer = Math.max(0, Number(state.invincibleTimer) || 0);
      this.hitCount = Math.max(0, Number(state.hitCount) || 0);
      this.jumpHeld = Boolean(state.jumpHeld);
      this.jumpBufferTimer = Math.max(0, Number(state.jumpBufferTimer) || 0);
      this.coyoteTimer = Math.max(0, Number(state.coyoteTimer) || 0);
      this.landingSquashTimer = Math.max(0, Number(state.landingSquashTimer) || 0);
      this.moveLeftHeld = Boolean(state.moveLeftHeld);
      this.moveRightHeld = Boolean(state.moveRightHeld);
      this.cameraOffset = state.cameraOffset;
      this.respawnCameraStartX = state.respawnCameraStartX;
      this.respawnCameraVelocity = Number.isFinite(state.respawnCameraVelocity)
        ? state.respawnCameraVelocity
        : (this.hitTimer > 0 ? state.player.vx : 0);
      this.respawnOriginX = state.respawnOriginX === undefined
        ? (this.hitTimer > 0 ? state.player.x : null)
        : state.respawnOriginX;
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
      this.refreshObstacles();
      return true;
    }

    applySceneState(snapshot) {
      if (!snapshot || snapshot.version !== 3 ||
          snapshot.seed !== this.seed ||
          snapshot.worldGeneratorVersion !== RUNNER_WORLD_GENERATOR_VERSION ||
          !Number.isInteger(snapshot.sceneTick) ||
          snapshot.sceneTick < 0 ||
          !Object.values(GameState).includes(snapshot.gameState) ||
          !Number.isFinite(snapshot.elapsed) ||
          snapshot.elapsed < 0 ||
          !Number.isFinite(snapshot.speed) ||
          snapshot.speed < 0) return false;
      const wasFresh = this.sceneTick === 0 && this.state === GameState.READY;
      this.sceneTick = snapshot.sceneTick;
      this.state = snapshot.gameState;
      this.elapsed = snapshot.elapsed;
      this.score = Number.isFinite(snapshot.score)
        ? Number(snapshot.score)
        : Math.floor(this.elapsed * 10);
      this.speed = snapshot.speed;
      this.accumulator = 0;
      if (wasFresh) {
        this.cameraOffset = 0;
        this.respawnCameraStartX = null;
        this.respawnCameraVelocity = 0;
        this.respawnOriginX = null;
        this.resetPlayer();
        this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
      }
      this.refreshObstacles();
      return true;
    }

    snapshot() {
      return {
        sceneTick: this.sceneTick,
        gameState: this.state,
        playerState: this.playerState,
        elapsed: this.elapsed,
        score: this.score,
        speed: this.speed,
        hitTimer: this.hitTimer,
        invincibleTimer: this.invincibleTimer,
        hitCount: this.hitCount,
        cameraX: this.cameraWorldX(),
        cameraOffset: this.cameraOffset,
        player: { ...this.player }
      };
    }
  }

  function actorLaneOffset(actorIndex) {
    const index = Math.max(0, Math.floor(Number(actorIndex) || 0));
    if (index === 0) return 0;
    const distance = Math.ceil(index / 2) * ACTOR_LANE_SPACING;
    return index % 2 === 1 ? distance : -distance;
  }

  return {
    GameState,
    PlayerState,
    RunnerGame,
    actorLaneOffset,
    playerVisualRotation,
    runnerChunkObstacles,
    runnerObstaclesForRange,
    RUNNER_WORLD_GENERATOR_VERSION,
    RUNNER_CHUNK_WIDTH,
    seededRandom,
    SPAWN_INVINCIBLE_SECONDS,
    RESPAWN_CAMERA_HOLD_SECONDS,
    RESPAWN_CAMERA_MOVE_SECONDS,
    HIT_RECOVERY_SECONDS
  };
});
