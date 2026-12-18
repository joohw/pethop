const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SceneActorPresentation,
  projectedEntity
} = require('../src/engine/player/presentation');
const {
  SceneMultiplayerPlayback
} = require('../src/engine/network/multiplayer-playback');

function actor(petId, sceneTick, x) {
  return {
    petId,
    state: {
      sceneTick,
      playerState: sceneTick < 12 ? 'run' : 'jump',
      player: { grounded: sceneTick < 12 }
    },
    pose: {
      scenePose: 'run',
      basePose: 'run',
      transform: {
        x,
        y: 80,
        vx: 120,
        vy: 0,
        rotation: 0,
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

test('scene actor presentation projects one authority actor over local state', () => {
  const player = { x: 10, y: 20, width: 40, height: 50, grounded: true };
  const presentation = new SceneActorPresentation({
    entity: () => player,
    state: () => ({ playerState: 'run', hitTimer: 0 })
  });
  assert.equal(presentation.view().entity, player);

  presentation.setActor({
    ...actor('pet-a', 6, 300),
    state: { playerState: 'jump', hitTimer: 0.4, player: { grounded: false } }
  });
  const view = presentation.view();
  assert.equal(view.entity.x, 270);
  assert.equal(view.entity.y, 46);
  assert.equal(view.entity.grounded, false);
  assert.equal(view.state.playerState, 'jump');
  assert.equal(view.state.hitTimer, 0.4);
  assert.equal(player.x, 10);
});

test('projected entities preserve local-only fields without overriding authority transform', () => {
  const entity = projectedEntity(
    { x: 1, y: 2, width: 20, height: 30, custom: 'local' },
    {
      state: { player: { x: 999, customState: true } },
      pose: { transform: { x: 100, y: 200, width: 40, height: 60 } }
    }
  );
  assert.equal(entity.x, 80);
  assert.equal(entity.y, 170);
  assert.equal(entity.custom, 'local');
  assert.equal(entity.customState, true);
});

test('scene multiplayer playback adapts delay and owns presentation binding', () => {
  const playback = new SceneMultiplayerPlayback({
    localPetId: 'guest',
    tickRate: 120,
    now: () => 0
  });
  const received = [];
  const presentation = { setActor: (value) => received.push(value), reset() {} };
  const frame = (sceneTick, x) => ({
    sceneId: 'runner',
    sessionId: 'shared',
    sceneTick,
    actors: [actor('guest', sceneTick, x), actor('host', sceneTick, x + 100)]
  });
  playback.push(frame(0, 0), 0);
  playback.push(frame(6, 12), 0.05);
  const stableDelay = playback.timeline.delayTicks / playback.tickRate;
  assert.equal(stableDelay, 0.1);

  playback.push(frame(12, 24), 0.14);
  const jitterDelay = playback.timeline.delayTicks / playback.tickRate;
  assert.ok(jitterDelay > stableDelay);
  assert.ok(jitterDelay <= 0.18);

  for (let index = 0; index < 10; index += 1) {
    playback.update(1 / 60, presentation);
  }
  assert.equal(playback.localActor.petId, 'guest');
  assert.equal(received.at(-1).petId, 'guest');
});
