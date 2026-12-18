const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ACTIVE_INTERVAL_MS,
  MOVING_INTERVAL_MS,
  KEYFRAME_INTERVAL_MS,
  NetworkPublishScheduler,
  intervalForState
} = require('../src/network-publish-policy');

function signature(overrides = {}) {
  return {
    state: 'idle',
    direction: 1,
    rotation: 0,
    u: 0.25,
    v: 0.5,
    velocityU: 0,
    velocityV: 0,
    ...overrides
  };
}

test('network publish policy uses faster ticks for active movement', () => {
  assert.equal(intervalForState('fly-rise-right'), ACTIVE_INTERVAL_MS);
  assert.equal(intervalForState('fly-up'), ACTIVE_INTERVAL_MS);
  assert.equal(intervalForState('walk-right'), MOVING_INTERVAL_MS);
  assert.equal(intervalForState('idle') > MOVING_INTERVAL_MS, true);
});

test('network publish policy sends transitions immediately and suppresses unchanged frames', () => {
  const scheduler = new NetworkPublishScheduler();
  assert.equal(scheduler.shouldPublish({
    now: 0,
    state: 'idle',
    signature: signature()
  }), true);
  assert.equal(scheduler.shouldPublish({
    now: 100,
    state: 'idle',
    signature: signature()
  }), false);
  assert.equal(scheduler.shouldPublish({
    now: 101,
    state: 'walk-right',
    signature: signature({ state: 'walk-right', u: 0.251 })
  }), true);
});

test('network publish policy rate-limits motion and emits a periodic keyframe', () => {
  const scheduler = new NetworkPublishScheduler();
  scheduler.shouldPublish({ now: 0, state: 'walk-right', signature: signature({
    state: 'walk-right'
  }) });
  assert.equal(scheduler.shouldPublish({
    now: MOVING_INTERVAL_MS - 1,
    state: 'walk-right',
    signature: signature({ state: 'walk-right', u: 0.5 })
  }), false);
  assert.equal(scheduler.shouldPublish({
    now: MOVING_INTERVAL_MS,
    state: 'walk-right',
    signature: signature({ state: 'walk-right', u: 0.5 })
  }), true);
  assert.equal(scheduler.shouldPublish({
    now: MOVING_INTERVAL_MS + KEYFRAME_INTERVAL_MS,
    state: 'walk-right',
    signature: signature({ state: 'walk-right', u: 0.5 })
  }), true);
});

test('network publish policy reports topology only when it changes', () => {
  const scheduler = new NetworkPublishScheduler();
  const topology = {
    virtualWidth: 1920,
    virtualHeight: 1080,
    displays: [{ index: 0, role: 'primary', width: 1920, height: 1080, scaleFactor: 1 }]
  };
  assert.equal(scheduler.observeTopology(topology), true);
  assert.equal(scheduler.observeTopology({ ...topology }), false);
  assert.equal(scheduler.observeTopology({ ...topology, virtualWidth: 2560 }), true);
});
