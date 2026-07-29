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
    HIT: 'ski-hit',
    RESPAWN_FALL: 'ski-respawn-fall'
  });
  const DOWNHILL_GRADE = 0.4;
  const SKI_SPEED = 760;
  const TERRAIN_BASE_RATIO = 0.25;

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
    return Math.sin(worldX / 250 + phase) * 34 +
      Math.sin(worldX / 91 + phase * 1.7) * 13 +
      Math.sin(worldX / 570 + phase * 0.4) * 22;
  }

  function basePoseForPlayerState(state) {
    const poses = {
      [PlayerState.SKI]: 'move-right',
      [PlayerState.JUMP_RISE]: 'move-up',
      [PlayerState.JUMP_FALL]: 'move-down',
      [PlayerState.LAND]: 'move-right',
      [PlayerState.HIT]: 'hit',
      [PlayerState.RESPAWN_FALL]: 'move-down'
    };
    return poses[state] || 'idle';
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
      this.horizontalInput = { left: false, right: false };
      this.deathTimer = 0;
      this.invincibleTimer = 0;
      this.deathCount = 0;
      this.player = {
        screenX: 175,
        targetScreenX: 175,
        y: 0,
        vy: 0,
        width: 66,
        height: 68,
        grounded: true,
        rotation: 0
      };
    }

    rules() {
      return {
        version: 1,
        fixedHz: 120,
        gravity: 1900,
        jumpSpeed: 690,
        terrainVersion: 1
      };
    }

    start() {
      this.state = GameState.READY;
      this.resetPlayer();
    }

    stop() {}

    terrainY(worldX, screenX = null) {
      const area = this.viewport();
      const projectedX = screenX === null
        ? area.x + worldX - this.distance
        : screenX;
      return area.y + area.height * TERRAIN_BASE_RATIO +
        (projectedX - area.x) * DOWNHILL_GRADE +
        terrainNoise(this.seed, worldX);
    }

    terrainSlope(worldX, screenX) {
      return Math.atan2(
        this.terrainY(worldX + 3, screenX + 3) -
          this.terrainY(worldX - 3, screenX - 3),
        6
      );
    }

    resetPlayer() {
      const area = this.viewport();
      this.player.screenX = area.x + Math.min(175, area.width * 0.2);
      this.player.targetScreenX = this.player.screenX;
      this.player.y = this.terrainY(
        this.distance + this.player.screenX - area.x,
        this.player.screenX
      ) -
        this.player.height;
      this.player.vy = 0;
      this.player.grounded = true;
      this.player.rotation = 0;
      this.playerState = PlayerState.SKI;
    }

    handleInput(input, context) {
      if (context.source === 'remote') {
        if (this.state === GameState.READY) this.state = GameState.PLAYING;
        return true;
      }
      if ((input.control === 'move-left' || input.control === 'move-right') &&
          input.phase === 'start') {
        if (this.deathTimer > 0 || this.state === GameState.GAME_OVER) return false;
        if (this.state === GameState.READY) this.state = GameState.PLAYING;
        this.horizontalInput[input.control === 'move-left' ? 'left' : 'right'] = true;
        return true;
      }
      if ((input.control === 'move-left' || input.control === 'move-right') &&
          input.phase === 'stop') {
        this.horizontalInput[input.control === 'move-left' ? 'left' : 'right'] = false;
        this.player.targetScreenX = this.player.screenX;
        return true;
      }
      if (input.control !== 'jump' || input.phase !== 'trigger') return false;
      if (this.deathTimer > 0) return false;
      if (this.state === GameState.GAME_OVER) this.restart();
      if (this.state === GameState.READY) this.state = GameState.PLAYING;
      if (!this.player.grounded) return false;
      this.player.grounded = false;
      this.player.vy = -690;
      this.playerState = PlayerState.JUMP_RISE;
      return true;
    }

    horizontalBounds() {
      const area = this.viewport();
      return {
        min: area.x + Math.max(72, area.width * 0.07),
        max: area.x + Math.min(520, area.width * 0.46)
      };
    }

    receive(event) {
      return event.kind === 'input' || event.kind === 'state';
    }

    restart() {
      this.random = seededRandom(this.seed);
      this.state = GameState.READY;
      this.elapsed = 0;
      this.distance = 0;
      this.score = 0;
      this.speed = SKI_SPEED;
      this.nextObstacleX = 720;
      this.obstacleSerial = 0;
      this.obstacles = [];
      this.horizontalInput.left = false;
      this.horizontalInput.right = false;
      this.deathTimer = 0;
      this.invincibleTimer = 0;
      this.deathCount = 0;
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
      const area = this.viewport();
      this.elapsed += dt;
      this.distance += this.speed * dt;
      this.score = Math.floor(this.distance / 10 + this.elapsed * 3);
      if (this.invincibleTimer > 0) {
        this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
      }

      if (this.deathTimer > 0) {
        this.deathTimer = Math.max(0, this.deathTimer - dt);
        this.player.vy += 1500 * dt;
        this.player.y += this.player.vy * dt;
        this.player.rotation += 5.2 * dt;
        if (this.deathTimer === 0) this.respawnFromTopLeft();
      } else {
        const horizontalDirection =
          (this.horizontalInput.right ? 1 : 0) -
          (this.horizontalInput.left ? 1 : 0);
        const horizontalBounds = this.horizontalBounds();
        this.player.screenX = Math.max(
          horizontalBounds.min,
          Math.min(
            horizontalBounds.max,
            this.player.screenX + horizontalDirection * 420 * dt
          )
        );
        this.player.targetScreenX = this.player.screenX;

        const playerWorldX = this.distance + this.player.screenX - area.x;
        const groundTop = this.terrainY(playerWorldX, this.player.screenX) -
          this.player.height;
        if (!this.player.grounded) {
          this.player.vy += 1900 * dt;
          this.player.y += this.player.vy * dt;
          this.player.rotation += (this.player.vy < 0 ? -0.4 : 0.5) * dt;
          this.playerState = this.playerState === PlayerState.RESPAWN_FALL
            ? PlayerState.RESPAWN_FALL
            : this.player.vy < 0
              ? PlayerState.JUMP_RISE
              : PlayerState.JUMP_FALL;
          if (this.player.y >= groundTop && this.player.vy >= 0) {
            this.player.y = groundTop;
            this.player.vy = 0;
            this.player.grounded = true;
            this.playerState = PlayerState.LAND;
            this.player.rotation = this.terrainSlope(playerWorldX, this.player.screenX);
          }
        } else {
          this.player.y = groundTop;
          this.player.rotation = this.terrainSlope(playerWorldX, this.player.screenX);
          this.playerState = this.playerState === PlayerState.LAND
            ? PlayerState.SKI
            : this.playerState;
        }
      }

      while (this.nextObstacleX < this.distance + area.width + 180) {
        this.spawnObstacle();
      }
      this.obstacles = this.obstacles.filter((obstacle) =>
        obstacle.worldX > this.distance - 100
      );

      const playerBox = {
        x: this.player.screenX + 9,
        y: this.player.y + 8,
        width: this.player.width - 18,
        height: this.player.height - 12
      };
      if (this.deathTimer > 0 || this.invincibleTimer > 0) return;
      for (const obstacle of this.obstacles) {
        if (obstacle.kind !== 'rock') continue;
        const x = area.x + obstacle.worldX - this.distance;
        const y = this.terrainY(obstacle.worldX, x) - obstacle.height;
        if (playerBox.x < x + obstacle.width &&
            playerBox.x + playerBox.width > x &&
            playerBox.y < y + obstacle.height &&
            playerBox.y + playerBox.height > y) {
          this.beginDeath();
          break;
        }
      }
    }

    beginDeath() {
      if (this.deathTimer > 0 || this.invincibleTimer > 0) return;
      this.deathTimer = 1.15;
      this.deathCount += 1;
      this.playerState = PlayerState.HIT;
      this.player.vy = -180;
      this.player.grounded = false;
      this.horizontalInput.left = false;
      this.horizontalInput.right = false;
      this.onPlayerDeath({
        score: this.score,
        distance: this.distance,
        deathCount: this.deathCount
      });
    }

    respawnFromTopLeft() {
      const area = this.viewport();
      const bounds = this.horizontalBounds();
      this.player.screenX = Math.max(bounds.min, area.x + 82);
      this.player.targetScreenX = this.player.screenX;
      this.player.y = area.y + 18;
      this.player.vy = 0;
      this.player.grounded = false;
      this.player.rotation = 0;
      this.playerState = PlayerState.RESPAWN_FALL;
      this.invincibleTimer = 3;
    }

    spawnObstacle() {
      const isTree = this.random() > 0.57;
      const width = isTree ? 38 : 46;
      const height = isTree ? 76 : 36;
      this.obstacles.push({
        id: ++this.obstacleSerial,
        kind: isTree ? 'tree' : 'rock',
        worldX: this.nextObstacleX,
        width,
        height
      });
      const reactionTime = 1.05 + this.random() * 0.85;
      this.nextObstacleX += Math.max(360, this.speed * reactionTime);
    }

    drawTerrain(ctx, area) {
      ctx.beginPath();
      ctx.moveTo(area.x, area.y + area.height);
      for (let x = area.x; x <= area.x + area.width + 12; x += 12) {
        const worldX = this.distance + x - area.x;
        ctx.lineTo(x, this.terrainY(worldX, x));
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
        height: area.height * 0.2,
        period: 440,
        parallax: 0.035,
        color: 'rgba(91, 139, 171, 0.28)'
      });
      drawLayer({
        baseRatio: 0.59,
        height: area.height * 0.16,
        period: 330,
        parallax: 0.075,
        color: 'rgba(149, 194, 216, 0.38)'
      });
    }

    draw(ctx) {
      const area = this.viewport();
      ctx.save();
      const sky = ctx.createLinearGradient(0, area.y, 0, area.y + area.height);
      sky.addColorStop(0, 'rgba(81, 166, 215, 0.2)');
      sky.addColorStop(1, 'rgba(209, 241, 255, 0.08)');
      ctx.fillStyle = sky;
      ctx.fillRect(area.x, area.y, area.width, area.height);
      this.drawMountains(ctx, area);
      this.drawTerrain(ctx, area);

      for (const obstacle of this.obstacles) {
        const x = area.x + obstacle.worldX - this.distance;
        if (x < area.x - 80 || x > area.x + area.width + 80) continue;
        const ground = this.terrainY(obstacle.worldX, x);
        if (obstacle.kind === 'tree') {
          ctx.globalAlpha = 0.72;
          ctx.fillStyle = '#6b4229';
          ctx.fillRect(x + 15, ground - 34, 8, 34);
          ctx.fillStyle = '#287a62';
          ctx.beginPath();
          ctx.moveTo(x + 19, ground - obstacle.height);
          ctx.lineTo(x, ground - 25);
          ctx.lineTo(x + obstacle.width, ground - 25);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = '#71818a';
          ctx.beginPath();
          ctx.roundRect(x, ground - obstacle.height, obstacle.width, obstacle.height, 12);
          ctx.fill();
          ctx.fillStyle = '#aebbc1';
          ctx.fillRect(x + 9, ground - obstacle.height + 8, obstacle.width - 20, 5);
        }
      }

      ctx.save();
      ctx.translate(
        this.player.screenX + this.player.width / 2,
        this.player.y + this.player.height / 2
      );
      ctx.rotate(this.playerState === PlayerState.HIT
        ? this.player.rotation + 0.8
        : this.player.rotation);
      if (this.invincibleTimer > 0 && this.deathTimer === 0) {
        ctx.globalAlpha = Math.floor(this.invincibleTimer * 10) % 2 === 0 ? 0.38 : 1;
      }
      ctx.strokeStyle = '#e6533d';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-30, 30);
      ctx.lineTo(34, 34);
      ctx.stroke();
      ctx.imageSmoothingEnabled = false;
      const image = this.resolvePose(
        this.playerState,
        basePoseForPlayerState(this.playerState)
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

      ctx.fillStyle = 'rgba(20, 42, 58, 0.82)';
      ctx.fillRect(area.x + 18, area.y + 18, 250, 70);
      ctx.fillStyle = '#effbff';
      ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(
        `滑雪大冒险 · ${Math.floor(this.distance)}m · ${this.score}`,
        area.x + 32,
        area.y + 48
      );
      ctx.font = '13px "Microsoft YaHei UI", sans-serif';
      const message = this.state === GameState.READY
        ? '点击或按空格出发 · ← → 左右移动'
        : this.deathTimer > 0
          ? '撞到岩石 · 正在复活…'
          : this.invincibleTimer > 0
            ? `复活无敌 ${this.invincibleTimer.toFixed(1)} 秒`
            : '空格跳跃 · ← → 左右移动 · Esc 退出';
      ctx.fillText(message, area.x + 32, area.y + 72);
      ctx.restore();
    }

    publicPose() {
      return {
        scenePose: this.playerState,
        basePose: basePoseForPlayerState(this.playerState),
        transform: {
          x: this.player.screenX + this.player.width / 2,
          y: this.player.y + this.player.height / 2,
          vx: 0,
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
        }
      };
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
            (obstacle.kind !== 'tree' && obstacle.kind !== 'rock') ||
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
      const wasFresh = this.sceneTick === 0 && this.state === GameState.READY;
      this.sceneTick = snapshot.sceneTick;
      this.state = snapshot.gameState;
      this.elapsed = snapshot.elapsed;
      this.distance = snapshot.distance;
      this.score = Number.isFinite(snapshot.score)
        ? Number(snapshot.score)
        : Math.floor(this.distance / 10 + this.elapsed * 3);
      this.speed = snapshot.speed;
      this.nextObstacleX = snapshot.nextObstacleX;
      this.obstacleSerial = snapshot.obstacleSerial;
      this.obstacles = obstacles;
      this.random.setState(snapshot.randomState);
      this.accumulator = 0;
      if (wasFresh) {
        this.resetPlayer();
        this.invincibleTimer = 3;
      } else if (this.player.grounded && this.deathTimer === 0) {
        const area = this.viewport();
        const playerWorldX = this.distance + this.player.screenX - area.x;
        this.player.y = this.terrainY(playerWorldX, this.player.screenX) -
          this.player.height;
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
        invincibleTimer: this.invincibleTimer,
        deathCount: this.deathCount,
        player: { ...this.player },
        obstacles: this.obstacles.map((obstacle) => ({ ...obstacle }))
      };
    }
  }

  return {
    GameState,
    PlayerState,
    SkiAdventureGame,
    seededRandom,
    terrainNoise,
    DOWNHILL_GRADE,
    SKI_SPEED,
    TERRAIN_BASE_RATIO
  };
});
