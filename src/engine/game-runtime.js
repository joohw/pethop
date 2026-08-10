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
      sceneStateIntervalSeconds = 0.2,
      onExit = () => {}
    }) {
      this.registry = registry;
      this.publish = publish;
      this.makeSessionId = makeSessionId;
      this.localPetId = localPetId;
      this.sceneStateIntervalSeconds = sceneStateIntervalSeconds;
      this.onExit = onExit;
      this.active = null;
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
        localEventSeq: 0,
        remoteEventSeq: new Map(),
        latestSceneTick: -1,
        sceneAuthorityPetId: options.authorityPetId || this.localPetId,
        publishesSceneState: options.publishSceneState ?? options.announce !== false,
        sceneStateElapsed: 0,
        pets,
        game
      };
      game.start?.();
      if (options.announce !== false) {
        this.emit('session.start', { seed, rules: game.rules?.() || {} });
        this.publishSceneState();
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
        this.emit('input', normalized);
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
      if (!this.active.publishesSceneState) return;
      this.active.sceneStateElapsed += Math.max(0, Number(dt) || 0);
      if (this.active.sceneStateElapsed < this.sceneStateIntervalSeconds) return;
      this.active.sceneStateElapsed %= this.sceneStateIntervalSeconds;
      this.publishSceneState();
    }

    publishSceneState() {
      if (!this.active?.publishesSceneState ||
          typeof this.active.game.exportSceneState !== 'function') return false;
      const snapshot = this.active.game.exportSceneState();
      const sceneTick = Number(snapshot?.sceneTick);
      if (!snapshot || !Number.isInteger(sceneTick) || sceneTick < 0) return false;
      this.emit('state', {
        scope: 'scene',
        authority: 'creator',
        version: 1,
        sceneTick,
        snapshot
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

    join(event) {
      if (!event || event.kind !== 'session.start' ||
          !this.registry.has(event.gameId) ||
          typeof event.sessionId !== 'string' ||
          !event.sessionId) return false;
      if (this.active?.gameId === event.gameId &&
          this.active?.sessionId === event.sessionId) {
        return this.receive(event);
      }
      const seed = Number(event.payload?.seed);
      this.start(event.gameId, {
        announce: false,
        sessionId: event.sessionId,
        authorityPetId: event.actorPetId || null,
        publishSceneState: false,
        ...(Number.isInteger(seed) ? { seed } : {})
      });
      this.receive(event);
      this.emit('session.join', {
        creatorPetId: event.actorPetId || null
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
      const actorKey = String(event.actorPetId || event.actorOwnerId || 'remote');
      const sequence = Number(event.seq);
      const previous = this.active.remoteEventSeq.get(actorKey) || 0;
      if (!Number.isInteger(sequence) || sequence <= previous) return false;
      this.active.remoteEventSeq.set(actorKey, sequence);
      if (event.kind === 'session.end') {
        this.stop('remote-ended');
        return true;
      }
      if (event.kind === 'session.start' || event.kind === 'session.join') {
        if (event.kind === 'session.start' && event.actorPetId) {
          this.active.sceneAuthorityPetId = event.actorPetId;
        }
        return true;
      }
      if (event.kind === 'state' && event.payload?.scope === 'scene') {
        const tick = Number(event.payload.sceneTick);
        if (event.payload.authority !== 'creator' ||
            actorKey !== this.active.sceneAuthorityPetId ||
            !Number.isInteger(tick) ||
            tick <= this.active.latestSceneTick ||
            event.payload.version !== 1 ||
            typeof this.active.game.applySceneState !== 'function' ||
            event.payload.snapshot?.sceneTick !== tick) return false;
        const accepted = this.active.game.applySceneState(event.payload.snapshot);
        if (accepted) this.active.latestSceneTick = tick;
        return accepted;
      }
      if (event.kind === 'input') {
        let input;
        try {
          input = normalizeSceneInput(event.payload);
        } catch {
          return false;
        }
        const petId = actorKey;
        const context = {
          source: 'remote',
          petId,
          ownerId: event.actorOwnerId || null,
          pets: this.active.pets,
          seq: sequence
        };
        this.active.pets.ensure(petId, {
          ownerId: context.ownerId,
          local: false
        });
        const accepted = this.dispatchInput(input, context);
        if (accepted) {
          this.active.pets.applyInput(petId, input, {
            ownerId: context.ownerId,
            local: false
          });
        }
        return accepted;
      }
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
