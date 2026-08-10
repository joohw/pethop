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
  const HIT_RECOVERY_SECONDS = 1.15;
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
  const RUNNER_WORLD_GROUND_Y = 646;
  const RUNNER_CAMERA_BOTTOM_MARGIN = 74;
  const RUNNER_SPAWN_AHEAD = 1310;
  const RUNNER_CULL_BEHIND = 180;

  function loadGamePhysics() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGamePhysics) {
      return globalThis.PetGamePhysics;
    }
    if (typeof require === 'function') return require('./game-physics');
    throw new Error('Game physics runtime is unavailable');
  }

  function loadGameRuntime() {
    if (typeof globalThis !== 'undefined' && globalThis.PetGameRuntime) {
      return globalThis.PetGameRuntime;
    }
    if (typeof require === 'function') return require('./engine/game-runtime');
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
      actorIndex = 0
    }) {
      this.seed = seed >>> 0;
      this.sessionId = sessionId;
      this.viewport = viewport;
      this.sprite = sprite;
      this.resolvePose = resolvePose;
      this.onFinish = onFinish;
      this.actorIndex = Math.max(0, Math.floor(Number(actorIndex) || 0));
      this.random = seededRandom(this.seed);
      this.fixedStep = 1 / 120;
      this.accumulator = 0;
      this.sceneTick = 0;
      this.state = GameState.READY;
      this.playerState = PlayerState.RUN;
      this.elapsed = 0;
      this.score = 0;
      this.speed = 300;
      this.spawnDistance = 560;
      this.obstacleSerial = 0;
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
      this.player = {
        x: 140,
        y: 0,
        vy: 0,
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
      this.coordinates = new SceneCoordinateSystem({ version: 2 });
      this.sceneAvatar = new SceneAvatarBinding({
        entity: this.player,
        scenePose: () => this.playerState,
        basePose: (state) => basePoseForPlayerState(state),
        velocity: (player) => ({
          vx: this.state === GameState.PLAYING ? this.speed : 0,
          vy: player.vy
        }),
        rotation: () => 0,
        opacity: () => blinkOpacity(this.invincibleTimer),
        collider: (player) => ({
          radiusX: player.width / 2,
          radiusY: player.height / 2,
          offsetX: 0,
          offsetY: 0
        })
      });
    }

    rules() {
      return {
        version: 4,
        fixedHz: 120,
        gravity: RUNNER_GRAVITY,
        jumpSpeed: RUNNER_JUMP_SPEED,
        coyoteTime: COYOTE_TIME,
        jumpBufferTime: JUMP_BUFFER_TIME,
        jumpCutSpeed: RUNNER_JUMP_CUT_SPEED,
        controls: ['jump', 'duck'],
        obstacleTypes: ['cactus', 'rock', 'ptero']
      };
    }

    start() {
      this.state = GameState.READY;
      this.scheduledAuthorityInputs = [];
      this.resetPlayer();
    }

    stop() {}

    playerAnchorX() {
      return Math.min(160, this.viewport().width * 0.18);
    }

    publicCamera() {
      const area = this.viewport();
      return {
        x: this.player.x - this.playerAnchorX(),
        y: this.groundY() - Math.max(1, area.height) + RUNNER_CAMERA_BOTTOM_MARGIN,
        vx: this.state === GameState.PLAYING ? this.speed : 0,
        vy: 0
      };
    }

    viewBounds() {
      const area = this.viewport();
      const camera = this.publicCamera();
      return { x: camera.x, y: camera.y, width: area.width, height: area.height };
    }

    resetPlayer({ preserveWorldX = false } = {}) {
      if (!preserveWorldX) {
        this.player.x = this.playerAnchorX() + actorLaneOffset(this.actorIndex);
      }
      this.player.width = STANDING_PLAYER.width;
      this.player.height = STANDING_PLAYER.height;
      this.player.y = this.groundY() - this.player.height;
      this.player.vy = 0;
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
      this.random = seededRandom(this.seed);
      this.state = GameState.READY;
      this.elapsed = 0;
      this.score = 0;
      this.speed = 300;
      this.spawnDistance = 560;
      this.obstacleSerial = 0;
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
      this.resetPlayer();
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
      this.elapsed += dt;
      this.score = Math.floor(this.elapsed * 10);
      this.speed = Math.min(720, 300 + this.elapsed * 8);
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

      if (this.hitTimer > 0) {
        this.hitTimer = Math.max(0, this.hitTimer - dt);
        this.physics.setGravity(1500);
        this.physics.step(dt);
        this.syncPlayerFromPhysics();
        if (this.hitTimer === 0) {
          this.physics.setGravity(RUNNER_GRAVITY);
          this.resetPlayer({ preserveWorldX: true });
          this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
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

      this.player.x += this.speed * dt;
      this.syncPhysicsFromPlayer();
      const worldProgress = this.player.x - actorLaneOffset(this.actorIndex);
      this.obstacles = this.obstacles.filter((obstacle) =>
        obstacle.x + obstacle.width > worldProgress - RUNNER_CULL_BEHIND
      );
      this.spawnDistance -= this.speed * dt;
      if (this.spawnDistance <= 0) this.spawnObstacle();

      if (this.hitTimer > 0 || this.invincibleTimer > 0) return;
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
      this.hitTimer = HIT_RECOVERY_SECONDS;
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

    spawnObstacle() {
      const roll = this.random();
      const canSpawnAir = this.elapsed > 5.5 && this.speed > 340;
      const type = canSpawnAir && roll > 0.64
        ? 'ptero'
        : roll > 0.32
          ? 'cactus'
          : 'rock';
      const variant = Math.floor(this.random() * 3);
      const dimensions = this.obstacleDimensions(type, variant);
      const yOffset = type === 'ptero'
        ? [50, 60, 92][variant]
        : 0;
      this.obstacles.push({
        id: ++this.obstacleSerial,
        type,
        variant,
        x: this.player.x - actorLaneOffset(this.actorIndex) + RUNNER_SPAWN_AHEAD,
        y: this.groundY() - dimensions.height - yOffset,
        width: dimensions.width,
        height: dimensions.height,
        yOffset
      });
      const reactionTime = 0.95 + this.random() * 0.65;
      this.spawnDistance = Math.max(310, this.speed * reactionTime);
    }

    obstacleDimensions(type, variant = 0) {
      if (type === 'ptero') return { width: 64, height: variant === 2 ? 34 : 38 };
      if (type === 'rock') return { width: variant === 1 ? 50 : 42, height: variant === 2 ? 38 : 34 };
      return {
        width: variant === 2 ? 58 : variant === 1 ? 44 : 34,
        height: variant === 0 ? 68 : 58
      };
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
        const base = area.x + ((index * 260 - this.elapsed * this.speed * 0.08) % (area.width + 320));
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
      const offset = (this.elapsed * this.speed * factor) % width;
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
      const area = this.viewBounds();
      const ground = this.groundY();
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
      this.drawFeedback(ctx);

      const bob = this.playerState === PlayerState.RUN || this.playerState === PlayerState.DUCK
        ? -Math.abs(Math.sin(this.elapsed * 12)) * 3
        : 0;
      ctx.save();
      ctx.translate(
        this.player.x + this.player.width / 2,
        this.player.y + this.player.height / 2 + bob
      );
      const visualRotation = playerVisualRotation(this.playerState, this.hitTimer);
      if (visualRotation !== 0) ctx.rotate(visualRotation);
      if (this.landingSquashTimer > 0 && this.player.grounded) {
        const ratio = this.landingSquashTimer / LANDING_SQUASH_SECONDS;
        ctx.translate(0, this.player.height * 0.06 * ratio);
        ctx.scale(1 + 0.1 * ratio, 1 - 0.13 * ratio);
      }
      if (this.invincibleTimer > 0 && this.hitTimer === 0) {
        ctx.globalAlpha = Math.floor(this.invincibleTimer * 10) % 2 === 0 ? 0.38 : 1;
      }
      ctx.imageSmoothingEnabled = false;
      const image = this.resolvePose(
        this.playerState,
        basePoseForPlayerState(this.playerState),
        this.playerState === PlayerState.HIT
          ? HIT_RECOVERY_SECONDS - this.hitTimer
          : this.elapsed
      );
      if (image?.naturalWidth || image?.width) {
        ctx.drawImage(
          image,
          -this.player.width / 2,
          -this.player.height / 2,
          this.player.width,
          this.player.height
        );
      }
      ctx.restore();

      ctx.fillStyle = 'rgba(28, 18, 9, 0.82)';
      ctx.fillRect(area.x + 18, area.y + 18, 210, 68);
      ctx.fillStyle = '#fff4d6';
      ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(`跳跃模式 · ${this.score}`, area.x + 32, area.y + 47);
      ctx.font = '13px "Microsoft YaHei UI", sans-serif';
      const message = this.state === GameState.READY
        ? '点击宠物或按空格开始'
        : this.hitTimer > 0
          ? '撞到障碍 · 正在复活…'
          : this.invincibleTimer > 0
            ? `复活无敌 ${this.invincibleTimer.toFixed(1)} 秒`
          : '空格跳跃 · 下方向键下蹲 · Esc 退出';
      ctx.fillText(message, area.x + 32, area.y + 70);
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

    drawFeedback(ctx) {
      for (const particle of this.feedbackParticles) {
        const ratio = 1 - particle.age / particle.life;
        ctx.globalAlpha = Math.max(0, ratio);
        ctx.fillStyle = particle.color;
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.radius * (0.6 + ratio * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      for (const text of this.floatingTexts) {
        const ratio = 1 - text.age / text.life;
        ctx.globalAlpha = Math.max(0, ratio);
        ctx.fillStyle = text.color;
        ctx.fillText(text.text, text.x, text.y);
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'start';
    }

    exportSceneState() {
      return {
        version: 2,
        sceneTick: this.sceneTick,
        gameState: this.state,
        elapsed: this.elapsed,
        score: this.score,
        speed: this.speed,
        spawnDistance: this.spawnDistance,
        obstacleSerial: this.obstacleSerial,
        randomState: this.random.getState(),
        obstacles: this.obstacles.map((obstacle) => ({
          id: obstacle.id,
          type: obstacle.type || 'cactus',
          variant: Number(obstacle.variant) || 0,
          x: obstacle.x,
          width: obstacle.width,
          height: obstacle.height,
          yOffset: Number(obstacle.yOffset) || 0
        }))
      };
    }

    exportActorState() {
      return {
        version: 2,
        actorIndex: this.actorIndex,
        sceneTick: this.sceneTick,
        playerState: this.playerState,
        player: {
          x: this.player.x,
          y: this.player.y,
          vy: this.player.vy,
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
        landingSquashTimer: this.landingSquashTimer
      };
    }

    applyActorState(state) {
      if (!state || state.version !== 2 ||
          !Number.isInteger(state.sceneTick) || state.sceneTick < 0 ||
          !Object.values(PlayerState).includes(state.playerState) ||
          !state.player ||
          !Number.isFinite(state.player.x) || !Number.isFinite(state.player.y) ||
          !Number.isFinite(state.player.vy) ||
          !Number.isFinite(state.player.width) || state.player.width <= 0 ||
          !Number.isFinite(state.player.height) || state.player.height <= 0 ||
          (state.actorIndex !== undefined && (
            !Number.isInteger(state.actorIndex) || state.actorIndex < 0 || state.actorIndex > 15
          ))) return false;
      this.scheduledAuthorityInputs = [];
      this.actorIndex = state.actorIndex === undefined ? this.actorIndex : state.actorIndex;
      this.sceneTick = state.sceneTick;
      this.playerState = state.playerState;
      this.player.x = state.player.x;
      this.player.y = state.player.y;
      this.player.vy = state.player.vy;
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
      this.physics.setSize(this.player.width, this.player.height);
      this.syncPhysicsFromPlayer();
      return true;
    }

    applySceneState(snapshot) {
      if (!snapshot || snapshot.version !== 2 ||
          !Number.isInteger(snapshot.sceneTick) ||
          snapshot.sceneTick < 0 ||
          !Object.values(GameState).includes(snapshot.gameState) ||
          !Number.isFinite(snapshot.elapsed) ||
          snapshot.elapsed < 0 ||
          !Number.isFinite(snapshot.speed) ||
          snapshot.speed < 0 ||
          !Number.isFinite(snapshot.spawnDistance) ||
          !Number.isInteger(snapshot.obstacleSerial) ||
          snapshot.obstacleSerial < 0 ||
          !Number.isInteger(snapshot.randomState) ||
          !Array.isArray(snapshot.obstacles) ||
          snapshot.obstacles.length > 64) return false;
      const obstacles = [];
      for (const obstacle of snapshot.obstacles) {
        if (!obstacle ||
            !Number.isInteger(obstacle.id) ||
            !Number.isFinite(obstacle.x) ||
            Math.abs(obstacle.x) > 1000000000 ||
            !Number.isFinite(obstacle.width) ||
            obstacle.width <= 0 ||
            obstacle.width > 200 ||
            !Number.isFinite(obstacle.height) ||
            obstacle.height <= 0 ||
            obstacle.height > 240 ||
            (obstacle.type !== undefined &&
              !['cactus', 'rock', 'ptero'].includes(obstacle.type)) ||
            (obstacle.variant !== undefined &&
              (!Number.isInteger(Number(obstacle.variant)) ||
                Number(obstacle.variant) < 0 ||
                Number(obstacle.variant) > 8)) ||
            (obstacle.yOffset !== undefined &&
              (!Number.isFinite(Number(obstacle.yOffset)) ||
                Number(obstacle.yOffset) < 0 ||
                Number(obstacle.yOffset) > 220))) return false;
        const yOffset = Number(obstacle.yOffset) || 0;
        obstacles.push({
          id: obstacle.id,
          type: obstacle.type || 'cactus',
          variant: Number(obstacle.variant) || 0,
          x: obstacle.x,
          y: this.groundY() - obstacle.height - yOffset,
          width: obstacle.width,
          height: obstacle.height,
          yOffset
        });
      }
      const wasFresh = this.sceneTick === 0 && this.state === GameState.READY;
      this.sceneTick = snapshot.sceneTick;
      this.state = snapshot.gameState;
      this.elapsed = snapshot.elapsed;
      this.score = Number.isFinite(snapshot.score)
        ? Number(snapshot.score)
        : Math.floor(this.elapsed * 10);
      this.speed = snapshot.speed;
      this.spawnDistance = snapshot.spawnDistance;
      this.obstacleSerial = snapshot.obstacleSerial;
      this.obstacles = obstacles;
      this.random.setState(snapshot.randomState);
      this.accumulator = 0;
      if (wasFresh) {
        this.resetPlayer();
        this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
      }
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
    seededRandom,
    SPAWN_INVINCIBLE_SECONDS,
    HIT_RECOVERY_SECONDS
  };
});
