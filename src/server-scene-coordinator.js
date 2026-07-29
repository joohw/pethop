const { normalizeSceneInput, ScenePetRegistry } = require('./game-runtime');
const { RunnerGame } = require('./runner-game');
const { SkiAdventureGame } = require('./ski-adventure-game');

const SERVER_SCENE_INTERVAL_MS = 50;
const SERVER_VIEWPORT = Object.freeze({
  x: 0,
  y: 0,
  width: 1280,
  height: 720
});

const GAME_FACTORIES = new Map([
  ['runner', (options) => new RunnerGame(options)],
  ['ski-adventure', (options) => new SkiAdventureGame(options)]
]);

class ServerSceneCoordinator {
  constructor({ publish = () => {} } = {}) {
    this.publish = publish;
    this.sessions = new Map();
    this.lastAdvanceAt = null;
  }

  start(event) {
    const factory = GAME_FACTORIES.get(event.gameId);
    if (!factory || this.sessions.has(event.gameId)) return false;
    const seed = Number(event.payload?.seed);
    const pets = new ScenePetRegistry();
    pets.ensure(event.actorPetId, {
      ownerId: event.actorOwnerId,
      local: false
    });
    const game = factory({
      seed: Number.isInteger(seed) ? seed >>> 0 : 0,
      sessionId: event.sessionId,
      viewport: () => SERVER_VIEWPORT,
      sprite: null,
      pets
    });
    const session = {
      gameId: event.gameId,
      sessionId: event.sessionId,
      participants: new Map([[
        event.actorPetId,
        { ownerId: event.actorOwnerId }
      ]]),
      pets,
      game
    };
    this.sessions.set(event.gameId, session);
    game.start?.();
    return true;
  }

  join(event) {
    const session = this.get(event.gameId, event.sessionId);
    if (!session) return false;
    session.participants.set(event.actorPetId, {
      ownerId: event.actorOwnerId
    });
    session.pets.ensure(event.actorPetId, {
      ownerId: event.actorOwnerId,
      local: false
    });
    return true;
  }

  input(event) {
    const session = this.get(event.gameId, event.sessionId);
    if (!session || !session.participants.has(event.actorPetId)) return false;
    let input;
    try {
      input = normalizeSceneInput(event.payload);
    } catch {
      return false;
    }
    const accepted = session.game.handleInput?.(input, {
      source: 'remote',
      petId: event.actorPetId,
      ownerId: event.actorOwnerId,
      pets: session.pets,
      seq: Number(event.seq)
    }) !== false;
    if (accepted) {
      session.pets.applyInput(event.actorPetId, input, {
        ownerId: event.actorOwnerId,
        local: false
      });
    }
    return accepted;
  }

  leave(gameId, sessionId, petId) {
    const session = this.get(gameId, sessionId);
    if (!session || !session.participants.delete(petId)) {
      return { accepted: false, ended: false };
    }
    session.pets.remove(petId);
    if (session.participants.size > 0) {
      return { accepted: true, ended: false };
    }
    session.game.stop?.('empty-server-scene');
    this.sessions.delete(gameId);
    return { accepted: true, ended: true };
  }

  removePet(petId) {
    const ended = [];
    for (const session of [...this.sessions.values()]) {
      const result = this.leave(session.gameId, session.sessionId, petId);
      if (result.ended) ended.push({
        gameId: session.gameId,
        sessionId: session.sessionId
      });
    }
    return ended;
  }

  stop(gameId, sessionId, reason = 'server-stop') {
    const session = this.get(gameId, sessionId);
    if (!session) return false;
    session.game.stop?.(reason);
    this.sessions.delete(gameId);
    return true;
  }

  stopAll(reason = 'server-stop') {
    for (const session of this.sessions.values()) {
      session.game.stop?.(reason);
    }
    this.sessions.clear();
    this.lastAdvanceAt = null;
  }

  advance(now = Date.now()) {
    if (this.lastAdvanceAt === null) {
      this.lastAdvanceAt = now;
      return;
    }
    const dt = Math.max(0, Math.min(0.25, (now - this.lastAdvanceAt) / 1000));
    this.lastAdvanceAt = now;
    this.advanceBy(dt);
  }

  advanceBy(dt) {
    if (!Number.isFinite(dt) || dt < 0) return false;
    for (const session of this.sessions.values()) {
      session.game.update?.(dt);
      this.publishSnapshot(session);
    }
    return true;
  }

  publishSnapshot(session) {
    const snapshot = session.game.exportSceneState?.();
    if (!snapshot || !Number.isInteger(snapshot.sceneTick)) return false;
    this.publish({
      gameId: session.gameId,
      sessionId: session.sessionId,
      payload: {
        scope: 'scene',
        authority: 'server',
        version: 1,
        sceneTick: snapshot.sceneTick,
        snapshot
      }
    });
    return true;
  }

  publishCurrent(gameId, sessionId) {
    const session = this.get(gameId, sessionId);
    return session ? this.publishSnapshot(session) : false;
  }

  get(gameId, sessionId) {
    const session = this.sessions.get(gameId);
    return session?.sessionId === sessionId ? session : null;
  }

  hasParticipant(gameId, sessionId, petId) {
    return Boolean(this.get(gameId, sessionId)?.participants.has(petId));
  }
}

module.exports = {
  SERVER_SCENE_INTERVAL_MS,
  SERVER_VIEWPORT,
  ServerSceneCoordinator
};
