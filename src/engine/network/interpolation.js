(function exposeNetworkInterpolation(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetNetworkInterpolation = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  const DEFAULT_TICK_RATE = 120;
  const DEFAULT_DELAY_SECONDS = 0.12;
  const DEFAULT_MAX_FRAMES = 64;
  const DEFAULT_TELEPORT_DISTANCE = 320;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function discreteNumericKey(key) {
    return /(?:^|_)(?:id|seq|tick|index|version|count)$/i.test(key) ||
      /(?:Id|Seq|Tick|Index|Version|Count)$/.test(key) ||
      key === 'direction';
  }

  function interpolateAngle(from, to, alpha) {
    let delta = to - from;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return from + delta * alpha;
  }

  function interpolateValue(from, to, alpha, key = '') {
    if (typeof from === 'number' && Number.isFinite(from) &&
        typeof to === 'number' && Number.isFinite(to)) {
      if (discreteNumericKey(key)) return alpha < 1 ? from : to;
      if (key === 'rotation') return interpolateAngle(from, to, alpha);
      return from + (to - from) * alpha;
    }
    if (Array.isArray(from) || Array.isArray(to)) {
      return alpha < 1 ? from : to;
    }
    if (from && to && typeof from === 'object' && typeof to === 'object') {
      const output = {};
      for (const childKey of new Set([...Object.keys(from), ...Object.keys(to)])) {
        if (!(childKey in from)) {
          if (alpha >= 1) output[childKey] = to[childKey];
        } else if (!(childKey in to)) {
          if (alpha < 1) output[childKey] = from[childKey];
        }
        else output[childKey] = interpolateValue(
          from[childKey],
          to[childKey],
          alpha,
          childKey
        );
      }
      return output;
    }
    return alpha < 1 ? from : to;
  }

  function actorDistance(from, to) {
    const a = from?.pose?.transform;
    const b = to?.pose?.transform;
    if (!a || !b) return Infinity;
    return Math.hypot(finiteNumber(b.x) - finiteNumber(a.x),
      finiteNumber(b.y) - finiteNumber(a.y));
  }

  function interpolateActor(from, to, alpha, teleportDistance) {
    if (!from) return alpha < 1 ? null : to;
    if (!to) return alpha < 1 ? from : null;
    if (actorDistance(from, to) > teleportDistance) {
      return alpha < 1 ? from : to;
    }
    return interpolateValue(from, to, alpha);
  }

  function interpolateAuthoritySnapshot(from, to, alpha, {
    teleportDistance = DEFAULT_TELEPORT_DISTANCE
  } = {}) {
    const fromActors = new Map((from?.actors || []).map((actor) => [actor.petId, actor]));
    const toActors = new Map((to?.actors || []).map((actor) => [actor.petId, actor]));
    const actors = [];
    for (const petId of new Set([...fromActors.keys(), ...toActors.keys()])) {
      const actor = interpolateActor(
        fromActors.get(petId),
        toActors.get(petId),
        alpha,
        teleportDistance
      );
      if (actor) actors.push(actor);
    }
    return {
      sceneId: to?.sceneId || from?.sceneId,
      sessionId: to?.sessionId || from?.sessionId,
      sceneTick: Math.floor(
        finiteNumber(from?.sceneTick) +
        (finiteNumber(to?.sceneTick) - finiteNumber(from?.sceneTick)) * alpha
      ),
      actors
    };
  }

  class SnapshotTimeline {
    constructor({
      tickRate = DEFAULT_TICK_RATE,
      delaySeconds = DEFAULT_DELAY_SECONDS,
      maxFrames = DEFAULT_MAX_FRAMES,
      interpolate = interpolateAuthoritySnapshot
    } = {}) {
      this.tickRate = Math.max(1, finiteNumber(tickRate, DEFAULT_TICK_RATE));
      this.delayTicks = Math.max(0, finiteNumber(delaySeconds, DEFAULT_DELAY_SECONDS)) *
        this.tickRate;
      this.maxFrames = Math.max(2, Math.floor(finiteNumber(maxFrames, DEFAULT_MAX_FRAMES)));
      this.interpolate = interpolate;
      this.frames = [];
      this.playheadTick = null;
    }

    reset() {
      this.frames = [];
      this.playheadTick = null;
    }

    setDelaySeconds(delaySeconds) {
      this.delayTicks = Math.max(0, finiteNumber(delaySeconds)) * this.tickRate;
    }

    push(frame) {
      const tick = Number(frame?.sceneTick);
      if (!Number.isInteger(tick) || tick < 0) return false;
      const existing = this.frames.findIndex((candidate) => candidate.sceneTick === tick);
      if (existing >= 0) this.frames[existing] = frame;
      else {
        this.frames.push(frame);
        this.frames.sort((a, b) => a.sceneTick - b.sceneTick);
      }
      if (this.frames.length > this.maxFrames) {
        this.frames.splice(0, this.frames.length - this.maxFrames);
      }
      if (this.playheadTick === null) this.playheadTick = tick - this.delayTicks;
      return true;
    }

    update(dt) {
      if (this.playheadTick === null || this.frames.length === 0) return null;
      const latestTick = this.frames[this.frames.length - 1].sceneTick;
      const availableTicks = latestTick - this.playheadTick - this.delayTicks;
      if (availableTicks > 0) {
        const correction = this.delayTicks > 0
          ? clamp(availableTicks / (this.delayTicks * 8), 0, 0.08)
          : 0;
        const advance = Math.max(0, finiteNumber(dt)) * this.tickRate * (1 + correction);
        this.playheadTick += Math.min(availableTicks, advance);
      }
      this.prune();
      return this.sample();
    }

    sample() {
      if (this.playheadTick === null || this.frames.length === 0) return null;
      if (this.playheadTick <= this.frames[0].sceneTick) return this.frames[0];
      const latest = this.frames[this.frames.length - 1];
      if (this.playheadTick >= latest.sceneTick) return latest;
      for (let index = 1; index < this.frames.length; index += 1) {
        const to = this.frames[index];
        if (to.sceneTick < this.playheadTick) continue;
        const from = this.frames[index - 1];
        const span = Math.max(1, to.sceneTick - from.sceneTick);
        const alpha = clamp((this.playheadTick - from.sceneTick) / span, 0, 1);
        return this.interpolate(from, to, alpha);
      }
      return latest;
    }

    prune() {
      while (this.frames.length > 2 && this.frames[1].sceneTick < this.playheadTick) {
        this.frames.shift();
      }
    }
  }

  return {
    DEFAULT_DELAY_SECONDS,
    DEFAULT_TELEPORT_DISTANCE,
    SnapshotTimeline,
    interpolateAuthoritySnapshot,
    interpolateValue
  };
});
