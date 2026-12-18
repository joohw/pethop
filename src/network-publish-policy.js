(function exposeNetworkPublishPolicy(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetNetworkPublishPolicy = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const ACTIVE_INTERVAL_MS = 50;
  const MOVING_INTERVAL_MS = 80;
  const REACTION_INTERVAL_MS = 100;
  const KEYFRAME_INTERVAL_MS = 2000;
  const POSITION_EPSILON = 0.0015;
  const VELOCITY_EPSILON = 0.01;
  const ROTATION_EPSILON = 0.015;

  const ACTIVE_STATES = new Set([
    'sling-ready',
    'sling-moving',
    'aim-left',
    'aim-right',
    'aim-up',
    'drag-hold',
    'drag-left',
    'drag-right',
    'drag-up',
    'drag-down',
    'fly-rise-left',
    'fly-rise-right',
    'fly-fall-left',
    'fly-fall-right',
    'fly-left',
    'fly-right',
    'fly-up',
    'fly-down',
    'impact',
    'playing'
  ]);
  const MOVING_STATES = new Set([
    'walk-left',
    'walk-right',
    'wall-cling-left',
    'wall-cling-right',
    'punched-left',
    'punched-right',
    'landing'
  ]);

  function intervalForState(state) {
    if (ACTIVE_STATES.has(state)) return ACTIVE_INTERVAL_MS;
    if (MOVING_STATES.has(state)) return MOVING_INTERVAL_MS;
    return REACTION_INTERVAL_MS;
  }

  function changedNumber(previous, next, epsilon) {
    if (previous === undefined && next === undefined) return false;
    if (previous === null && next === null) return false;
    const left = Number(previous);
    const right = Number(next);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return left !== right;
    return Math.abs(left - right) >= epsilon;
  }

  function motionChanged(previous, next) {
    if (!previous || !next) return true;
    if (previous.state !== next.state ||
        previous.direction !== next.direction ||
        previous.scenePose !== next.scenePose ||
        previous.basePose !== next.basePose ||
        previous.sceneId !== next.sceneId ||
        previous.sessionId !== next.sessionId) return true;
    return changedNumber(previous.u, next.u, POSITION_EPSILON) ||
      changedNumber(previous.v, next.v, POSITION_EPSILON) ||
      changedNumber(previous.sceneU, next.sceneU, POSITION_EPSILON) ||
      changedNumber(previous.sceneV, next.sceneV, POSITION_EPSILON) ||
      changedNumber(previous.velocityU, next.velocityU, VELOCITY_EPSILON) ||
      changedNumber(previous.velocityV, next.velocityV, VELOCITY_EPSILON) ||
      changedNumber(previous.rotation, next.rotation, ROTATION_EPSILON) ||
      changedNumber(previous.opacity, next.opacity, 0.01);
  }

  function stableTopology(topology) {
    if (!topology || typeof topology !== 'object') return '';
    return JSON.stringify({
      virtualWidth: Number(topology.virtualWidth) || 0,
      virtualHeight: Number(topology.virtualHeight) || 0,
      displays: Array.isArray(topology.displays)
        ? topology.displays.map((display) => ({
            index: Number(display.index) || 0,
            role: String(display.role || ''),
            width: Number(display.width) || 0,
            height: Number(display.height) || 0,
            scaleFactor: Number(display.scaleFactor) || 1
          }))
        : []
    });
  }

  class NetworkPublishScheduler {
    constructor({ keyframeIntervalMs = KEYFRAME_INTERVAL_MS } = {}) {
      this.keyframeIntervalMs = keyframeIntervalMs;
      this.lastPublishedAt = null;
      this.lastSignature = null;
      this.topologyFingerprint = null;
    }

    observeTopology(topology) {
      const fingerprint = stableTopology(topology);
      if (fingerprint === this.topologyFingerprint) return false;
      this.topologyFingerprint = fingerprint;
      return true;
    }

    shouldPublish({ now, state, signature, force = false }) {
      const timestamp = Number(now);
      if (!Number.isFinite(timestamp)) return false;
      const first = this.lastPublishedAt === null;
      const elapsed = first ? Infinity : timestamp - this.lastPublishedAt;
      const stateChanged = this.lastSignature?.state !== signature?.state;
      const due = elapsed >= intervalForState(state);
      const keyframeDue = elapsed >= this.keyframeIntervalMs;
      if (!force && !first && !stateChanged && !keyframeDue &&
          (!due || !motionChanged(this.lastSignature, signature))) return false;
      this.lastPublishedAt = timestamp;
      this.lastSignature = { ...signature, state };
      return true;
    }
  }

  return {
    ACTIVE_INTERVAL_MS,
    MOVING_INTERVAL_MS,
    REACTION_INTERVAL_MS,
    KEYFRAME_INTERVAL_MS,
    intervalForState,
    motionChanged,
    stableTopology,
    NetworkPublishScheduler
  };
});
