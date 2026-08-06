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

  function normalizeStateCollider(value, stateName) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        String(value.type || 'ellipse') !== 'ellipse') {
      throw new Error(`状态 ${stateName} 必须提供 ellipse 碰撞体`);
    }
    return {
      type: 'ellipse',
      radiusX: finiteInRange(value.radiusX, 0.01, 0.5, `状态 ${stateName} collider.radiusX`),
      radiusY: finiteInRange(value.radiusY, 0.01, 0.5, `状态 ${stateName} collider.radiusY`),
      offsetX: finiteInRange(value.offsetX ?? 0, -0.5, 0.5, `状态 ${stateName} collider.offsetX`),
      offsetY: finiteInRange(value.offsetY ?? 0, -0.5, 0.5, `状态 ${stateName} collider.offsetY`)
    };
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
        collider: normalizeStateCollider(definition.collider, stateName),
        transitions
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
          animation.frames.length > 64 ||
          animation.frames.some((frame) => typeof frame !== 'string' || !frame.trim())) {
        throw new Error(`状态 ${stateName} 的 animation.frames 无效`);
      }
      const fps = Number(animation.fps);
      if (!Number.isFinite(fps) || fps <= 0 || fps > 30) {
        throw new Error(`状态 ${stateName} 的 animation.fps 无效`);
      }
      const playback = String(animation.playback);
      if (!['loop', 'once', 'once-hold'].includes(playback)) {
        throw new Error(`状态 ${stateName} 的 animation.playback 无效`);
      }
      animations[stateName] = {
        framePaths: animation.frames.map((frame) => frame.trim()),
        fps,
        playback
      };
      stateDefinitions[stateName] = {
        animation: stateName,
        collider: definition.collider,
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

  function colliderForPetState(states, state, width, height, fallback = DEFAULT_COLLIDER) {
    const collider = states?.[state]?.collider || fallback;
    const renderWidth = Math.max(0, Number(width) || 0);
    const renderHeight = Math.max(0, Number(height) || 0);
    return {
      radiusX: collider.radiusX * renderWidth,
      radiusY: collider.radiusY * renderHeight,
      offsetX: collider.offsetX * renderWidth,
      offsetY: collider.offsetY * renderHeight
    };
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
    normalizeStateCollider
  };
});
