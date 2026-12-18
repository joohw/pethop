const test = require('node:test');
const assert = require('node:assert/strict');
const { World } = require('../src/engine/scene/world');

function topology() {
  return {
    x: 0,
    y: 0,
    width: 3840,
    height: 1080,
    selectedDisplayId: 'left',
    developmentMode: true,
    primary: { x: 1920, y: 0, width: 1920, height: 1080 },
    displays: [
      { id: 'left', index: 0, role: 'secondary', x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 },
      { id: 'primary', index: 1, role: 'primary', x: 1920, y: 0, width: 1920, height: 1080, scaleFactor: 1 }
    ]
  };
}

test('world owns display topology, selection, and bounds', () => {
  const world = new World(topology());
  assert.deepEqual(world.bounds, { x: 0, y: 0, width: 3840, height: 1080 });
  assert.equal(world.selectedDisplay().id, 'left');
  assert.equal(world.displayAtPoint(2200, 100).id, 'primary');
  assert.equal(world.displayForRemote({ targetDisplayId: 'primary' }).id, 'primary');
  assert.equal(world.developmentMode, true);

  world.update({ ...topology(), selectedDisplayId: 'primary', developmentMode: false });
  assert.equal(world.selectedDisplay().id, 'primary');
  assert.equal(world.developmentMode, false);
});

test('world encodes and decodes display-local positions for a character collider', () => {
  const world = new World(topology());
  const display = world.selectedDisplay();
  const collider = { radiusX: 40, radiusY: 45, offsetX: 0, offsetY: 0 };
  const encoded = world.encodeDisplaySpace({
    x: 500,
    y: 400,
    vx: 120,
    vy: -60,
    display,
    collider,
    fallbackRadius: 0
  });
  assert.equal(encoded.displayIndex, 0);
  assert.equal(encoded.petWidth, 80);
  assert.equal(encoded.u > 0 && encoded.u < 1, true);
  assert.equal(encoded.v > 0 && encoded.v < 1, true);
  const decoded = world.decodeDisplaySpace(encoded, 'left', collider, 0);
  assert.ok(Math.abs(decoded.x - 500) < 0.001);
  assert.ok(Math.abs(decoded.y - 400) < 0.001);
  assert.ok(Math.abs(decoded.vx - 120) < 0.001);
  assert.ok(Math.abs(decoded.vy + 60) < 0.001);
});

test('world falls back to a synthetic primary display when topology has no display list', () => {
  const world = new World({
    width: 1280,
    height: 720,
    primary: { x: 0, y: 0, width: 1280, height: 720 }
  });
  assert.equal(world.displays.length, 1);
  assert.equal(world.selectedDisplay().role, 'primary');
  assert.equal(world.selectedDisplay().width, 1280);
});
