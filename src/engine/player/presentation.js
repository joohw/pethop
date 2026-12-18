(function exposeScenePresentation(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetScenePresentation = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function projectedEntity(fallback, actor) {
    const transform = actor?.pose?.transform;
    if (!transform) return fallback;
    const width = Math.max(1, finiteNumber(transform.width, fallback.width));
    const height = Math.max(1, finiteNumber(transform.height, fallback.height));
    const actorEntity = actor.state?.player || {};
    return {
      ...fallback,
      ...actorEntity,
      x: finiteNumber(transform.x) - width / 2,
      y: finiteNumber(transform.y) - height / 2,
      vx: finiteNumber(transform.vx, fallback.vx),
      vy: finiteNumber(transform.vy, fallback.vy),
      rotation: finiteNumber(transform.rotation, fallback.rotation),
      direction: finiteNumber(transform.direction, fallback.direction || 1) < 0 ? -1 : 1,
      width,
      height
    };
  }

  class SceneActorPresentation {
    constructor({ entity, state }) {
      if (typeof entity !== 'function' || typeof state !== 'function') {
        throw new TypeError('Scene presentation requires entity and state readers');
      }
      this.readEntity = entity;
      this.readState = state;
      this.actor = null;
    }

    setActor(actor) {
      this.actor = actor?.pose?.transform ? actor : null;
    }

    reset() {
      this.actor = null;
    }

    view() {
      const localEntity = this.readEntity();
      const localState = this.readState() || {};
      if (!this.actor) {
        return {
          actor: null,
          entity: localEntity,
          state: localState
        };
      }
      return {
        actor: this.actor,
        entity: projectedEntity(localEntity, this.actor),
        state: {
          ...localState,
          ...(this.actor.state || {})
        }
      };
    }
  }

  return { SceneActorPresentation, projectedEntity };
});
