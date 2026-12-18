(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetStateModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const State = Object.freeze({
    SLING_READY: 'sling-ready',
    SLING_MOVING: 'sling-moving',
    AIM_LEFT: 'aim-left',
    AIM_RIGHT: 'aim-right',
    AIM_UP: 'aim-up',
    DRAG_HOLD: 'drag-hold',
    DRAG_LEFT: 'drag-left',
    DRAG_RIGHT: 'drag-right',
    DRAG_UP: 'drag-up',
    DRAG_DOWN: 'drag-down',
    FLY_RISE_LEFT: 'fly-rise-left',
    FLY_RISE_RIGHT: 'fly-rise-right',
    FLY_FALL_LEFT: 'fly-fall-left',
    FLY_FALL_RIGHT: 'fly-fall-right',
    FLY_LEFT: 'fly-left',
    FLY_RIGHT: 'fly-right',
    FLY_UP: 'fly-up',
    FLY_DOWN: 'fly-down',
    IMPACT: 'impact',
    LANDING: 'landing',
    IDLE: 'idle',
    WALK_LEFT: 'walk-left',
    WALK_RIGHT: 'walk-right',
    WALL_CLING_LEFT: 'wall-cling-left',
    WALL_CLING_RIGHT: 'wall-cling-right',
    PUNCHED_LEFT: 'punched-left',
    PUNCHED_RIGHT: 'punched-right',
    HEART: 'heart',
    DIZZY: 'dizzy',
    SLEEP: 'sleep',
    PLAYING: 'playing'
  });

  const stateLabels = Object.freeze({
    [State.SLING_READY]: '等待发射',
    [State.SLING_MOVING]: '返回弹射起点',
    [State.AIM_LEFT]: '瞄准左侧',
    [State.AIM_RIGHT]: '瞄准右侧',
    [State.AIM_UP]: '向上蓄力',
    [State.DRAG_HOLD]: '被抓住',
    [State.DRAG_LEFT]: '向左拖动',
    [State.DRAG_RIGHT]: '向右拖动',
    [State.DRAG_UP]: '向上拖动',
    [State.DRAG_DOWN]: '向下拖动',
    [State.FLY_RISE_LEFT]: '向左上升',
    [State.FLY_RISE_RIGHT]: '向右上升',
    [State.FLY_FALL_LEFT]: '向左下落',
    [State.FLY_FALL_RIGHT]: '向右下落',
    [State.FLY_LEFT]: '向左移动',
    [State.FLY_RIGHT]: '向右移动',
    [State.FLY_UP]: '向上移动',
    [State.FLY_DOWN]: '向下移动',
    [State.IMPACT]: '碰撞反弹',
    [State.LANDING]: '落地缓冲',
    [State.IDLE]: '原地待机',
    [State.WALK_LEFT]: '向左爬行',
    [State.WALK_RIGHT]: '向右爬行',
    [State.WALL_CLING_LEFT]: '抓住左侧屏幕边缘',
    [State.WALL_CLING_RIGHT]: '抓住右侧屏幕边缘',
    [State.PUNCHED_LEFT]: '被锤向左',
    [State.PUNCHED_RIGHT]: '被锤向右',
    [State.HEART]: '爱心反应',
    [State.DIZZY]: '眩晕',
    [State.SLEEP]: '睡眠',
    [State.PLAYING]: '游玩中'
  });

  const groups = Object.freeze({
    airborne: Object.freeze(new Set([
      State.FLY_RISE_LEFT, State.FLY_RISE_RIGHT,
      State.FLY_FALL_LEFT, State.FLY_FALL_RIGHT,
      State.FLY_LEFT, State.FLY_RIGHT, State.FLY_UP, State.FLY_DOWN,
      State.IMPACT
    ])),
    slingshotFlight: Object.freeze(new Set([
      State.FLY_LEFT, State.FLY_RIGHT
    ])),
    aiming: Object.freeze(new Set([State.AIM_LEFT, State.AIM_RIGHT, State.AIM_UP])),
    wallCling: Object.freeze(new Set([State.WALL_CLING_LEFT, State.WALL_CLING_RIGHT])),
    dragging: Object.freeze(new Set([
      State.DRAG_HOLD, State.DRAG_LEFT, State.DRAG_RIGHT,
      State.DRAG_UP, State.DRAG_DOWN
    ]))
  });

  const locked = Object.freeze({
    branch: 'locked', hoverPose: false, pauseOnHover: false,
    pointerAction: null, dragPose: false
  });
  const interactiveGrounded = Object.freeze({
    branch: 'grounded', hoverPose: true, pauseOnHover: true,
    pointerAction: 'drag', dragPose: false
  });
  const draggableGrounded = Object.freeze({
    branch: 'grounded', hoverPose: false, pauseOnHover: false,
    pointerAction: 'drag', dragPose: false
  });
  const dragging = Object.freeze({
    branch: 'dragging', hoverPose: false, pauseOnHover: false,
    pointerAction: null, dragPose: true
  });
  const slingReady = Object.freeze({
    branch: 'slingshot', hoverPose: false, pauseOnHover: false,
    pointerAction: 'aim', dragPose: false
  });

  const stateCapabilities = Object.freeze({
    [State.IDLE]: interactiveGrounded,
    [State.WALK_LEFT]: interactiveGrounded,
    [State.WALK_RIGHT]: interactiveGrounded,
    [State.SLEEP]: interactiveGrounded,
    [State.WALL_CLING_LEFT]: draggableGrounded,
    [State.WALL_CLING_RIGHT]: draggableGrounded,
    [State.LANDING]: draggableGrounded,
    [State.DIZZY]: draggableGrounded,
    [State.SLING_READY]: slingReady,
    [State.DRAG_HOLD]: dragging,
    [State.DRAG_LEFT]: dragging,
    [State.DRAG_RIGHT]: dragging,
    [State.DRAG_UP]: dragging,
    [State.DRAG_DOWN]: dragging,
    ...Object.fromEntries(Object.values(State)
      .filter((state) => ![
        State.IDLE, State.WALK_LEFT, State.WALK_RIGHT, State.SLEEP,
        State.WALL_CLING_LEFT, State.WALL_CLING_RIGHT, State.LANDING, State.DIZZY,
        State.SLING_READY, State.DRAG_HOLD, State.DRAG_LEFT, State.DRAG_RIGHT,
        State.DRAG_UP, State.DRAG_DOWN
      ].includes(state))
      .map((state) => [state, locked]))
  });

  function capabilitiesFor(state) {
    return stateCapabilities[state] || locked;
  }

  function hasState(state) {
    return Object.prototype.hasOwnProperty.call(stateLabels, state);
  }

  return Object.freeze({
    State,
    stateLabels,
    groups,
    capabilitiesFor,
    hasState
  });
});
