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
    JUMP_RISE: 'runner-jump-rise',
    JUMP_FALL: 'runner-jump-fall',
    LAND: 'runner-land',
    HIT: 'runner-hit'
  });
  const SPAWN_INVINCIBLE_SECONDS = 3;
  const HIT_RECOVERY_SECONDS = 1.15;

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

  function intersects(a, b, inset = 7) {
    return a.x + inset < b.x + b.width &&
      a.x + a.width - inset > b.x &&
      a.y + inset < b.y + b.height &&
      a.y + a.height - inset > b.y;
  }

  function basePoseForPlayerState(state) {
    const poses = {
      [PlayerState.RUN]: 'move-right',
      [PlayerState.JUMP_RISE]: 'move-up',
      [PlayerState.JUMP_FALL]: 'move-down',
      [PlayerState.LAND]: 'move-right',
      [PlayerState.HIT]: 'hit'
    };
    return poses[state] || 'idle';
  }

  class RunnerGame {
    constructor({
      seed,
      sessionId,
      viewport,
      sprite,
      resolvePose = () => sprite,
      onFinish = () => {}
    }) {
      this.seed = seed >>> 0;
      this.sessionId = sessionId;
      this.viewport = viewport;
      this.sprite = sprite;
      this.resolvePose = resolvePose;
      this.onFinish = onFinish;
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
      this.player = { x: 140, y: 0, vy: 0, width: 62, height: 68, grounded: true };
    }

    rules() {
      return {
        version: 2,
        fixedHz: 120,
        gravity: 2200,
        jumpSpeed: 820
      };
    }

    start() {
      this.state = GameState.READY;
      this.resetPlayer();
    }

    stop() {}

    resetPlayer() {
      const area = this.viewport();
      this.player.x = area.x + Math.min(160, area.width * 0.18);
      this.player.y = this.groundY() - this.player.height;
      this.player.vy = 0;
      this.player.grounded = true;
      this.playerState = PlayerState.RUN;
    }

    groundY() {
      const area = this.viewport();
      return area.y + area.height - 74;
    }

    handleInput(input, context) {
      if (context.source === 'remote') {
        if (this.state === GameState.READY) this.state = GameState.PLAYING;
        return true;
      }
      if (input.control !== 'jump' || input.phase !== 'trigger') return false;
      if (this.state === GameState.GAME_OVER) {
        this.restart();
      }
      if (this.state === GameState.READY) this.state = GameState.PLAYING;
      if (!this.player.grounded) return false;
      this.player.grounded = false;
      this.player.vy = -820;
      this.playerState = PlayerState.JUMP_RISE;
      return true;
    }

    receive(event) {
      // The deterministic envelope is ready for remote participants. The first
      // runner version renders only the local player; remote avatars can consume
      // the same input stream without changing the runtime contract.
      return event.kind === 'input' || event.kind === 'state';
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
      this.elapsed += dt;
      this.score = Math.floor(this.elapsed * 10);
      this.speed = Math.min(720, 300 + this.elapsed * 8);
      if (this.invincibleTimer > 0) {
        this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
      }

      if (this.hitTimer > 0) {
        this.hitTimer = Math.max(0, this.hitTimer - dt);
        this.player.vy += 1500 * dt;
        this.player.y += this.player.vy * dt;
        if (this.hitTimer === 0) {
          this.resetPlayer();
          this.invincibleTimer = SPAWN_INVINCIBLE_SECONDS;
        }
      } else if (!this.player.grounded) {
        this.player.vy += 2200 * dt;
        this.player.y += this.player.vy * dt;
        this.playerState = this.player.vy < 0
          ? PlayerState.JUMP_RISE
          : PlayerState.JUMP_FALL;
        const groundTop = this.groundY() - this.player.height;
        if (this.player.y >= groundTop) {
          this.player.y = groundTop;
          this.player.vy = 0;
          this.player.grounded = true;
          this.playerState = PlayerState.LAND;
        }
      } else if (this.playerState === PlayerState.LAND) {
        this.playerState = PlayerState.RUN;
      }

      for (const obstacle of this.obstacles) obstacle.x -= this.speed * dt;
      this.obstacles = this.obstacles.filter((obstacle) => obstacle.x + obstacle.width > 0);
      this.spawnDistance -= this.speed * dt;
      if (this.spawnDistance <= 0) this.spawnObstacle();

      if (this.hitTimer > 0 || this.invincibleTimer > 0) return;
      for (const obstacle of this.obstacles) {
        if (intersects(this.player, obstacle)) {
          this.beginHit();
          break;
        }
      }
    }

    beginHit() {
      if (this.hitTimer > 0 || this.invincibleTimer > 0) return;
      this.hitTimer = HIT_RECOVERY_SECONDS;
      this.hitCount += 1;
      this.playerState = PlayerState.HIT;
      this.player.vy = -180;
      this.player.grounded = false;
      this.onFinish({
        score: this.score,
        elapsed: this.elapsed,
        hitCount: this.hitCount
      });
    }

    spawnObstacle() {
      const area = this.viewport();
      const tall = this.random() > 0.58;
      const width = tall ? 34 : 44;
      const height = tall ? 70 : 48;
      this.obstacles.push({
        id: ++this.obstacleSerial,
        x: area.x + area.width + 30,
        y: this.groundY() - height,
        width,
        height
      });
      const reactionTime = 0.95 + this.random() * 0.65;
      this.spawnDistance = Math.max(310, this.speed * reactionTime);
    }

    draw(ctx) {
      const area = this.viewport();
      const ground = this.groundY();
      ctx.save();

      ctx.fillStyle = 'rgba(25, 17, 10, 0.6)';
      ctx.fillRect(area.x, ground, area.width, 5);
      ctx.fillStyle = 'rgba(255, 222, 143, 0.75)';
      for (let x = area.x - (this.elapsed * this.speed) % 42; x < area.x + area.width; x += 42) {
        ctx.fillRect(x, ground + 12, 22, 3);
      }

      for (const obstacle of this.obstacles) {
        ctx.fillStyle = '#c36b32';
        ctx.fillRect(obstacle.x, obstacle.y, obstacle.width, obstacle.height);
        ctx.fillStyle = '#f2a45d';
        ctx.fillRect(obstacle.x + 5, obstacle.y + 6, Math.max(4, obstacle.width - 10), 7);
      }

      const bob = this.playerState === PlayerState.RUN
        ? -Math.abs(Math.sin(this.elapsed * 12)) * 3
        : 0;
      ctx.save();
      ctx.translate(
        this.player.x + this.player.width / 2,
        this.player.y + this.player.height / 2 + bob
      );
      if (this.playerState === PlayerState.JUMP_RISE) ctx.rotate(-0.12);
      if (this.playerState === PlayerState.JUMP_FALL) ctx.rotate(0.1);
      if (this.playerState === PlayerState.HIT) {
        ctx.rotate(0.55 + (HIT_RECOVERY_SECONDS - this.hitTimer) * 4.2);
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
          : '点击或按空格跳跃 · Esc 退出';
      ctx.fillText(message, area.x + 32, area.y + 70);
      ctx.restore();
    }

    publicPose() {
      return {
        scenePose: this.playerState,
        basePose: basePoseForPlayerState(this.playerState),
        transform: {
          x: this.player.x + this.player.width / 2,
          y: this.player.y + this.player.height / 2,
          vx: 0,
          vy: this.player.vy,
          rotation: this.playerState === PlayerState.HIT
            ? 0.55 + (HIT_RECOVERY_SECONDS - this.hitTimer) * 4.2
            : this.playerState === PlayerState.JUMP_RISE
              ? -0.12
              : this.playerState === PlayerState.JUMP_FALL
                ? 0.1
                : 0,
          direction: 1,
          width: this.player.width,
          height: this.player.height,
          opacity: this.invincibleTimer > 0 &&
            Math.floor(this.invincibleTimer * 10) % 2 === 0
            ? 0.38
            : 1
        }
      };
    }

    exportSceneState() {
      const area = this.viewport();
      return {
        version: 1,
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
          u: (obstacle.x - area.x) / Math.max(1, area.width),
          width: obstacle.width,
          height: obstacle.height
        }))
      };
    }

    applySceneState(snapshot) {
      if (!snapshot || snapshot.version !== 1 ||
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
      const area = this.viewport();
      for (const obstacle of snapshot.obstacles) {
        if (!obstacle ||
            !Number.isInteger(obstacle.id) ||
            !Number.isFinite(obstacle.u) ||
            obstacle.u < -2 ||
            obstacle.u > 3 ||
            !Number.isFinite(obstacle.width) ||
            obstacle.width <= 0 ||
            obstacle.width > 200 ||
            !Number.isFinite(obstacle.height) ||
            obstacle.height <= 0 ||
            obstacle.height > 240) return false;
        obstacles.push({
          id: obstacle.id,
          x: area.x + obstacle.u * area.width,
          y: this.groundY() - obstacle.height,
          width: obstacle.width,
          height: obstacle.height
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

  return {
    GameState,
    PlayerState,
    RunnerGame,
    seededRandom,
    SPAWN_INVINCIBLE_SECONDS,
    HIT_RECOVERY_SECONDS
  };
});
