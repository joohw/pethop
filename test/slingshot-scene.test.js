const assert = require('node:assert/strict');
const test = require('node:test');
const { SlingshotScene } = require('../src/slingshot-scene');

test('slingshot owns its resource lifecycle and can exit itself', () => {
  const calls = [];
  let complete = false;
  const scene = new SlingshotScene({
    enter: () => calls.push('enter'),
    update: () => calls.push('update'),
    draw: () => calls.push('draw'),
    shouldExit: () => complete,
    requestExit: (reason) => calls.push(`exit:${reason}`)
  });

  scene.start();
  scene.update(0.016);
  scene.draw({});
  complete = true;
  scene.update(0.016);

  assert.deepEqual(calls, [
    'enter',
    'update',
    'draw',
    'update',
    'exit:launch-complete'
  ]);
  assert.deepEqual(scene.rules(), {
    kind: 'slingshot',
    exitAfterLanding: true
  });
});
