const assert = require('node:assert/strict');
const test = require('node:test');
const {
  alignDesktopBoundsToViewport,
  mapNetworkSpace,
  mergeColliders,
  movementBounds,
  pointToRelative,
  relativeAfterPointerDelta,
  relativeToPoint,
  systemBarMovementBounds,
  travelBounds
} = require('../src/screen-space');

test('desktop coordinates account for a macOS menu-bar viewport offset', () => {
  const desktop = {
    x: 0,
    y: 0,
    width: 1512,
    height: 982,
    primary: { x: 0, y: 0, width: 1512, height: 982 },
    displays: [{
      id: 1,
      x: 0,
      y: 0,
      width: 1512,
      height: 982,
      workArea: { x: 0, y: 25, width: 1512, height: 932 }
    }]
  };

  const aligned = alignDesktopBoundsToViewport(desktop, {
    x: 0,
    y: 25,
    width: 1512,
    height: 957
  });

  assert.deepEqual(aligned.primary, { x: 0, y: -25, width: 1512, height: 982 });
  assert.equal(aligned.displays[0].y, -25);
  assert.equal(aligned.displays[0].y + aligned.displays[0].height, 957);
  assert.equal(aligned.displays[0].workArea.y, 0);
  assert.equal(aligned.height, 957);
});

test('desktop movement uses the physical display and may overlap the macOS Dock', () => {
  const display = {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    workArea: { x: 0, y: 25, width: 1920, height: 965 }
  };
  const collider = { radiusX: 40, radiusY: 44, offsetX: 0, offsetY: 0 };
  const movement = movementBounds(display);
  const travel = travelBounds(display, collider);

  assert.equal(movement, display);
  assert.equal(travel.minY, 44);
  assert.equal(travel.minY + travel.height, display.height - collider.radiusY);
});

test('system bar avoidance uses the Windows work area', () => {
  const display = {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    workArea: { x: 0, y: 0, width: 1920, height: 1040 }
  };

  assert.deepEqual(
    systemBarMovementBounds(display, 'win32', true),
    display.workArea
  );
  assert.equal(systemBarMovementBounds(display, 'win32', false), display);
});

test('system bar avoidance excludes the macOS menu bar but keeps the Dock available', () => {
  const display = {
    x: 0,
    y: 0,
    width: 1512,
    height: 982,
    workArea: { x: 80, y: 25, width: 1432, height: 907 }
  };

  assert.deepEqual(systemBarMovementBounds(display, 'darwin', true), {
    x: 0,
    y: 25,
    width: 1512,
    height: 957
  });
});

test('macOS menu-bar avoidance moves the full pet outline below the system bar', () => {
  const display = {
    x: 0,
    y: -25,
    width: 1512,
    height: 982,
    workArea: { x: 0, y: 0, width: 1512, height: 932 }
  };
  const collider = { radiusX: 40, radiusY: 44, offsetX: 3, offsetY: -2 };
  const fullScreenTravel = travelBounds(display, collider);
  const safeDisplay = {
    ...display,
    movementArea: { x: 0, y: 0, width: 1512, height: 957 }
  };
  const systemSafeTravel = travelBounds(safeDisplay, collider);

  assert.equal(fullScreenTravel.minY, 21);
  assert.equal(systemSafeTravel.minY, 46);
  assert.equal(systemSafeTravel.minY - fullScreenTravel.minY, 25);
});

test('movement bounds prefer a configured system-safe area', () => {
  const display = {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    movementArea: { x: 0, y: 0, width: 1920, height: 1040 }
  };

  assert.equal(movementBounds(display), display.movementArea);
});

test('pose colliders merge around their real alpha centers', () => {
  const merged = mergeColliders([
    { radiusX: 24, radiusY: 25, offsetX: 3, offsetY: 11 },
    { radiusX: 33, radiusY: 18, offsetX: -1, offsetY: 18 },
    { radiusX: 32, radiusY: 24, offsetX: 0, offsetY: -12 }
  ]);

  assert.deepEqual(merged, {
    radiusX: 33,
    radiusY: 36,
    offsetX: -1,
    offsetY: 0
  });
});

test('relative coordinates use the pet travel rectangle on offset macOS displays', () => {
  const source = { x: 0, y: 180, width: 1512, height: 982 };
  const target = { x: 1512, y: 0, width: 1920, height: 1080 };
  const collider = { radiusX: 38, radiusY: 42, offsetX: 3, offsetY: -2 };
  const sourceTravel = travelBounds(source, collider);
  const sourcePoint = {
    x: sourceTravel.minX + sourceTravel.width * 0.73,
    y: sourceTravel.minY + sourceTravel.height * 0.28
  };

  const relative = pointToRelative(sourcePoint, source, collider);
  const mapped = relativeToPoint(relative, target, collider);
  const targetTravel = travelBounds(target, collider);

  assert.ok(Math.abs(relative.u - 0.73) < 1e-9);
  assert.ok(Math.abs(relative.v - 0.28) < 1e-9);
  assert.ok(Math.abs(mapped.x - (targetTravel.minX + targetTravel.width * 0.73)) < 1e-9);
  assert.ok(Math.abs(mapped.y - (targetTravel.minY + targetTravel.height * 0.28)) < 1e-9);
});

test('network coordinates map to the same relative travel position', () => {
  const display = { x: 1512, y: 0, width: 1920, height: 1080 };
  const collider = { radiusX: 38, radiusY: 42, offsetX: 3, offsetY: -2 };
  const travel = travelBounds(display, collider);
  const mapped = mapNetworkSpace({
    u: 1,
    v: 0,
    velocityU: 0.25,
    velocityV: -0.5
  }, display, collider);

  assert.equal(mapped.x, travel.minX + travel.width);
  assert.equal(mapped.y, travel.minY);
  assert.equal(mapped.vx, travel.width * 0.25);
  assert.equal(mapped.vy, travel.height * -0.5);
});

test('desktop drag converts pointer delta directly into travel-rectangle UV delta', () => {
  const source = { x: -2560, y: 0, width: 2560, height: 1440 };
  const target = { x: 0, y: 0, width: 1920, height: 1080 };
  const collider = { radiusX: 38, radiusY: 42, offsetX: 3, offsetY: -2 };
  const start = { u: 0.61, v: 0.37 };
  const sourceTravel = travelBounds(source, collider);
  const moved = relativeAfterPointerDelta(start, {
    x: sourceTravel.width * 0.125,
    y: sourceTravel.height * -0.2
  }, source, collider);

  assert.deepEqual(relativeAfterPointerDelta(start, { x: 0, y: 0 }, source, collider), start);
  assert.ok(Math.abs(moved.u - 0.735) < 1e-12);
  assert.ok(Math.abs(moved.v - 0.17) < 1e-12);

  const targetTravel = travelBounds(target, collider);
  const mapped = relativeToPoint(moved, target, collider);
  assert.ok(Math.abs(mapped.x - (targetTravel.minX + targetTravel.width * 0.735)) < 1e-9);
  assert.ok(Math.abs(mapped.y - (targetTravel.minY + targetTravel.height * 0.17)) < 1e-9);
});
