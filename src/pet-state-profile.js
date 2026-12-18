(function universalPetStateProfile(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetStateProfile = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetStateProfileApi() {
  'use strict';

  const PET_PACKAGE_FORMAT_VERSION = 5;
  const PREVIOUS_PET_PACKAGE_FORMAT_VERSION = 4;
  const LEGACY_PET_PACKAGE_FORMAT_VERSION = 3;
  const V4_PROFILE_STATE_NAMES = Object.freeze([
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
  const MOVE_DIRECTIONS = Object.freeze({
    2: Object.freeze(['right', 'left']),
    4: Object.freeze(['right', 'left', 'up', 'down']),
    8: Object.freeze([
      'right', 'left', 'up', 'down',
      'up-right', 'up-left', 'down-right', 'down-left'
    ])
  });
  const PROFILE_STATE_NAMES = Object.freeze([
    ...V4_PROFILE_STATE_NAMES,
    'move-up-right',
    'move-up-left',
    'move-down-right',
    'move-down-left',
    'jump'
  ]);
  const PROFILE_STATE_SET = new Set(PROFILE_STATE_NAMES);
  const V4_PROFILE_STATE_SET = new Set(V4_PROFILE_STATE_NAMES);
  const DEFAULT_COLLIDER = Object.freeze({
    type: 'ellipse',
    radiusX: 0.36,
    radiusY: 0.42,
    offsetX: 0,
    offsetY: 0.04
  });
  const ACTION_DIRECTIONS = MOVE_DIRECTIONS[8];
  const V5_ACTION_NAMES = Object.freeze([
    'idle', 'walk', 'run', 'jump', 'hit', 'dizzy', 'sleep', 'interact'
  ]);
  const DEFAULT_PET_GRID = Object.freeze({
    width: 192,
    height: 208,
    anchor: Object.freeze({ x: 0.5, y: 198 / 208 })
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

  function normalizePetGrid(value, { required = false } = {}) {
    if (value === undefined && !required) {
      return {
        width: DEFAULT_PET_GRID.width,
        height: DEFAULT_PET_GRID.height,
        anchor: { ...DEFAULT_PET_GRID.anchor }
      };
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('formatVersion 5 宠物包的 grid 必须是对象');
    }
    const width = Number(value.width);
    const height = Number(value.height);
    if (width !== DEFAULT_PET_GRID.width || height !== DEFAULT_PET_GRID.height) {
      throw new Error('formatVersion 5 宠物包的 grid 必须为 192×208');
    }
    const anchor = value.anchor;
    if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
      throw new Error('formatVersion 5 宠物包的 grid.anchor 必须是对象');
    }
    return {
      width,
      height,
      anchor: {
        x: finiteInRange(anchor.x, 0, 1, 'grid.anchor.x'),
        y: finiteInRange(anchor.y, 0, 1, 'grid.anchor.y')
      }
    };
  }

  function legacyStates(animations) {
    const names = V4_PROFILE_STATE_NAMES.filter((name) => animations[name]);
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
      if (!V4_PROFILE_STATE_SET.has(stateName) || !definition ||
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
      if (transitions.some((target) => !V4_PROFILE_STATE_SET.has(target))) {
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
      if (!V4_PROFILE_STATE_SET.has(stateName) || !definition ||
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
      states: normalizePetStates(stateDefinitions, animations, PREVIOUS_PET_PACKAGE_FORMAT_VERSION)
    };
  }

  function normalizeCollisionShapes(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('formatVersion 5 宠物包必须提供 collisionShapes');
    }
    const entries = Object.entries(value);
    if (!entries.length || entries.length > 128) {
      throw new Error('collisionShapes 必须包含 1–128 个 shape');
    }
    const shapes = {};
    for (const [name, shape] of entries) {
      if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`无效 collision shape 名称：${name}`);
      shapes[name] = normalizePetCollider(shape, `collisionShapes.${name}`);
    }
    return shapes;
  }

  function normalizeCollisionTrack(value, label, shapes) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 64) {
      throw new Error(`${label}.collisionTrack 必须包含 1–64 个 keyframe`);
    }
    let previousTime = -1;
    return value.map((keyframe, index) => {
      if (!keyframe || typeof keyframe !== 'object' || Array.isArray(keyframe)) {
        throw new Error(`${label}.collisionTrack[${index}] 无效`);
      }
      const time = finiteInRange(keyframe.time, 0, 120, `${label}.collisionTrack[${index}].time`);
      if (index === 0 && time !== 0) throw new Error(`${label}.collisionTrack 必须从 time 0 开始`);
      if (time <= previousTime) throw new Error(`${label}.collisionTrack 必须按 time 严格递增`);
      previousTime = time;
      const enabled = keyframe.enabled !== false;
      const shape = typeof keyframe.shape === 'string' ? keyframe.shape.trim() : '';
      if (enabled && !shapes[shape]) throw new Error(`${label}.collisionTrack[${index}].shape 必须引用 collisionShapes`);
      return enabled ? { time, shape } : { time, enabled: false };
    });
  }

  function normalizeDirectoryAnimation(animation, label, collisionShapes) {
    if (!animation || typeof animation !== 'object' || Array.isArray(animation) ||
        !Array.isArray(animation.frames) || animation.frames.length < 1 ||
        animation.frames.length > 64) {
      throw new Error(`${label}.frames 无效`);
    }
    const frames = animation.frames.map((frame, index) => {
      if (!frame || typeof frame !== 'object' || Array.isArray(frame) ||
          typeof frame.image !== 'string' || !frame.image.trim()) {
        throw new Error(`${label}.frames[${index}] 无效`);
      }
      if (Object.prototype.hasOwnProperty.call(frame, 'collider')) {
        throw new Error(`${label}.frames[${index}].collider must use collisionTrack`);
      }
      return { image: frame.image.trim() };
    });
    const fps = Number(animation.fps);
    if (!Number.isFinite(fps) || fps <= 0 || fps > 30) {
      throw new Error(`${label}.fps 无效`);
    }
    const playback = String(animation.playback);
    if (!['loop', 'once', 'once-hold'].includes(playback)) {
      throw new Error(`${label}.playback 无效`);
    }
    return {
      framePaths: frames.map((frame) => frame.image),
      collisionTrack: normalizeCollisionTrack(animation.collisionTrack, label, collisionShapes),
      fps,
      playback,
      flipX: false
    };
  }

  function mirroredAnimation(source, sourceName) {
    return {
      framePaths: source.framePaths.slice(),
      collisionTrack: source.collisionTrack.map((keyframe) => ({ ...keyframe })),
      fps: source.fps,
      playback: source.playback,
      flipX: !Boolean(source.flipX),
      source: sourceName
    };
  }

  function sourcedAnimation(source, sourceName) {
    return {
      framePaths: source.framePaths.slice(),
      collisionTrack: source.collisionTrack.map((keyframe) => ({ ...keyframe })),
      fps: source.fps,
      playback: source.playback,
      flipX: Boolean(source.flipX),
      source: sourceName
    };
  }

  function normalizeActionDirection(value) {
    const direction = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (ACTION_DIRECTIONS.includes(direction)) return direction;
    return Number(value) < 0 ? 'left' : 'right';
  }

  function directionalActionAnimationName(action, direction = 'right') {
    const name = String(action || '').trim();
    if (!V5_ACTION_NAMES.includes(name)) throw new Error(`无效宠物动作：${name}`);
    return `${name}-${normalizeActionDirection(direction)}`;
  }

  function normalizeV5PetActions(value, collisionShapes) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('formatVersion 5 宠物包必须提供 actions');
    }
    const allowedActions = new Set(V5_ACTION_NAMES);
    const unknown = Object.keys(value).find((name) => !allowedActions.has(name));
    if (unknown) throw new Error(`无效宠物动作：${unknown}`);
    if (!value.idle || !value.walk || !value.jump) {
      throw new Error('formatVersion 5 宠物包必须提供 idle、walk 和 jump');
    }

    if (!collisionShapes) throw new Error('formatVersion 5 宠物包必须提供 collisionShapes');
    const animations = {};
    const actionNames = V5_ACTION_NAMES.filter((name) => value[name]);
    const mirrorSourceByTarget = {
      left: 'right',
      'up-left': 'up-right',
      'down-left': 'down-right'
    };
    for (const actionName of actionNames) {
      const action = value[actionName];
      const directions = action?.directions;
      if (!action || typeof action !== 'object' || Array.isArray(action) ||
          !directions || typeof directions !== 'object' || Array.isArray(directions)) {
        throw new Error(`动作 ${actionName}.directions 无效`);
      }
      const directionNames = Object.keys(directions);
      const unknownDirection = directionNames.find((name) => !ACTION_DIRECTIONS.includes(name));
      if (unknownDirection) throw new Error(`${actionName} 包含无效方向：${unknownDirection}`);
      if (!directions.right) throw new Error(`动作 ${actionName} 必须提供默认方向 right`);
      if (directionNames.length > ACTION_DIRECTIONS.length) {
        throw new Error(`动作 ${actionName} 最多提供 8 个方向`);
      }
      for (const direction of directionNames) {
        const animationName = `${actionName}-${direction}`;
        animations[animationName] = normalizeDirectoryAnimation(
          directions[direction],
          `动作 ${actionName}.directions.${direction}`,
          collisionShapes
        );
      }
      for (const direction of ACTION_DIRECTIONS) {
        const animationName = `${actionName}-${direction}`;
        if (animations[animationName]) continue;
        const mirrorSource = mirrorSourceByTarget[direction];
        const sourceDirection = mirrorSource && animations[`${actionName}-${mirrorSource}`]
          ? mirrorSource
          : 'right';
        const sourceName = `${actionName}-${sourceDirection}`;
        const source = animations[sourceName];
        animations[animationName] = direction.includes('left')
          ? mirroredAnimation(source, sourceName)
          : sourcedAnimation(source, sourceName);
      }
    }

    const states = Object.fromEntries(actionNames.map((name) => [name, {
      animation: name,
      transitions: actionNames.slice()
    }]));
    return {
      animations,
      collisionShapes,
      states,
      movementDirections: ACTION_DIRECTIONS.length
    };
  }

  function isDirectoryPetFormat(formatVersion) {
    return [PREVIOUS_PET_PACKAGE_FORMAT_VERSION, PET_PACKAGE_FORMAT_VERSION]
      .includes(Number(formatVersion));
  }

  function normalizeDirectoryPetManifest(manifest) {
    const formatVersion = Number(manifest?.formatVersion);
    if (formatVersion === PREVIOUS_PET_PACKAGE_FORMAT_VERSION) {
      return normalizeDirectoryPetStates(manifest.states);
    }
    if (formatVersion === PET_PACKAGE_FORMAT_VERSION) {
      return {
        ...normalizeV5PetActions(manifest.actions, normalizeCollisionShapes(manifest.collisionShapes)),
        grid: normalizePetGrid(manifest.grid)
      };
    }
    throw new Error('目录式宠物包 formatVersion 必须为 4 或 5');
  }

  function canonicalRuntimeProfile(profile) {
    const sourceAnimations = profile?.animations || {};
    const legacy = Object.keys(sourceAnimations).some((name) => name.startsWith('move-'));
    if (!legacy) return profile;
    const canonicalName = (name) => name.startsWith('move-')
      ? `walk-${name.slice(5)}`
      : name;
    const animations = {};
    for (const [name, definition] of Object.entries(sourceAnimations)) {
      const nextName = canonicalName(name);
      animations[nextName] = {
        ...definition,
        ...(definition.source ? { source: canonicalName(definition.source) } : {})
      };
    }
    if (!animations['walk-left'] && animations['walk-right']) {
      const right = animations['walk-right'];
      animations['walk-left'] = Array.isArray(right.frameDataUrls)
        ? { ...right, flipX: !Boolean(right.flipX), source: 'walk-right' }
        : { source: 'walk-right', flipX: true };
    }
    if (!animations.jump) {
      const sourceName = animations['walk-up'] ? 'walk-up' : 'walk-right';
      const source = animations[sourceName];
      if (source) {
        animations.jump = Array.isArray(source.frameDataUrls)
          ? { ...source, source: sourceName }
          : { source: sourceName, flipX: Boolean(source.flipX) };
      }
    }
    const legacyStates = profile?.states || {};
    const actionNames = [
      'idle', 'walk',
      ...(Object.keys(animations).some((name) => name.startsWith('run-')) ? ['run'] : []),
      ...(animations.jump ? ['jump'] : []),
      ...['hit', 'dizzy', 'sleep', 'interact'].filter((name) => animations[name])
    ];
    const states = Object.fromEntries(actionNames.map((name) => {
      const legacyState = name === 'walk'
        ? legacyStates['move-right']
        : name === 'jump'
          ? legacyStates['move-up'] || legacyStates['move-right']
          : legacyStates[name];
      return [name, {
        animation: name,
        transitions: actionNames.slice(),
        ...(legacyState?.collider ? { collider: legacyState.collider } : {})
      }];
    }));
    return { ...profile, animations, states, defaultAnimation: 'idle' };
  }

  function canTransitionPetState(states, from, to) {
    if (!from || !to || from === to) return true;
    const source = states?.[from];
    return !source || !states?.[to] || source.transitions.includes(to);
  }

  function petStateFallbacks(state, direction = 1) {
    const name = String(state || '');
    const candidates = [name];
    const actionDirection = normalizeActionDirection(direction);
    if (V5_ACTION_NAMES.includes(name)) candidates.push(`${name}-${actionDirection}`);
    if (name === 'run') candidates.push(`walk-${actionDirection}`, 'walk');
    if (name.startsWith('run-')) {
      candidates.push(`walk-${name.slice(4)}`, `move-${name.slice(4)}`);
    }
    if (name.startsWith('walk-')) candidates.push(`move-${name.slice(5)}`);
    candidates.push(`idle-${actionDirection}`, 'idle-right', 'idle');
    return [...new Set(candidates)];
  }

  function animationForPetState(states, state, fallback = 'idle', direction = 1) {
    const resolved = petStateFallbacks(state, direction).find((name) => states?.[name]);
    return states?.[resolved]?.animation || states?.[fallback]?.animation || fallback;
  }

  function hasAnimation(animations, name) {
    if (!name) return false;
    const contains = (candidate) => typeof animations?.has === 'function'
      ? animations.has(candidate)
      : Boolean(animations && Object.prototype.hasOwnProperty.call(animations, candidate));
    if (contains(name)) return true;
    if (V5_ACTION_NAMES.includes(name)) return contains(`${name}-right`) ||
      (name === 'run' && contains('walk-right'));
    return false;
  }

  function resolvePetPoseAnimation(
    states,
    animations,
    sceneAnimation,
    baseAnimation,
    fallback = 'idle'
  ) {
    const candidates = [];
    const append = (name) => {
      const normalized = typeof name === 'string' ? name.trim() : '';
      if (normalized && !candidates.includes(normalized)) candidates.push(normalized);
    };
    append(sceneAnimation);
    append(states?.[sceneAnimation]?.animation);
    append(baseAnimation);
    append(states?.[baseAnimation]?.animation);
    append(animationForPetState(states, baseAnimation, ''));
    append(animationForPetState(states, sceneAnimation, ''));
    append(fallback);
    append(states?.[fallback]?.animation);
    return candidates.find((name) => hasAnimation(animations, name)) || fallback || 'idle';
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
    ACTION_DIRECTIONS,
    DEFAULT_COLLIDER,
    DEFAULT_PET_GRID,
    LEGACY_PET_PACKAGE_FORMAT_VERSION,
    MOVE_DIRECTIONS,
    PET_PACKAGE_FORMAT_VERSION,
    PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
    PROFILE_STATE_NAMES,
    V4_PROFILE_STATE_NAMES,
    V5_ACTION_NAMES,
    animationForPetState,
    canTransitionPetState,
    colliderForPetState,
    directionalActionAnimationName,
    legacyStates,
    normalizePetStates,
    normalizeDirectoryPetManifest,
    canonicalRuntimeProfile,
    normalizeDirectoryPetStates,
    normalizeDirectoryAnimation,
    normalizeActionDirection,
    normalizePetCollider,
    normalizePetGrid,
    normalizeV5PetActions,
    petStateFallbacks,
    resolvePetPoseAnimation,
    isDirectoryPetFormat,
    scalePetCollider
  };
});
