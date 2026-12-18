const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AuthorityMode,
  SceneLifecycle,
  SceneReplicaStore,
  createSceneContext,
  sceneKey
} = require('../src/engine/scene/context');

test('scene contexts make desktop owner authority and shared sessions host authority', () => {
  const desktop = createSceneContext({
    sceneId: 'default',
    sessionId: 'desktop-default',
    authorityPetId: 'local-pet'
  });
  assert.equal(desktop.key, sceneKey('default', 'desktop-default'));
  assert.equal(desktop.authorityMode, AuthorityMode.OWNER);
  assert.equal(desktop.authorityPetId, null);
  assert.equal(desktop.authorityEpoch, 0);
  assert.equal(desktop.lifecycle, SceneLifecycle.ACTIVE);

  const runner = createSceneContext({
    sceneId: 'runner',
    sessionId: 'shared',
    authorityPetId: 'host-pet',
    authorityEpoch: 3
  });
  assert.equal(runner.authorityMode, AuthorityMode.SESSION_HOST);
  assert.equal(runner.authorityPetId, 'host-pet');
  assert.equal(runner.authorityEpoch, 3);
});

test('replica store isolates desktop state, presence, and authority actors', () => {
  const store = new SceneReplicaStore();
  assert.equal(store.rememberDesktop({
    petId: 'pet-b',
    seq: 4,
    state: 'idle',
    space: { u: 0.2, v: 0.3 }
  }), true);
  assert.equal(store.rememberPresence({
    petId: 'pet-b',
    seq: 8,
    sceneId: 'runner',
    sessionId: 'shared',
    transform: { x: 50, y: 60 }
  }), true);
  assert.equal(store.rememberAuthorityActor({
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTick: 12
  }, {
    petId: 'pet-b',
    pose: { transform: { x: 90, y: 70 } }
  }), true);

  assert.equal(store.desktopSnapshot('pet-b').space.u, 0.2);
  assert.equal(store.authorityActor('runner', 'shared', 'pet-b').actor.pose.transform.x, 90);
  assert.equal(store.rememberAuthorityActor({
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTick: 11
  }, { petId: 'pet-b', pose: { transform: { x: 500, y: 500 } } }), false);
  assert.equal(store.authorityActor('runner', 'shared', 'pet-b').actor.pose.transform.x, 90);

  store.removeSceneCharacter('runner', 'shared', 'pet-b');
  assert.equal(store.authorityActor('runner', 'shared', 'pet-b'), null);
  assert.equal(store.desktopSnapshot('pet-b').space.u, 0.2);
});
