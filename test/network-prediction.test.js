const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateSceneGrabConfirmation } = require('../src/engine/network/prediction');

function preview(overrides = {}) {
  return {
    grabId: 'grab-1',
    point: { x: 140, y: 95 },
    anchor: { offsetX: 10, offsetY: -5 },
    authorityObserved: false,
    ...overrides
  };
}

test('scene grab preview ignores unrelated authority frames before the command is observed', () => {
  assert.deepEqual(evaluateSceneGrabConfirmation({
    preview: preview(),
    actor: { state: { sceneGrab: null } },
    authoritativeTransform: { x: 20, y: 30 }
  }), {
    confirmed: false,
    observedByAuthority: false
  });
});

test('scene grab preview waits while the matching authority grab is active', () => {
  assert.deepEqual(evaluateSceneGrabConfirmation({
    preview: preview(),
    actor: { state: { sceneGrab: { grabId: 'grab-1' } } },
    authoritativeTransform: { x: 130, y: 100 }
  }), {
    confirmed: false,
    observedByAuthority: true
  });
});

test('scene grab preview confirms release after observation or at the exact final anchor', () => {
  assert.equal(evaluateSceneGrabConfirmation({
    preview: preview({ authorityObserved: true }),
    actor: { state: { sceneGrab: null } },
    authoritativeTransform: { x: 400, y: 500 }
  }).confirmed, true);

  assert.equal(evaluateSceneGrabConfirmation({
    preview: preview(),
    actor: { state: { sceneGrab: null } },
    authoritativeTransform: { x: 130.2, y: 99.8 }
  }).confirmed, true);
});
