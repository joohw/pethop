const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SERVER_SCENE_INTERVAL_MS,
  ServerSceneCoordinator
} = require('../src/server-scene-coordinator');

function startEvent(gameId = 'runner') {
  return {
    eventId: 'start',
    gameId,
    sessionId: `shared-${gameId}`,
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    seq: 1,
    kind: 'session.start',
    payload: { seed: 71642 }
  };
}

test('server scene coordinator publishes authoritative progress every 50ms step', () => {
  const states = [];
  const coordinator = new ServerSceneCoordinator({
    publish: (state) => states.push(state)
  });
  const start = startEvent();

  assert.equal(SERVER_SCENE_INTERVAL_MS, 50);
  assert.equal(coordinator.start(start), true);
  assert.equal(coordinator.publishCurrent(start.gameId, start.sessionId), true);
  assert.equal(states.at(-1).payload.authority, 'server');
  assert.equal(states.at(-1).payload.sceneTick, 0);
  assert.equal(coordinator.input({
    ...start,
    eventId: 'input',
    seq: 2,
    kind: 'input',
    payload: { control: 'jump', phase: 'trigger' }
  }), true);
  coordinator.advanceBy(0.05);
  assert.equal(states.at(-1).payload.sceneTick, 6);
});

test('server scene ownership has participants but no host dependency', () => {
  const states = [];
  const coordinator = new ServerSceneCoordinator({
    publish: (state) => states.push(state)
  });
  const start = startEvent('ski-adventure');
  coordinator.start(start);
  coordinator.join({
    ...start,
    eventId: 'join',
    actorPetId: 'pet-b',
    actorOwnerId: 'owner-b',
    kind: 'session.join'
  });
  coordinator.input({
    ...start,
    eventId: 'input',
    seq: 2,
    kind: 'input',
    payload: { control: 'jump', phase: 'trigger' }
  });
  coordinator.advanceBy(0.5);
  const before = states.at(-1).payload.sceneTick;

  assert.deepEqual(
    coordinator.leave(start.gameId, start.sessionId, 'pet-a'),
    { accepted: true, ended: false }
  );
  coordinator.advanceBy(0.5);
  assert.equal(states.at(-1).payload.sceneTick > before, true);
  assert.deepEqual(
    coordinator.leave(start.gameId, start.sessionId, 'pet-b'),
    { accepted: true, ended: true }
  );
  assert.equal(coordinator.sessions.size, 0);
});
