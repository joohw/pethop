const assert = require('node:assert/strict');
const test = require('node:test');

const {
  State,
  stateLabels,
  groups,
  capabilitiesFor,
  hasState
} = require('../src/pet-state-model');

test('state model defines labels, groups, and capabilities for every runtime state', () => {
  for (const state of Object.values(State)) {
    assert.equal(hasState(state), true, state);
    assert.equal(typeof stateLabels[state], 'string', state);
    assert.equal(typeof capabilitiesFor(state).branch, 'string', state);
  }
  assert.equal(groups.airborne.has(State.FLY_LEFT), true);
  assert.equal(groups.dragging.has(State.DRAG_HOLD), true);
  assert.deepEqual(
    [...groups.slingshotFlight],
    [State.FLY_LEFT, State.FLY_RIGHT]
  );
});

test('only settled grounded states allow a hover interaction pause', () => {
  for (const state of [State.IDLE, State.WALK_LEFT, State.WALK_RIGHT, State.SLEEP]) {
    assert.equal(capabilitiesFor(state).hoverPose, true, state);
    assert.equal(capabilitiesFor(state).pauseOnHover, true, state);
  }
  for (const state of [
    State.SLING_READY, State.AIM_UP, State.FLY_LEFT, State.FLY_DOWN,
    State.IMPACT, State.LANDING, State.HEART, State.PUNCHED_LEFT, State.PLAYING
  ]) {
    assert.equal(capabilitiesFor(state).hoverPose, false, state);
    assert.equal(capabilitiesFor(state).pauseOnHover, false, state);
  }
});

test('pointer actions are guarded independently from hover presentation', () => {
  assert.equal(capabilitiesFor(State.IDLE).pointerAction, 'drag');
  assert.equal(capabilitiesFor(State.SLING_READY).pointerAction, 'aim');
  assert.equal(capabilitiesFor(State.FLY_LEFT).pointerAction, null);
  assert.equal(capabilitiesFor(State.PUNCHED_RIGHT).pointerAction, null);
  assert.equal(capabilitiesFor(State.DRAG_RIGHT).dragPose, true);
});
