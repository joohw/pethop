(function universalPetStateProfile(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetStateProfile = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetStateProfileApi() {
  'use strict';

  const PET_PACKAGE_FORMAT_VERSION = 4;
  const LEGACY_PET_PACKAGE_FORMAT_VERSION = 3;
  const PROFILE_STATE_NAMES = Object.freeze([
    'idle',
    'move-right',
    'move-left',
    'move-up',
    'move-down',
    'hit',
    'dizzy',
    'sleep',
    'interact'
  ]);
  const PROFILE_STATE_SET = new Set(PROFILE_STATE_NAMES);
  const DEFAULT_COLLIDER = Object.freeze({
    type: 'ellipse',
    radiusX: 0.36,
    radiusY: 0.42,
    offsetX: 0,
    offsetY: 0.04
  });

  function finiteInRange(value, minimum, maximum, label) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < minimum || number > maximum) {
      throw new Error(`${label} 必须在 ${minimum}–${maximum} 之间`);
    }
    return number;
  }

  function normalizePetCollider(value, label = 'collider') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${label} 必须是碰撞体对象`);
    }
    const type = String(value.type || '');
    if (type === 'ellipse') {
      return {
        type,
        radiusX: finiteInRange(value.radiusX, 0.01, 0.5, `${label}.radiusX`),
        radiusY: finiteInRange(value.radiusY, 0.01, 0.5, `${label}.radiusY`),
        offsetX: finiteInRange(value.offsetX ?? 0, -0.5, 0.5, `${label}.offsetX`),
        offsetY: finiteInRange(value.offsetY ?? 0, -0.5, 0.5, `${label}.offsetY`)
      };
    }
    if (type !== 'polygon' || !Array.isArray(value.points) ||
        value.points.length < 3 || value.points.length > 16) {
      throw new Error(`${label} 必须是 ellipse 或包含 3–16 个点的 polygon`);
    }
    const points = value.points.map((point, index) => {
      if (!point || typeof point !== 'object' || Array.isArray(point)) {
        throw new Error(`${label}.points[${index}] 无效`);
      }
      return {
        x: finiteInRange(point.x, -0.5, 0.5, `${label}.points[${index}].x`),
        y: finiteInRange(point.y, -0.5, 0.5, `${label}.points[${index}].y`)
      };
    });
    let winding = 0;
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      const c = points[(index + 2) % points.length];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-6) throw new Error(`${label} 必须是严格凸多边形`);
      const direction = Math.sign(cross);
      if (winding && direction !== winding) throw new Error(`${label} 必须是凸多边形`);
      winding = direction;
    }
    return { type, points };
  }

  function legacyStates(animations) {
    const names = PROFILE_STATE_NAMES.filter((name) => animations[name]);
    return Object.fromEntries(names.map((name) => [name, {
      animation: name,
      collider: { ...DEFAULT_COLLIDER },
      transitions: names.slice()
    }]));
  }

  function normalizePetStates(value, animations, formatVersion) {
    if (Number(formatVersion) === LEGACY_PET_PACKAGE_FORMAT_VERSION && value === undefined) {
      return legacyStates(animations);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('formatVersion 4 宠物包必须提供 states');
    }

    const states = {};
    for (const [stateName, definition] of Object.entries(value)) {
      if (!PROFILE_STATE_SET.has(stateName) || !definition ||
          typeof definition !== 'object' || Array.isArray(definition)) {
        throw new Error(`无效宠物状态：${stateName}`);
      }
      const animation = String(definition.animation || stateName);
      if (!animations[animation]) {
        throw new Error(`状态 ${stateName} 引用了不存在的动画：${animation}`);
      }
      const transitionValue = definition.transitions === '*'
        ? Object.keys(value)
        : definition.transitions;
      if (!Array.isArray(transitionValue) || transitionValue.length < 1) {
        throw new Error(`状态 ${stateName} 必须提供 transitions`);
      }
      const transitions = [...new Set(transitionValue.map(String))];
      if (transitions.some((target) => !PROFILE_STATE_SET.has(target))) {
        throw new Error(`状态 ${stateName} 包含无效转换目标`);
      }
      states[stateName] = {
        animation,
        transitions,
        ...(Number(formatVersion) === LEGACY_PET_PACKAGE_FORMAT_VERSION
          ? { collider: normalizePetCollider(definition.collider || DEFAULT_COLLIDER, `状态 ${stateName} collider`) }
          : {})
      };
    }
    if (!states.idle || !states['move-right']) {
      throw new Error('宠物状态必须提供 idle 和 move-right');
    }
    for (const [stateName, definition] of Object.entries(states)) {
      const missing = definition.transitions.find((target) => !states[target]);
      if (missing) throw new Error(`状态 ${stateName} 的转换目标不存在：${missing}`);
    }
    return states;
  }

  function normalizeDirectoryPetStates(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('formatVersion 4 宠物包必须提供 states');
    }
    const animations = {};
    const stateDefinitions = {};
    for (const [stateName, definition] of Object.entries(value)) {
      if (!PROFILE_STATE_SET.has(stateName) || !definition ||
          typeof definition !== 'object' || Array.isArray(definition)) {
        throw new Error(`无效宠物状态：${stateName}`);
      }
      const animation = definition.animation;
      if (!animation || typeof animation !== 'object' || Array.isArray(animation) ||
          !Array.isArray(animation.frames) || animation.frames.length < 1 ||
          animation.frames.length > 64) {
        throw new Error(`状态 ${stateName} 的 animation.frames 无效`);
      }
      const frames = animation.frames.map((frame, index) => {
        if (!frame || typeof frame !== 'object' || Array.isArray(frame) ||
            typeof frame.image !== 'string' || !frame.image.trim()) {
          throw new Error(`状态 ${stateName} 的 animation.frames[${index}] 无效`);
        }
        return {
          image: frame.image.trim(),
          collider: normalizePetCollider(
            frame.collider,
            `状态 ${stateName} animation.frames[${index}].collider`
          )
        };
      });
      const fps = Number(animation.fps);
      if (!Number.isFinite(fps) || fps <= 0 || fps > 30) {
        throw new Error(`状态 ${stateName} 的 animation.fps 无效`);
      }
      const playback = String(animation.playback);
      if (!['loop', 'once', 'once-hold'].includes(playback)) {
        throw new Error(`状态 ${stateName} 的 animation.playback 无效`);
      }
      animations[stateName] = {
        framePaths: frames.map((frame) => frame.image),
        frameColliders: frames.map((frame) => frame.collider),
        fps,
        playback
      };
      stateDefinitions[stateName] = {
        animation: stateName,
        transitions: definition.transitions
      };
    }
    return {
      animations,
      states: normalizePetStates(stateDefinitions, animations, PET_PACKAGE_FORMAT_VERSION)
    };
  }

  function canTransitionPetState(states, from, to) {
    if (!from || !to || from === to) return true;
    const source = states?.[from];
    return !source || !states?.[to] || source.transitions.includes(to);
  }

  function animationForPetState(states, state, fallback = 'idle') {
    return states?.[state]?.animation || states?.[fallback]?.animation || fallback;
  }

  function scalePetCollider(collider, width, height) {
    const renderWidth = Math.max(0, Number(width) || 0);
    const renderHeight = Math.max(0, Number(height) || 0);
    if (collider?.type === 'polygon') {
      const points = collider.points.map((point) => ({
        x: point.x * renderWidth,
        y: point.y * renderHeight
      }));
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      const left = Math.min(...xs);
      const right = Math.max(...xs);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return {
        type: 'polygon',
        points,
        radiusX: (right - left) / 2,
        radiusY: (bottom - top) / 2,
        offsetX: (left + right) / 2,
        offsetY: (top + bottom) / 2
      };
    }
    return {
      type: 'ellipse',
      radiusX: collider.radiusX * renderWidth,
      radiusY: collider.radiusY * renderHeight,
      offsetX: (Number(collider.offsetX) || 0) * renderWidth,
      offsetY: (Number(collider.offsetY) || 0) * renderHeight
    };
  }

  function colliderForPetState(states, state, width, height, fallback = DEFAULT_COLLIDER) {
    return scalePetCollider(states?.[state]?.collider || fallback, width, height);
  }

  return {
    DEFAULT_COLLIDER,
    LEGACY_PET_PACKAGE_FORMAT_VERSION,
    PET_PACKAGE_FORMAT_VERSION,
    PROFILE_STATE_NAMES,
    animationForPetState,
    canTransitionPetState,
    colliderForPetState,
    legacyStates,
    normalizePetStates,
    normalizeDirectoryPetStates,
    normalizePetCollider,
    scalePetCollider
  };
});
