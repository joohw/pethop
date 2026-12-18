(function exposeSceneMultiplayer(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSceneMultiplayer = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  const DEFAULT_DELAY_SECONDS = 0.12;
  const MIN_DELAY_SECONDS = 0.08;
  const MAX_DELAY_SECONDS = 0.18;

  function loadNetworkInterpolation() {
    if (typeof globalThis !== 'undefined' && globalThis.PetNetworkInterpolation) {
      return globalThis.PetNetworkInterpolation;
    }
    if (typeof require === 'function') return require('./interpolation');
    throw new Error('Network interpolation runtime is unavailable');
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function monotonicNow() {
    if (typeof globalThis !== 'undefined' && globalThis.performance?.now) {
      return globalThis.performance.now() / 1000;
    }
    return Date.now() / 1000;
  }

  class SceneMultiplayerPlayback {
    constructor({
      localPetId,
      tickRate = 120,
      delaySeconds = DEFAULT_DELAY_SECONDS,
      minDelaySeconds = MIN_DELAY_SECONDS,
      maxDelaySeconds = MAX_DELAY_SECONDS,
      now = monotonicNow
    }) {
      this.localPetId = localPetId;
      this.tickRate = tickRate;
      this.minDelaySeconds = minDelaySeconds;
      this.maxDelaySeconds = maxDelaySeconds;
      this.now = now;
      this.timeline = new (loadNetworkInterpolation().SnapshotTimeline)({
        tickRate,
        delaySeconds
      });
      this.frame = null;
      this.localActor = null;
      this.lastArrival = null;
      this.lastTick = null;
      this.snapshotInterval = null;
      this.jitter = 0;
    }

    reset(presentation = null) {
      this.timeline.reset();
      this.frame = null;
      this.localActor = null;
      this.lastArrival = null;
      this.lastTick = null;
      this.snapshotInterval = null;
      this.jitter = 0;
      presentation?.reset?.();
    }

    observeArrival(sceneTick, receivedAt) {
      if (this.lastArrival !== null && this.lastTick !== null && sceneTick > this.lastTick) {
        const arrivalInterval = Math.max(0, receivedAt - this.lastArrival);
        const snapshotInterval = (sceneTick - this.lastTick) / this.tickRate;
        this.snapshotInterval = this.snapshotInterval === null
          ? snapshotInterval
          : this.snapshotInterval * 0.9 + snapshotInterval * 0.1;
        const deviation = Math.abs(arrivalInterval - snapshotInterval);
        this.jitter = this.jitter * 0.9 + deviation * 0.1;
        const targetDelay = clamp(
          this.snapshotInterval * 2 + this.jitter * 2,
          this.minDelaySeconds,
          this.maxDelaySeconds
        );
        this.timeline.setDelaySeconds(targetDelay);
      }
      if (this.lastTick === null || sceneTick >= this.lastTick) {
        this.lastArrival = receivedAt;
        this.lastTick = sceneTick;
      }
    }

    push(frame, receivedAt = this.now()) {
      if (!Number.isInteger(frame?.sceneTick)) return false;
      this.observeArrival(frame.sceneTick, receivedAt);
      return this.timeline.push(frame);
    }

    update(dt, presentation = null) {
      const frame = this.timeline.update(dt);
      if (!frame) return null;
      this.frame = frame;
      this.localActor = frame.actors.find((actor) =>
        actor.petId === this.localPetId
      ) || null;
      presentation?.setActor?.(this.localActor);
      return frame;
    }
  }

  return {
    DEFAULT_DELAY_SECONDS,
    MAX_DELAY_SECONDS,
    MIN_DELAY_SECONDS,
    SceneMultiplayerPlayback
  };
});
