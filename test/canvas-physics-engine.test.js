const assert = require('node:assert/strict');
const test = require('node:test');
const {
  SLINGSHOT_CONFIG,
  CanvasPhysicsEngine,
  FixedStepClock,
  advanceSlingshotFlight,
  advanceSlingshotReturn,
  collisionBetweenShapes,
  slingshotLaunchVelocity,
  transformCollider,
  transformEllipse
} = require('../src/engine/scene/physics');

function createEngine(overrides = {}) {
  return new CanvasPhysicsEngine({
    canvas: { worldBounds: () => ({ x: 0, y: 0, width: 200, height: 120 }) },
    getShape: (body) => ({ x: body.x, y: body.y, radiusX: 10, radiusY: 10 }),
    collider: { radiusX: 10, radiusY: 10 },
    gravity: 120,
    ...overrides
  });
}

test('fixed-step clock decouples simulation ticks from render frame duration', () => {
  const clock = new FixedStepClock({ fixedHz: 100 });
  const ticks = [];

  assert.equal(clock.advance(0.006, (dt) => ticks.push(dt)).steps, 0);
  assert.equal(clock.advance(0.026, (dt) => ticks.push(dt)).steps, 3);
  assert.deepEqual(ticks, [0.01, 0.01, 0.01]);
});

test('canvas physics integrates gravity and reflects against camera world bounds', () => {
  const impacts = [];
  const engine = createEngine({ onImpact: (speed) => impacts.push(speed) });
  const body = { x: 100, y: 105, vx: 40, vy: 100 };

  engine.integrate(body, 0.1);
  const contacts = engine.resolveBounds(body);

  assert.equal(contacts.bottom, true);
  assert.equal(body.y, 110);
  assert.ok(body.vy < 0);
  assert.equal(impacts.length, 1);
});

test('canvas physics can disable gravity for a single integration step', () => {
  const engine = createEngine();
  const body = { x: 50, y: 50, vx: 30, vy: -20 };

  engine.integrate(body, 0.5, { gravity: 0 });

  assert.equal(body.vx, 30);
  assert.equal(body.vy, -20);
  assert.equal(body.x, 65);
  assert.equal(body.y, 40);
});

test('canvas physics applies frame-rate-independent velocity damping', () => {
  const engine = createEngine({ gravity: 0 });
  const fullStep = { x: 0, y: 0, vx: 100, vy: -80 };
  const halfSteps = { x: 0, y: 0, vx: 100, vy: -80 };

  engine.integrate(fullStep, 1 / 60, { velocityDampingAt60Hz: 0.985 });
  engine.integrate(halfSteps, 1 / 120, { velocityDampingAt60Hz: 0.985 });
  engine.integrate(halfSteps, 1 / 120, { velocityDampingAt60Hz: 0.985 });

  assert.ok(Math.abs(fullStep.vx - 98.5) < 1e-9);
  assert.ok(Math.abs(fullStep.vy - -78.8) < 1e-9);
  assert.ok(Math.abs(halfSteps.vx - fullStep.vx) < 1e-9);
  assert.ok(Math.abs(halfSteps.vy - fullStep.vy) < 1e-9);
});

test('shared slingshot motion launches, bounces, stops, and returns to its anchor', () => {
  const engine = new CanvasPhysicsEngine({
    canvas: { worldBounds: () => ({ x: 0, y: 0, width: 200, height: 120 }) },
    getShape: (body) => ({ x: body.x, y: body.y, radiusX: 0.001, radiusY: 0.001 }),
    collider: { radiusX: 0.001, radiusY: 0.001 },
    gravity: SLINGSHOT_CONFIG.gravity,
    restitution: SLINGSHOT_CONFIG.restitution
  });
  const anchor = { x: 120, y: 60 };
  const body = { x: 110, y: 60, vx: 0, vy: 0 };
  Object.assign(body, slingshotLaunchVelocity(anchor, body));

  assert.equal(body.vx, 200);
  let bounced = false;
  let stopped = false;
  for (let step = 0; step < 5000 && !stopped; step += 1) {
    const result = advanceSlingshotFlight(engine, body, 1 / 120);
    bounced ||= result.contacts.left || result.contacts.right ||
      result.contacts.top || result.contacts.bottom;
    stopped = result.stopped;
  }
  assert.equal(bounced, true);
  assert.equal(stopped, true);
  assert.equal(body.vx, 0);
  assert.equal(body.vy, 0);

  let returned = false;
  for (let step = 0; step < 1000 && !returned; step += 1) {
    returned = advanceSlingshotReturn(body, anchor, 1 / 120).complete;
  }
  assert.equal(returned, true);
  assert.deepEqual({ x: body.x, y: body.y }, anchor);
});

test('ellipse collider follows entity-local offset, scale and rotation', () => {
  const shape = transformEllipse(
    { x: 100, y: 200 },
    { radiusX: 20, radiusY: 10, offsetX: 5, offsetY: -2 },
    { rotation: Math.PI / 2, sx: 2, sy: 1, bob: 3 }
  );

  assert.ok(Math.abs(shape.x - 102) < 1e-9);
  assert.ok(Math.abs(shape.y - 213) < 1e-9);
  assert.ok(Math.abs(shape.radiusX - 10) < 1e-9);
  assert.ok(Math.abs(shape.radiusY - 40) < 1e-9);
});

test('polygon collider follows entity transform and collides with ellipses through SAT', () => {
  const polygon = transformCollider(
    { x: 50, y: 50 },
    {
      type: 'polygon',
      points: [
        { x: -10, y: -8 },
        { x: 10, y: -8 },
        { x: 12, y: 8 },
        { x: -12, y: 8 }
      ]
    },
    { flip: true, rotation: Math.PI / 2 }
  );
  assert.equal(polygon.type, 'polygon');
  assert.equal(polygon.points.length, 4);
  const contact = collisionBetweenShapes(
    { type: 'ellipse', x: 50, y: 50, radiusX: 8, radiusY: 8 },
    polygon
  );
  assert.ok(contact);
  assert.ok(contact.depth > 0);
  assert.equal(collisionBetweenShapes(
    { type: 'ellipse', x: 100, y: 100, radiusX: 8, radiusY: 8 },
    polygon
  ), null);
});

test('obstacle collision moves only the authoritative local body', () => {
  const engine = createEngine();
  const local = { x: 50, y: 50, vx: 100, vy: 0, direction: 1 };
  const remote = {
    petId: 'remote',
    x: 65,
    y: 50,
    vx: -20,
    vy: 0,
    hit: 0
  };
  const originalRemote = { x: remote.x, y: remote.y, vx: remote.vx, vy: remote.vy };

  const contacts = engine.resolveObstacles(local, new Map([[remote.petId, remote]]));

  assert.equal(contacts.length, 1);
  assert.notEqual(local.x, 50);
  assert.deepEqual(
    { x: remote.x, y: remote.y, vx: remote.vx, vy: remote.vy },
    originalRemote
  );
  assert.ok(remote.hit > 0);
});
