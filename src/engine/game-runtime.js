(function exposeGameRuntime(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetGameRuntime = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const SessionState = Object.freeze({
    READY: 'ready',
    PLAYING: 'playing',
    PAUSED: 'paused',
    FINISHED: 'finished'
  });
  const InputPhase = Object.freeze({
    TRIGGER: 'trigger',
    START: 'start',
    STOP: 'stop',
    CHANGE: 'change'
  });
  const INPUT_PHASES = new Set(Object.values(InputPhase));

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function blinkOpacity(seconds, frequency = 10) {
    const remaining = Math.max(0, finiteNumber(seconds));
    if (remaining === 0) return 1;
    return Math.floor(remaining * Math.max(1, finiteNumber(frequency, 10))) % 2 === 0
      ? 0.38
      : 1;
  }

  class SceneCoordinateSystem {
    constructor({
      version = 1,
      encodePosition = (transform) => ({
        x: finiteNumber(transform?.x),
        y: finiteNumber(transform?.y),
        vx: finiteNumber(transform?.vx),
        vy: finiteNumber(transform?.vy)
      }),
      decodePosition = (transform) => ({
        x: finiteNumber(transform?.x),
        y: finiteNumber(transform?.y),
        vx: finiteNumber(transform?.vx),
        vy: finiteNumber(transform?.vy)
      })
    } = {}) {
      if (!Number.isInteger(version) || version < 1) {
        throw new TypeError('A scene coordinate system requires a positive version');
      }
      if (typeof encodePosition !== 'function' || typeof decodePosition !== 'function') {
        throw new TypeError('A scene coordinate system requires encode/decode functions');
      }
      this.version = version;
      this.encodePosition = encodePosition;
      this.decodePosition = decodePosition;
    }

    encode(transform = {}) {
      const position = this.encodePosition(transform) || {};
      return {
        coordinateVersion: this.version,
        x: finiteNumber(position.x),
        y: finiteNumber(position.y),
        vx: finiteNumber(position.vx),
        vy: finiteNumber(position.vy),
        rotation: finiteNumber(transform.rotation),
        direction: finiteNumber(transform.direction, 1) < 0 ? -1 : 1,
        width: Math.max(0, finiteNumber(transform.width)),
        height: Math.max(0, finiteNumber(transform.height)),
        scaleX: finiteNumber(transform.scaleX, 1),
        scaleY: finiteNumber(transform.scaleY, 1),
        opacity: Math.max(0, Math.min(1, finiteNumber(transform.opacity, 1)))
      };
    }

    decode(transform = {}) {
      if (Number(transform.coordinateVersion) !== this.version) return null;
      const position = this.decodePosition(transform);
      if (!position) return null;
      return {
        ...transform,
        x: finiteNumber(position.x),
        y: finiteNumber(position.y),
        vx: finiteNumber(position.vx),
        vy: finiteNumber(position.vy)
      };
    }
  }

  class SceneAvatarBinding {
    constructor({
      entity,
      scenePose,
      basePose,
      velocity,
      rotation,
      direction,
      opacity,
      collider
    }) {
      if (!entity) throw new TypeError('A scene avatar requires an entity');
      if (typeof scenePose !== 'function' || typeof basePose !== 'function') {
        throw new TypeError('A scene avatar requires scenePose and basePose readers');
      }
      this.entity = entity;
      this.readScenePose = scenePose;
      this.readBasePose = basePose;
      this.readVelocity = velocity;
      this.readRotation = rotation;
      this.readDirection = direction;
      this.readOpacity = opacity;
      this.readCollider = collider;
    }

    snapshot() {
      const entity = typeof this.entity === 'function' ? this.entity() : this.entity;
      if (!entity || typeof entity !== 'object') return null;
      const width = Math.max(0, finiteNumber(entity.width));
      const height = Math.max(0, finiteNumber(entity.height));
      const scenePose = this.readScenePose(entity);
      const basePose = this.readBasePose(scenePose, entity);
      const velocity = this.readVelocity?.(entity) || entity;
      const collider = this.readCollider?.(entity) || {
        radiusX: width / 2,
        radiusY: height / 2,
        offsetX: 0,
        offsetY: 0
      };
      return {
        scenePose,
        basePose,
        transform: {
          x: finiteNumber(entity.x) + width / 2,
          y: finiteNumber(entity.y) + height / 2,
          vx: finiteNumber(velocity.vx),
          vy: finiteNumber(velocity.vy),
          rotation: finiteNumber(this.readRotation?.(entity), finiteNumber(entity.rotation)),
          direction: finiteNumber(this.readDirection?.(entity), 1) < 0 ? -1 : 1,
          width,
          height,
          opacity: Math.max(0, Math.min(1,
            finiteNumber(this.readOpacity?.(entity), 1)
          ))
        },
        collider
      };
    }
  }

  class ScenePetRegistry {
    constructor() {
      this.pets = new Map();
    }

    ensure(petId, metadata = {}) {
      if (typeof petId !== 'string' || !petId || petId.length > 100) {
        throw new Error('A scene pet requires a valid petId');
      }
      let pet = this.pets.get(petId);
      if (!pet) {
        pet = {
          petId,
          ownerId: metadata.ownerId || null,
          local: Boolean(metadata.local),
          connected: true,
          controls: new Map()
        };
        this.pets.set(petId, pet);
      } else {
        Object.assign(pet, metadata, { petId, connected: true });
      }
      return pet;
    }

    remove(petId) {
      return this.pets.delete(petId);
    }

    get(petId) {
      return this.pets.get(petId) || null;
    }

    applyInput(petId, input, metadata = {}) {
      const pet = this.ensure(petId, metadata);
      if (input.phase === InputPhase.STOP) {
        pet.controls.delete(input.control);
      } else if (input.phase === InputPhase.START || input.phase === InputPhase.CHANGE) {
        pet.controls.set(input.control, {
          phase: input.phase,
          value: input.value,
          data: input.data
        });
      }
      pet.lastInput = input;
      return pet;
    }

    values() {
      return this.pets.values();
    }
  }

  class GameRegistry {
    constructor() {
      this.factories = new Map();
    }

    register(gameId, factory) {
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(gameId)) {
        throw new Error(`Invalid game id: ${gameId}`);
      }
      if (typeof factory !== 'function') throw new TypeError('Game factory must be a function');
      if (this.factories.has(gameId)) throw new Error(`Game already registered: ${gameId}`);
      this.factories.set(gameId, factory);
    }

    create(gameId, options = {}) {
      const factory = this.factories.get(gameId);
      if (!factory) throw new Error(`Unknown game: ${gameId}`);
      return factory(options);
    }

    has(gameId) {
      return this.factories.has(gameId);
    }
  }

  function isSameSceneSession(active, value) {
    return Boolean(
      active &&
      active.gameId !== 'default' &&
      value &&
      value.sceneId === active.gameId &&
      value.sessionId === active.sessionId
    );
  }

  class RemoteScenePoseBuffer {
    constructor() {
      this.poses = new Map();
    }

    update(pose) {
      if (!pose ||
          typeof pose.petId !== 'string' ||
          !pose.petId ||
          typeof pose.sceneId !== 'string' ||
          typeof pose.sessionId !== 'string') return false;
      const previous = this.poses.get(pose.petId);
      if (previous && Number(pose.seq) <= Number(previous.seq)) return false;
      this.poses.set(pose.petId, pose);
      return true;
    }

    remove(petId) {
      return this.poses.delete(petId);
    }

    get(petId) {
      return this.poses.get(petId) || null;
    }

    all() {
      return [...this.poses.values()];
    }

    clearSession(gameId, sessionId) {
      for (const [petId, pose] of this.poses) {
        if (pose.sceneId === gameId && pose.sessionId === sessionId) {
          this.poses.delete(petId);
        }
      }
    }

    matching(active) {
      return [...this.poses.values()].filter((pose) =>
        isSameSceneSession(active, pose)
      );
    }
  }

  class GameModeRuntime {
    constructor({
      registry,
      publish = () => {},
      makeSessionId = defaultSessionId,
      localPetId = 'local',
      authorityFrameIntervalSeconds = 0.05,
      checkpointIntervalSeconds = 1,
      onAuthorityFrame = () => {},
      onExit = () => {}
    }) {
      this.registry = registry;
      this.publish = publish;
      this.makeSessionId = makeSessionId;
      this.localPetId = localPetId;
      this.authorityFrameIntervalSeconds = authorityFrameIntervalSeconds;
      this.checkpointIntervalSeconds = checkpointIntervalSeconds;
      this.onAuthorityFrame = onAuthorityFrame;
      this.onExit = onExit;
      this.active = null;
    }

    setLocalPetId(petId) {
      if (typeof petId !== 'string' || !petId || petId.length > 100) return false;
      this.localPetId = petId;
      return true;
    }

    start(gameId, options = {}) {
      this.stop('replaced');
      const sessionId = options.sessionId || this.makeSessionId();
      const seed = Number.isInteger(options.seed) ? options.seed >>> 0 : randomSeed();
      const pets = new ScenePetRegistry();
      pets.ensure(this.localPetId, { local: true });
      const game = this.registry.create(gameId, {
        ...options,
        sessionId,
        seed,
        actorIndex: 0,
        pets,
        requestExit: (reason = 'scene-complete') => {
          if (this.active?.sessionId !== sessionId) return false;
          this.exit(reason);
          return true;
        }
      });
      this.active = {
        gameId,
        sessionId,
        seed,
        localEventSeq: 0,
        localInputSeq: 0,
        remoteEventSeq: new Map(),
        latestSceneTick: -1,
        authorityPetId: options.authorityPetId || this.localPetId,
        authorityEpoch: Number(options.authorityEpoch) || 1,
        authorityFrameElapsed: 0,
        checkpointElapsed: 0,
        participants: new Set([this.localPetId]),
        authorityActors: new Map(),
        pendingLocalInputs: [],
        latestAuthorityActors: new Map(),
        pets,
        game
      };
      game.start?.();
      if (options.announce !== false) {
        this.emit('session.start', {
          seed,
          fixedHz: 120,
          rules: game.rules?.() || {}
        });
        this.publishCheckpoint();
      }
      return this.active;
    }

    exit(reason = 'scene-complete') {
      if (!this.active) return false;
      const current = this.active;
      this.stop(reason);
      this.onExit?.({
        gameId: current.gameId,
        sessionId: current.sessionId,
        reason
      });
      return true;
    }

    stop(reason = 'user-exit') {
      if (!this.active) return;
      const current = this.active;
      if (current.gameId !== 'default' &&
          reason !== 'remote-ended') {
        this.emit('session.end', { reason });
      }
      current.game.stop?.(reason);
      this.active = null;
    }

    input(input) {
      if (!this.active) return false;
      const normalized = normalizeSceneInput(input);
      const context = {
        source: 'local',
        petId: this.localPetId,
        pets: this.active.pets
      };
      const accepted = this.dispatchInput(normalized, context);
      if (accepted) {
        this.active.pets.applyInput(this.localPetId, normalized, { local: true });
        const clientSeq = ++this.active.localInputSeq;
        const targetTick = Math.max(0, Number(this.active.game.sceneTick) || 0) + 2;
        if (!this.isAuthority()) {
          this.active.pendingLocalInputs.push({ clientSeq, targetTick, input: normalized });
        }
        this.emit('input', {
          ...normalized,
          clientSeq,
          targetTick,
          authorityPetId: this.active.authorityPetId,
          authorityEpoch: this.active.authorityEpoch
        });
      }
      return accepted;
    }

    dispatchInput(input, context) {
      if (!this.active) return false;
      if (typeof this.active.game.handleInput !== 'function') return false;
      return this.active.game.handleInput(input, context) !== false;
    }

    update(dt) {
      if (!this.active) return;
      this.active.game.update?.(dt);
      if (!this.active) return;
      if (!this.isAuthority()) return;
      for (const actor of this.active.authorityActors.values()) {
        actor.game.update?.(dt);
        const tick = Number(actor.game.sceneTick) || 0;
        const acknowledged = actor.pendingInputs
          .filter((pending) => pending.targetTick <= tick);
        if (acknowledged.length > 0) {
          actor.lastClientSeq = Math.max(
            actor.lastClientSeq,
            ...acknowledged.map((pending) => pending.clientSeq)
          );
          actor.pendingInputs = actor.pendingInputs.filter((pending) => pending.targetTick > tick);
        }
      }
      const elapsed = Math.max(0, Number(dt) || 0);
      this.active.authorityFrameElapsed += elapsed;
      this.active.checkpointElapsed += elapsed;
      if (this.active.authorityFrameElapsed >= this.authorityFrameIntervalSeconds) {
        this.active.authorityFrameElapsed %= this.authorityFrameIntervalSeconds;
        this.publishAuthorityFrame();
      }
      if (this.active.checkpointElapsed >= this.checkpointIntervalSeconds) {
        this.active.checkpointElapsed %= this.checkpointIntervalSeconds;
        this.publishCheckpoint();
      }
    }

    isAuthority() {
      return Boolean(this.active && this.active.authorityPetId === this.localPetId);
    }

    authorityEnvelope() {
      return {
        authorityPetId: this.active.authorityPetId,
        authorityEpoch: this.active.authorityEpoch
      };
    }

    actorPose(game, petId, ownerId = null) {
      const pose = game.sceneAvatar?.snapshot?.() || game.publicPose?.();
      const state = game.exportActorState?.();
      if (!pose?.transform || !state || !game.coordinates?.encode) return null;
      return {
        petId,
        ownerId,
        state,
        pose: {
          scenePose: pose.scenePose,
          basePose: pose.basePose,
          transform: game.coordinates.encode(pose.transform)
        }
      };
    }

    authorityActorRecords() {
      if (!this.active) return [];
      const local = this.actorPose(this.active.game, this.localPetId);
      if (local) local.ackClientSeq = this.active.localInputSeq;
      const actors = local ? [local] : [];
      for (const [petId, actor] of this.active.authorityActors) {
        const record = this.actorPose(actor.game, petId, actor.ownerId);
        if (!record) continue;
        record.ackClientSeq = actor.lastClientSeq;
        actors.push(record);
      }
      return actors;
    }

    publishAuthorityFrame() {
      if (!this.isAuthority()) return false;
      const sceneTick = Number(this.active.game.sceneTick);
      if (!Number.isInteger(sceneTick) || sceneTick < 0) return false;
      const actors = this.authorityActorRecords();
      this.emit('authority.frame', {
        ...this.authorityEnvelope(),
        sceneTick,
        actors
      });
      this.onAuthorityFrame?.({
        gameId: this.active.gameId,
        sessionId: this.active.sessionId,
        sceneTick,
        actors
      });
      return true;
    }

    publishCheckpoint() {
      if (!this.isAuthority() ||
          typeof this.active.game.exportSceneState !== 'function') return false;
      const world = this.active.game.exportSceneState();
      const sceneTick = Number(world?.sceneTick);
      if (!world || !Number.isInteger(sceneTick) || sceneTick < 0) return false;
      const actors = this.authorityActorRecords();
      this.emit('checkpoint', {
        ...this.authorityEnvelope(),
        checkpointVersion: 1,
        sceneTick,
        world,
        actors
      });
      this.onAuthorityFrame?.({
        gameId: this.active.gameId,
        sessionId: this.active.sessionId,
        sceneTick,
        actors
      });
      return true;
    }

    publishSceneEvent(eventType, data = {}) {
      if (!this.isAuthority() || !/^[a-z][a-z0-9.-]{0,63}$/.test(eventType)) return false;
      this.emit('scene.event', {
        ...this.authorityEnvelope(),
        sceneTick: Math.max(0, Number(this.active.game.sceneTick) || 0),
        eventType,
        data
      });
      return true;
    }

    draw(context) {
      this.active?.game.draw?.(context);
    }

    drawRemoteAccessory(context, remote) {
      if (!this.active || remote?.sceneId !== this.active.gameId ||
          remote?.sessionId !== this.active.sessionId) return false;
      if (typeof this.active.game.drawRemoteAccessory !== 'function') return false;
      this.active.game.drawRemoteAccessory(context, remote);
      return true;
    }

    publicPose() {
      if (!this.active) return null;
      const pose = this.active.game.sceneAvatar?.snapshot?.() ||
        this.active.game.publicPose?.();
      if (!pose) return null;
      return {
        sceneId: this.active.gameId,
        sessionId: this.active.sessionId,
        ...pose
      };
    }

    publicNetworkPose() {
      const pose = this.publicPose();
      if (!pose?.transform || !this.active?.game?.coordinates?.encode) return null;
      return {
        ...pose,
        transform: this.active.game.coordinates.encode(pose.transform)
      };
    }

    decodeRemoteTransform(pose) {
      if (!this.active || !pose ||
          pose.sceneId !== this.active.gameId ||
          pose.sessionId !== this.active.sessionId ||
          !this.active.game.coordinates?.decode) return null;
      return this.active.game.coordinates.decode(pose.transform);
    }

    publicCamera() {
      if (!this.active || typeof this.active.game.publicCamera !== 'function') return null;
      const camera = this.active.game.publicCamera();
      if (!camera || !Number.isFinite(Number(camera.x)) ||
          !Number.isFinite(Number(camera.y))) return null;
      return {
        x: Number(camera.x),
        y: Number(camera.y),
        vx: Number(camera.vx) || 0,
        vy: Number(camera.vy) || 0
      };
    }

    resolveActorCollisions(localEntity, candidates, context = {}) {
      const game = this.active?.game || null;
      if (typeof game?.resolveActorCollisions !== 'function') return [];
      const contacts = game.resolveActorCollisions({
        localEntity,
        candidates,
        ...context,
        gameId: this.active?.gameId || null,
        sessionId: this.active?.sessionId || null
      });
      return Array.isArray(contacts) ? contacts : [];
    }

    nextAuthorityActorIndex(preferred = null) {
      const used = new Set([0]);
      for (const actor of this.active?.authorityActors.values() || []) {
        if (Number.isInteger(actor.actorIndex)) used.add(actor.actorIndex);
      }
      if (Number.isInteger(preferred) && preferred > 0 && preferred <= 15 &&
          !used.has(preferred)) return preferred;
      for (let index = 1; index <= 15; index += 1) {
        if (!used.has(index)) return index;
      }
      return 15;
    }

    ensureAuthorityActor(petId, ownerId = null, actorState = null) {
      if (!this.isAuthority() || !petId || petId === this.localPetId) return null;
      const existing = this.active.authorityActors.get(petId);
      if (existing) {
        if (ownerId) existing.ownerId = ownerId;
        if (actorState) existing.game.applyActorState?.(actorState);
        return existing;
      }
      const pets = new ScenePetRegistry();
      pets.ensure(petId, { ownerId, local: true });
      const actorIndex = this.nextAuthorityActorIndex(actorState?.actorIndex);
      const game = this.registry.create(this.active.gameId, {
        sessionId: this.active.sessionId,
        seed: this.active.seed,
        actorIndex,
        pets,
        authorityReplica: true,
        requestExit: () => false
      });
      game.start?.();
      const world = this.active.game.exportSceneState?.();
      if (world) game.applySceneState?.(world);
      if (actorState) game.applyActorState?.(
        actorState.actorIndex === undefined ? actorState : { ...actorState, actorIndex }
      );
      const actor = {
        ownerId,
        actorIndex,
        game,
        lastClientSeq: 0,
        pendingInputs: []
      };
      this.active.authorityActors.set(petId, actor);
      return actor;
    }

    applyAuthorityActors(actors, sceneTick) {
      if (!Array.isArray(actors)) return false;
      for (const actor of actors) {
        if (!actor || typeof actor.petId !== 'string' ||
            !actor.state || !actor.pose?.transform) return false;
      }
      for (const actor of actors) {
        this.active.latestAuthorityActors.set(actor.petId, actor);
        this.active.participants.add(actor.petId);
        if (actor.petId === this.localPetId) {
          if (!this.isAuthority()) {
            const predictedTick = Number(this.active.game.sceneTick) || 0;
            this.active.game.applyActorState?.(actor.state);
            this.active.game.sceneTick = Math.max(
              predictedTick,
              Number(this.active.game.sceneTick) || 0
            );
            const acknowledged = Number(actor.ackClientSeq) || 0;
            this.active.pendingLocalInputs = this.active.pendingLocalInputs
              .filter((pending) => pending.clientSeq > acknowledged);
            for (const pending of this.active.pendingLocalInputs) {
              this.dispatchInput(pending.input, {
                source: 'prediction-replay',
                petId: this.localPetId,
                pets: this.active.pets
              });
            }
          }
        } else if (this.isAuthority()) {
          this.ensureAuthorityActor(actor.petId, actor.ownerId, actor.state);
        }
      }
      this.onAuthorityFrame?.({
        gameId: this.active.gameId,
        sessionId: this.active.sessionId,
        sceneTick,
        actors
      });
      return true;
    }

    join(event) {
      if (!event || event.kind !== 'session.start' ||
          !this.registry.has(event.gameId) ||
          typeof event.sessionId !== 'string' ||
          !event.sessionId) return false;
      if (this.active?.gameId === event.gameId &&
          this.active?.sessionId === event.sessionId) {
        this.receive(event);
        this.emit('session.join', {});
        return true;
      }
      const seed = Number(event.payload?.seed);
      const authorityEpoch = Number(event.payload?.authorityEpoch);
      this.start(event.gameId, {
        announce: false,
        sessionId: event.sessionId,
        authorityPetId: event.payload?.authorityPetId,
        ...(Number.isInteger(authorityEpoch) ? { authorityEpoch } : {}),
        ...(Number.isInteger(seed) ? { seed } : {})
      });
      this.receive(event);
      this.emit('session.join', {});
      this.active.participants.add(event.payload.authorityPetId);
      return true;
    }

    acceptAuthorityChange(event) {
      const epoch = Number(event.payload?.authorityEpoch);
      if (!Number.isInteger(epoch) || epoch <= this.active.authorityEpoch ||
          !event.payload?.authorityPetId) return false;
      this.active.authorityEpoch = epoch;
      this.active.authorityPetId = event.payload.authorityPetId;
      this.active.latestSceneTick = -1;
      this.active.participants = new Set(event.payload.participants || [
        this.localPetId,
        event.payload.authorityPetId
      ]);
      this.active.authorityActors.clear();
      if (this.isAuthority()) {
        for (const petId of this.active.participants) {
          if (petId === this.localPetId) continue;
          const known = this.active.latestAuthorityActors.get(petId);
          this.ensureAuthorityActor(petId, known?.ownerId, known?.state);
        }
        this.publishCheckpoint();
      }
      return true;
    }

    applyCheckpoint(event) {
      const payload = event.payload;
      const tick = Number(payload.sceneTick);
      if (payload.checkpointVersion !== 1 ||
          event.actorPetId !== this.active.authorityPetId ||
          payload.authorityPetId !== this.active.authorityPetId ||
          Number(payload.authorityEpoch) !== this.active.authorityEpoch ||
          !Number.isInteger(tick) || tick < this.active.latestSceneTick ||
          payload.world?.sceneTick !== tick ||
          typeof this.active.game.applySceneState !== 'function') return false;
      const accepted = this.active.game.applySceneState(payload.world);
      if (!accepted || !this.applyAuthorityActors(payload.actors, tick)) return false;
      this.active.latestSceneTick = tick;
      return true;
    }

    applyAuthorityFrame(event) {
      const payload = event.payload;
      const tick = Number(payload.sceneTick);
      if (event.actorPetId !== this.active.authorityPetId ||
          payload.authorityPetId !== this.active.authorityPetId ||
          Number(payload.authorityEpoch) !== this.active.authorityEpoch ||
          !Number.isInteger(tick) || tick <= this.active.latestSceneTick) return false;
      if (!this.applyAuthorityActors(payload.actors, tick)) return false;
      this.active.latestSceneTick = tick;
      return true;
    }

    queueAuthorityInput(event) {
      if (!this.isAuthority() ||
          event.actorPetId === this.localPetId ||
          event.payload.authorityPetId !== this.localPetId ||
          Number(event.payload.authorityEpoch) !== this.active.authorityEpoch) return false;
      let input;
      try {
        input = normalizeSceneInput(event.payload);
      } catch {
        return false;
      }
      const actor = this.ensureAuthorityActor(event.actorPetId, event.actorOwnerId);
      if (!actor) return false;
      const targetTick = Math.max(
        Number(actor.game.sceneTick) + 1,
        Number(event.payload.targetTick)
      );
      const queued = actor.game.queueAuthorityInput?.(input, targetTick, {
        petId: event.actorPetId,
        ownerId: event.actorOwnerId,
        clientSeq: Number(event.payload.clientSeq)
      });
      if (queued === false) return false;
      actor.pendingInputs.push({
        clientSeq: Number(event.payload.clientSeq),
        targetTick
      });
      return true;
    }

    emit(kind, payload) {
      if (!this.active) return;
      const event = {
        gameId: this.active.gameId,
        sessionId: this.active.sessionId,
        seq: ++this.active.localEventSeq,
        kind,
        payload
      };
      this.publish(event);
      return event;
    }

    receive(event) {
      if (!event || typeof event !== 'object') return false;
      if (!this.active ||
          event.gameId !== this.active.gameId ||
          event.sessionId !== this.active.sessionId) return false;
      if (event.kind === 'authority.change') return this.acceptAuthorityChange(event);
      if (event.kind === 'session.start') {
        const epoch = Number(event.payload?.authorityEpoch);
        if (!event.payload?.authorityPetId || !Number.isInteger(epoch) ||
            epoch < this.active.authorityEpoch) return false;
        const authorityChanged = epoch > this.active.authorityEpoch;
        if (authorityChanged) {
          this.active.latestSceneTick = -1;
          this.active.participants = new Set(event.payload.participants || [
            this.localPetId,
            event.payload.authorityPetId
          ]);
          this.active.authorityActors.clear();
        }
        this.active.authorityPetId = event.payload.authorityPetId;
        this.active.authorityEpoch = epoch;
        this.active.participants.add(event.payload.authorityPetId);
        if (authorityChanged && this.isAuthority()) {
          for (const petId of this.active.participants) {
            if (petId === this.localPetId) continue;
            const known = this.active.latestAuthorityActors.get(petId);
            this.ensureAuthorityActor(petId, known?.ownerId, known?.state);
          }
          this.publishCheckpoint();
        }
        return true;
      }
      const actorKey = String(event.actorPetId || event.actorOwnerId || 'remote');
      const sequence = Number(event.seq);
      const previous = this.active.remoteEventSeq.get(actorKey) || 0;
      if (!Number.isInteger(sequence) || sequence <= previous) return false;
      this.active.remoteEventSeq.set(actorKey, sequence);
      if (event.kind === 'session.end') {
        this.active.participants.delete(event.actorPetId);
        this.active.authorityActors.delete(event.actorPetId);
        return true;
      }
      if (event.kind === 'session.join') {
        this.active.participants.add(event.actorPetId);
        if (this.isAuthority()) {
          this.ensureAuthorityActor(event.actorPetId, event.actorOwnerId);
        }
        return true;
      }
      if (event.kind === 'checkpoint') return this.applyCheckpoint(event);
      if (event.kind === 'authority.frame') return this.applyAuthorityFrame(event);
      if (event.kind === 'input') return this.isAuthority()
        ? this.queueAuthorityInput(event)
        : true;
      if (event.kind === 'scene.event') return this.active.game.receive?.(event) !== false;
      return this.active.game.receive?.(event) !== false;
    }
  }

  function normalizeSceneInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('Scene input must be a structured object');
    }
    const value = input;
    const control = String(value.control || '');
    const phase = value.phase;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(control)) {
      throw new Error(`Invalid scene control: ${control}`);
    }
    if (!INPUT_PHASES.has(phase)) throw new Error(`Invalid input phase: ${phase}`);
    if (value.data !== undefined && (
      !value.data ||
      typeof value.data !== 'object' ||
      JSON.stringify(value.data).length > 4000
    )) {
      throw new Error('Invalid scene input data');
    }
    return {
      control,
      phase,
      ...(value.value !== undefined ? { value: value.value } : {}),
      ...(value.data !== undefined ? { data: value.data } : {})
    };
  }

  function defaultSessionId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function randomSeed() {
    return Math.floor(Math.random() * 0x100000000) >>> 0;
  }

  return {
    GameModeRuntime,
    GameRegistry,
    InputPhase,
    RemoteScenePoseBuffer,
    SceneCoordinateSystem,
    SceneAvatarBinding,
    ScenePetRegistry,
    SessionState,
    blinkOpacity,
    isSameSceneSession,
    normalizeSceneInput
  };
});
