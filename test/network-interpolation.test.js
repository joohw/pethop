const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SnapshotTimeline,
  interpolateAuthoritySnapshot
} = require('../src/engine/network/interpolation');

function actor(petId, tick, x, extra = {}) {
  return {
    petId,
    state: {
      version: 1,
      sceneTick: tick,
      playerState: extra.playerState || 'run',
      player: { x, y: 20, grounded: true },
      hitTimer: extra.hitTimer || 0
    },
    pose: {
      scenePose: extra.scenePose || 'run',
      basePose: extra.basePose || 'run',
      transform: {
        x,
        y: 50,
        vx: 120,
        vy: 0,
        rotation: extra.rotation || 0,
        direction: 1,
        width: 60,
        height: 68,
        scaleX: 1,
        scaleY: 1,
        opacity: 1
      }
    }
  };
}

function frame(tick, x, extra = {}) {
  return {
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTick: tick,
    actors: [actor('pet-a', tick, x, extra)]
  };
}

test('snapshot timeline renders between known authority ticks instead of extrapolating', () => {
  const timeline = new SnapshotTimeline({ tickRate: 120, delaySeconds: 0.1 });
  for (const tick of [0, 6, 12, 18, 24]) timeline.push(frame(tick, tick * 2));
  const positions = [];
  for (let index = 0; index < 12; index += 1) {
    positions.push(timeline.update(1 / 60).actors[0].pose.transform.x);
  }
  const moving = positions.filter((value) => value > 0);
  assert.ok(moving.length > 3);
  assert.ok(moving.every((value, index) => index === 0 || value >= moving[index - 1]));
  assert.ok(moving.at(-1) < 48);
  assert.ok(positions.every(Number.isFinite));
});

test('snapshot timeline absorbs irregular arrivals without moving actors backward', () => {
  const timeline = new SnapshotTimeline({ tickRate: 120, delaySeconds: 0.12 });
  const arrivals = [
    { at: 0, value: frame(0, 0) },
    { at: 65, value: frame(6, 12) },
    { at: 92, value: frame(12, 24) },
    { at: 180, value: frame(18, 36) },
    { at: 202, value: frame(24, 48) },
    { at: 286, value: frame(30, 60) },
    { at: 301, value: frame(36, 72) }
  ];
  let arrivalIndex = 0;
  const positions = [];
  for (let now = 0; now <= 350; now += 5) {
    while (arrivals[arrivalIndex]?.at <= now) {
      timeline.push(arrivals[arrivalIndex].value);
      arrivalIndex += 1;
    }
    const sample = timeline.update(0.005);
    if (sample) positions.push(sample.actors[0].pose.transform.x);
  }
  assert.ok(positions.every((value, index) => index === 0 || value >= positions[index - 1]));
  assert.ok(positions.at(-1) < 72);
});

test('authority interpolation blends continuous state and holds discrete actions to their tick', () => {
  const sample = interpolateAuthoritySnapshot(
    frame(10, 100, { hitTimer: 1, rotation: Math.PI * 0.9 }),
    frame(20, 200, {
      hitTimer: 0,
      rotation: -Math.PI * 0.9,
      playerState: 'jump',
      scenePose: 'jump',
      basePose: 'jump'
    }),
    0.75
  );
  assert.equal(sample.sceneTick, 17);
  assert.equal(sample.actors[0].pose.transform.x, 175);
  assert.equal(sample.actors[0].state.hitTimer, 0.25);
  assert.equal(sample.actors[0].state.playerState, 'run');
  assert.ok(sample.actors[0].pose.transform.rotation > Math.PI * 0.9);
  assert.equal(interpolateAuthoritySnapshot(
    frame(10, 100),
    frame(20, 200, { playerState: 'jump' }),
    1
  ).actors[0].state.playerState, 'jump');
});

test('large authority teleports hold the old pose then reset at the new tick', () => {
  const from = frame(10, 100);
  const to = frame(20, 900);
  assert.equal(interpolateAuthoritySnapshot(from, to, 0.9).actors[0].pose.transform.x,
    100);
  assert.equal(interpolateAuthoritySnapshot(from, to, 1).actors[0].pose.transform.x,
    900);
});
