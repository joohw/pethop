const assert = require('node:assert/strict');
const test = require('node:test');
const { CanvasCamera, CanvasViewport } = require('../src/engine/scene/canvas');

test('canvas viewport maps local, world and canvas coordinates through the camera origin', () => {
  const camera = new CanvasCamera({ x: 1000, y: 500 });
  const canvas = new CanvasViewport({
    camera,
    getViewport: () => ({ x: 40, y: 20, width: 800, height: 600 })
  });

  assert.deepEqual(canvas.worldBounds(), { x: 1000, y: 500, width: 800, height: 600 });
  assert.deepEqual(canvas.worldToCanvas({ x: 1120, y: 580 }), { x: 160, y: 100 });
  assert.deepEqual(canvas.canvasToWorld({ x: 160, y: 100 }), { x: 1120, y: 580 });
  assert.deepEqual(canvas.localToWorld({ x: 10, y: 0 }, {
    x: 100,
    y: 200,
    rotation: Math.PI / 2,
    scaleX: 2,
    scaleY: 1
  }), { x: 100, y: 220 });

  camera.lookAt({ x: 1400, y: 800 }, canvas.viewport());
  assert.deepEqual(canvas.worldBounds(), { x: 1000, y: 500, width: 800, height: 600 });
});

test('canvas viewport applies camera projection around world drawing', () => {
  const calls = [];
  const context = {
    save: () => calls.push('save'),
    beginPath: () => calls.push('begin'),
    rect: (...args) => calls.push(['rect', ...args]),
    clip: () => calls.push('clip'),
    translate: (...args) => calls.push(['translate', ...args]),
    restore: () => calls.push('restore')
  };
  const canvas = new CanvasViewport({
    camera: new CanvasCamera({ x: 100, y: 50 }),
    getViewport: () => ({ x: 10, y: 20, width: 300, height: 200 })
  });

  canvas.draw(context, () => calls.push('draw-world'));

  assert.deepEqual(calls, [
    'save',
    'begin',
    ['rect', 10, 20, 300, 200],
    'clip',
    ['translate', -90, -30],
    'draw-world',
    'restore'
  ]);
});
