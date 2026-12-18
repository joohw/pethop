(function exposeSceneContext(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSceneContext = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  const DEFAULT_SCENE_ID = 'default';
  const DEFAULT_SESSION_ID = 'desktop-default';
  const AuthorityMode = Object.freeze({
    OWNER: 'owner',
    SESSION_HOST: 'session-host'
  });
  const SceneLifecycle = Object.freeze({
    JOINING: 'joining',
    ACTIVE: 'active',
    LEAVING: 'leaving'
  });

  function sceneKey(sceneId, sessionId) {
    if (typeof sceneId !== 'string' || !sceneId ||
        typeof sessionId !== 'string' || !sessionId) {
      throw new TypeError('Scene key requires sceneId and sessionId');
    }
    return `${sceneId}:${sessionId}`;
  }

  function authorityModeForScene(sceneId) {
    return sceneId === DEFAULT_SCENE_ID
      ? AuthorityMode.OWNER
      : AuthorityMode.SESSION_HOST;
  }

  function createSceneContext({
    sceneId,
    sessionId,
    authorityPetId = null,
    authorityEpoch = 1,
    lifecycle = SceneLifecycle.ACTIVE
  }) {
    if (!Object.values(SceneLifecycle).includes(lifecycle)) {
      throw new TypeError(`Invalid scene lifecycle: ${lifecycle}`);
    }
    const authorityMode = authorityModeForScene(sceneId);
    return {
      key: sceneKey(sceneId, sessionId),
      sceneId,
      sessionId,
      authorityMode,
      authorityPetId: authorityMode === AuthorityMode.OWNER ? null : authorityPetId,
      authorityEpoch: authorityMode === AuthorityMode.OWNER
        ? 0
        : Math.max(1, Number(authorityEpoch) || 1),
      lifecycle
    };
  }

  function isSameSceneContext(left, right) {
    if (!left || !right) return false;
    const leftSceneId = left.sceneId || left.gameId;
    const rightSceneId = right.sceneId || right.gameId;
    return leftSceneId === rightSceneId && left.sessionId === right.sessionId;
  }

  class SceneReplicaStore {
    constructor() {
      this.desktop = new Map();
      this.presence = new Map();
      this.authority = new Map();
    }

    rememberDesktop(snapshot) {
      if (!snapshot?.petId) return false;
      const previous = this.desktop.get(snapshot.petId);
      if (previous && Number(snapshot.seq) <= Number(previous.seq) && !snapshot.asset) {
        return false;
      }
      this.desktop.set(snapshot.petId, previous && Number(snapshot.seq) <= Number(previous.seq)
        ? { ...previous, asset: snapshot.asset }
        : { ...snapshot, ...(snapshot.asset ? {} : { asset: previous?.asset }) });
      return true;
    }

    rememberPresence(pose) {
      if (!pose?.petId || !pose.sceneId || !pose.sessionId) return false;
      const previous = this.presence.get(pose.petId);
      if (previous && Number(pose.seq) <= Number(previous.seq)) return false;
      this.presence.set(pose.petId, { ...pose, transform: pose.transform && { ...pose.transform } });
      return true;
    }

    rememberAuthorityActor(frame, actor) {
      if (!frame?.gameId || !frame.sessionId || !actor?.petId ||
          !Number.isInteger(frame.sceneTick)) return false;
      const key = `${sceneKey(frame.gameId, frame.sessionId)}:${actor.petId}`;
      const previous = this.authority.get(key);
      if (previous && frame.sceneTick <= previous.sceneTick) return false;
      this.authority.set(key, {
        sceneId: frame.gameId,
        sessionId: frame.sessionId,
        sceneTick: frame.sceneTick,
        actor
      });
      return true;
    }

    desktopSnapshot(petId) {
      return this.desktop.get(petId) || null;
    }

    authorityActor(sceneId, sessionId, petId) {
      return this.authority.get(`${sceneKey(sceneId, sessionId)}:${petId}`) || null;
    }

    clearSession(sceneId, sessionId) {
      const prefix = `${sceneKey(sceneId, sessionId)}:`;
      for (const key of this.authority.keys()) {
        if (key.startsWith(prefix)) this.authority.delete(key);
      }
      for (const [petId, pose] of this.presence) {
        if (pose.sceneId === sceneId && pose.sessionId === sessionId) {
          this.presence.delete(petId);
        }
      }
    }

    removeScenePet(sceneId, sessionId, petId) {
      this.authority.delete(`${sceneKey(sceneId, sessionId)}:${petId}`);
      const pose = this.presence.get(petId);
      if (pose?.sceneId === sceneId && pose.sessionId === sessionId) {
        this.presence.delete(petId);
      }
    }

    remove(petId) {
      this.desktop.delete(petId);
      this.presence.delete(petId);
      for (const key of this.authority.keys()) {
        if (key.endsWith(`:${petId}`)) this.authority.delete(key);
      }
    }
  }

  return {
    AuthorityMode,
    DEFAULT_SCENE_ID,
    DEFAULT_SESSION_ID,
    SceneLifecycle,
    SceneReplicaStore,
    authorityModeForScene,
    createSceneContext,
    isSameSceneContext,
    sceneKey
  };
});
