const assert = require('node:assert/strict');
const test = require('node:test');
const { DefaultDesktopScene } = require('../src/engine/scene/default');

test('default desktop scene exposes the common scene lifecycle', () => {
  const calls = [];
  const scene = new DefaultDesktopScene({
    update: (dt) => calls.push(['update', dt]),
    draw: (context) => calls.push(['draw', context]),
    handleInput: (input) => input.control === 'drag',
    publicPose: () => ({ scenePose: 'idle', basePose: 'idle' }),
    resolveActorCollisions: (context) => [{ context }]
  });

  scene.update(0.016);
  scene.draw('canvas');

  assert.equal(scene.handleInput({ control: 'drag', phase: 'start' }), true);
  assert.deepEqual(scene.publicPose(), { scenePose: 'idle', basePose: 'idle' });
  assert.deepEqual(scene.rules(), { persistent: true, kind: 'desktop' });
  assert.deepEqual(scene.resolveActorCollisions({ actor: 'local' }), [{
    context: { actor: 'local' }
  }]);
  assert.deepEqual(calls, [['update', 0.016], ['draw', 'canvas']]);
});
