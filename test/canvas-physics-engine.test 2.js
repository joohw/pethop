const assert = require('node:assert/strict');
const test = require('node:test');
const {
  CanvasPhysicsEngine,
  FixedStepClock,
  collisionBetweenShapes,
  transformCollider,
  PlanckPhysicsEngine,
  getPlanck,
  hasPlanck,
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

test('planck physics engine exposes the bundled Planck API', () => {
  assert.equal(hasPlanck(), true);
  assert.equal(typeof getPlanck().World, 'function');
  assert.equal(typeof PlanckPhysicsEngine.available(), 'boolean');
});

test('planck physics engine steps bodies in canvas units and reports contacts', () => {
  const engine = new PlanckPhysicsEngine({
    gravity: { x: 0, y: 600 },
    pixelsPerMeter: 100,
    fixedHz: 60
  });
  const ground = engine.createBody({ id: 'ground', type: 'static' });
  engine.createEdge(ground, {
    x1: -200,
    y1: 100,
    x2: 200,
    y2: 100,
    friction: 0.8,
    userData: { id: 'ground-edge' }
  });
  engine.createBody({ id: 'ball', x: 0, y: 20 });
  engine.createCircle('ball', {
    radius: 10,
    density: 1,
    restitution: 0,
    userData: { id: 'ball-circle' }
  });
  let beginContacts = 0;
  engine.on('begin-contact', () => {
    beginContacts += 1;
  });

  for (let index = 0; index < 180; index += 1) {
    engine.step(1 / 60);
  }

  const snapshot = engine.snapshot('ball');
  assert.ok(snapshot.y > 80);
  assert.ok(snapshot.y < 92);
  assert.ok(Math.abs(snapshot.vy) < 6);
  assert.ok(beginContacts >= 1);
  assert.equal(engine.bodyForId('ball'), engine.resolveBody('ball'));
  assert.equal(snapshot.id, 'ball');

  const contactEvents = engine.drainContactEvents('begin-contact');
  assert.ok(contactEvents.some((event) =>
    event.bodyIdA === 'ground' &&
      event.bodyIdB === 'ball' &&
      event.fixtureIdA === 'ground-edge' &&
      event.fixtureIdB === 'ball-circle' &&
      event.points.length >= 1
  ));
});

test('planck physics engine supports conversion, sync, queries and ray casts', () => {
  const engine = new PlanckPhysicsEngine({
    gravity: { x: 0, y: 0 },
    pixelsPerMeter: 50,
    fixedHz: 60
  });
  const body = engine.createBody({ id: 'crate', x: 25, y: 30, vx: 100 });
  const fixture = engine.createBox('crate', {
    width: 20,
    height: 10,
    density: 1,
    userData: { id: 'crate-box' }
  });

  assert.doesNotThrow(() => engine.step(0, null));
  assert.equal(engine.meters(100), 2);
  assert.deepEqual(engine.toCanvasPoint(engine.toPlanckVector({ x: 25, y: -30 })), {
    x: 25,
    y: -30
  });
  assert.deepEqual(
    {
      bodyId: engine.fixtureInfo(fixture).bodyId,
      fixtureId: engine.fixtureInfo(fixture).fixtureId,
      sensor: engine.fixtureInfo(fixture).sensor
    },
    { bodyId: 'crate', fixtureId: 'crate-box', sensor: false }
  );

  for (let index = 0; index < 30; index += 1) {
    engine.step(1 / 60);
  }
  const object = {};
  engine.syncBodyToObject(body, object);
  assert.ok(object.x > 70);
  assert.equal(object.rotation, 0);

  object.x = 10;
  object.y = 12;
  object.vx = -50;
  object.vy = 25;
  object.rotation = 0.3;
  engine.syncObjectToBody(object, 'crate');
  assert.ok(Math.abs(engine.snapshot('crate').x - 10) < 1e-9);
  assert.ok(Math.abs(engine.snapshot('crate').vx - -50) < 1e-9);

  assert.ok(engine.queryAABB({ x: 0, y: 0, width: 30, height: 30 }).length >= 1);
  assert.ok(engine.rayCast({ x: 10, y: -20 }, { x: 10, y: 40 }).length >= 1);
  assert.equal(engine.destroyBody('crate'), true);
  assert.equal(engine.bodyForId('crate'), null);
});

test('planck physics engine creates polygons, generic fixtures and can reset worlds', () => {
  const engine = new PlanckPhysicsEngine({
    gravity: { x: 0, y: 0 },
    pixelsPerMeter: 100,
    fixedHz: 60
  });
  engine.createBody({ id: 'terrain', type: 'static' });
  const triangle = engine.createPolygon('terrain', {
    points: [
      { x: 0, y: 0 },
      { x: 80, y: 0 },
      { x: 40, y: -40 }
    ],
    isSensor: true,
    userData: 'triangle-sensor'
  });
  const rawCircle = engine.getPlanck().Circle(
    engine.toPlanckVector({ x: 120, y: 0 }),
    engine.meters(10)
  );
  const marker = engine.createFixture('terrain', rawCircle, {
    isSensor: true,
    userData: { id: 'marker' }
  });

  assert.equal(engine.fixtureIdFor(triangle), 'triangle-sensor');
  assert.equal(engine.fixtureInfo(marker).fixtureId, 'marker');
  assert.ok(engine.queryAABB({ x: -10, y: -50, width: 150, height: 80 }).length >= 2);

  engine.clear();
  assert.equal(engine.bodyForId('terrain'), null);
  assert.equal(engine.world.getBodyCount(), 0);
});
