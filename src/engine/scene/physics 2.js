(function universalCanvasPhysics(root, factory) {
  const api = factory(resolvePlanckDependency(root));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasPhysics = api;
  function resolvePlanckDependency(scope) {
    if (scope?.planck) return scope.planck;
    if (typeof require === 'function') {
      try {
        return require('planck');
      } catch {
        return null;
      }
    }
    return null;
  }
})(typeof window !== 'undefined' ? window : globalThis, function createCanvasPhysicsApi(planckApi) {
  'use strict';

  const EMPTY_CONTACTS = Object.freeze({
    left: false,
    right: false,
    top: false,
    bottom: false
  });

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function normalizeBounds(bounds) {
    const x = finiteNumber(bounds?.x);
    const y = finiteNumber(bounds?.y);
    const width = Math.max(0, finiteNumber(bounds?.width));
    const height = Math.max(0, finiteNumber(bounds?.height));
    return { x, y, width, height };
  }

  function normalizeCollider(collider) {
    if (collider?.type === 'polygon' && Array.isArray(collider.points) &&
        collider.points.length >= 3) {
      const points = collider.points.map((point) => ({
        x: finiteNumber(point?.x),
        y: finiteNumber(point?.y)
      }));
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      const left = Math.min(...xs);
      const right = Math.max(...xs);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return {
        type: 'polygon',
        points,
        offsetX: (left + right) / 2,
        offsetY: (top + bottom) / 2,
        radiusX: Math.max(0.001, (right - left) / 2),
        radiusY: Math.max(0.001, (bottom - top) / 2)
      };
    }
    return {
      type: 'ellipse',
      radiusX: Math.max(0.001, finiteNumber(collider?.radiusX, 1)),
      radiusY: Math.max(0.001, finiteNumber(collider?.radiusY, 1)),
      offsetX: finiteNumber(collider?.offsetX),
      offsetY: finiteNumber(collider?.offsetY)
    };
  }

  function normalizePoint(point, fallback = { x: 0, y: 0 }) {
    return {
      x: finiteNumber(point?.x, fallback.x),
      y: finiteNumber(point?.y, fallback.y)
    };
  }

  function availablePlanck(api = planckApi) {
    return Boolean(api && typeof api.World === 'function' && typeof api.Vec2 === 'function');
  }

  function requirePlanck(api = planckApi) {
    if (availablePlanck(api)) return api;
    throw new Error('Planck physics is not available');
  }

  function normalizePlanckBodyType(type) {
    const value = String(type || 'dynamic').toLowerCase();
    return value === 'static' || value === 'kinematic' || value === 'dynamic'
      ? value
      : 'dynamic';
  }

  function transformEllipse(body, collider, transform = {}) {
    const shape = normalizeCollider(collider);
    const rotation = finiteNumber(transform.rotation);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const scaleX = Math.abs(finiteNumber(transform.sx ?? transform.scaleX, 1));
    const scaleY = Math.abs(finiteNumber(transform.sy ?? transform.scaleY, 1));
    const directionX = transform.flip ? -1 : 1;
    const localOffsetX = shape.offsetX * scaleX * directionX;
    const localOffsetY = shape.offsetY * scaleY;
    return {
      type: 'ellipse',
      x: body.x + localOffsetX * cos - localOffsetY * sin,
      y: body.y + finiteNumber(transform.bob) + localOffsetX * sin + localOffsetY * cos,
      radiusX: Math.hypot(shape.radiusX * scaleX * cos, shape.radiusY * scaleY * sin),
      radiusY: Math.hypot(shape.radiusX * scaleX * sin, shape.radiusY * scaleY * cos)
    };
  }

  function transformPolygon(body, collider, transform = {}) {
    const shape = normalizeCollider(collider);
    const rotation = finiteNumber(transform.rotation);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const scaleX = Math.abs(finiteNumber(transform.sx ?? transform.scaleX, 1));
    const scaleY = Math.abs(finiteNumber(transform.sy ?? transform.scaleY, 1));
    const directionX = transform.flip ? -1 : 1;
    const centerY = body.y + finiteNumber(transform.bob);
    const points = shape.points.map((point) => {
      const x = point.x * scaleX * directionX;
      const y = point.y * scaleY;
      return {
        x: body.x + x * cos - y * sin,
        y: centerY + x * sin + y * cos
      };
    });
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return {
      type: 'polygon',
      points,
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      radiusX: (right - left) / 2,
      radiusY: (bottom - top) / 2,
      rotation
    };
  }

  function transformCollider(body, collider, transform = {}) {
    return collider?.type === 'polygon'
      ? transformPolygon(body, collider, transform)
      : transformEllipse(body, collider, transform);
  }

  function shapeVertices(shape, segments = 16) {
    if (shape?.type === 'polygon') return shape.points;
    const vertices = [];
    for (let index = 0; index < segments; index += 1) {
      const angle = index / segments * Math.PI * 2;
      vertices.push({
        x: shape.x + Math.cos(angle) * shape.radiusX,
        y: shape.y + Math.sin(angle) * shape.radiusY
      });
    }
    return vertices;
  }

  function collisionBetweenShapes(first, second) {
    const firstVertices = shapeVertices(first);
    const secondVertices = shapeVertices(second);
    const axes = [];
    for (const vertices of [firstVertices, secondVertices]) {
      for (let index = 0; index < vertices.length; index += 1) {
        const a = vertices[index];
        const b = vertices[(index + 1) % vertices.length];
        const edgeX = b.x - a.x;
        const edgeY = b.y - a.y;
        const length = Math.hypot(edgeX, edgeY);
        if (length > 1e-9) axes.push({ x: -edgeY / length, y: edgeX / length });
      }
    }
    let minimumOverlap = Infinity;
    let normal = null;
    for (const axis of axes) {
      const firstProjection = firstVertices.map((point) => point.x * axis.x + point.y * axis.y);
      const secondProjection = secondVertices.map((point) => point.x * axis.x + point.y * axis.y);
      const overlap = Math.min(Math.max(...firstProjection), Math.max(...secondProjection)) -
        Math.max(Math.min(...firstProjection), Math.min(...secondProjection));
      if (overlap <= 0) return null;
      if (overlap < minimumOverlap) {
        minimumOverlap = overlap;
        normal = { ...axis };
      }
    }
    if (!normal) return null;
    const centerX = first.x - second.x;
    const centerY = first.y - second.y;
    if (centerX * normal.x + centerY * normal.y < 0) {
      normal.x *= -1;
      normal.y *= -1;
    }
    return { nx: normal.x, ny: normal.y, depth: minimumOverlap };
  }

  class FixedStepClock {
    constructor({ fixedHz = 120, maxFrameSeconds = 0.1, maxSteps = 12 } = {}) {
      if (!Number.isFinite(fixedHz) || fixedHz <= 0) {
        throw new TypeError('fixedHz must be a positive finite number');
      }
      this.fixedStep = 1 / fixedHz;
      this.maxFrameSeconds = Math.max(this.fixedStep, finiteNumber(maxFrameSeconds, 0.1));
      this.maxSteps = Math.max(1, Math.floor(finiteNumber(maxSteps, 12)));
      this.accumulator = 0;
    }

    advance(frameSeconds, tick) {
      if (typeof tick !== 'function') throw new TypeError('tick must be a function');
      const elapsed = Math.min(
        this.maxFrameSeconds,
        Math.max(0, finiteNumber(frameSeconds))
      );
      this.accumulator += elapsed;
      let steps = 0;
      while (this.accumulator >= this.fixedStep && steps < this.maxSteps) {
        tick(this.fixedStep);
        this.accumulator -= this.fixedStep;
        steps += 1;
      }
      if (steps === this.maxSteps && this.accumulator >= this.fixedStep) {
        this.accumulator %= this.fixedStep;
      }
      return {
        steps,
        alpha: this.accumulator / this.fixedStep
      };
    }

    reset() {
      this.accumulator = 0;
    }
  }

  class CanvasPhysicsEngine {
    constructor({
      canvas,
      getShape = null,
      getTransform = () => ({}),
      collider,
      fixedHz = 120,
      gravity = 920,
      restitution = 0.68,
      onImpact = () => {}
    } = {}) {
      if (getShape !== null && typeof getShape !== 'function') {
        throw new TypeError('CanvasPhysicsEngine shape provider must be a function');
      }
      if (typeof getTransform !== 'function') {
        throw new TypeError('CanvasPhysicsEngine transform provider must be a function');
      }
      if (!canvas || typeof canvas.worldBounds !== 'function') {
        throw new TypeError('CanvasPhysicsEngine requires a canvas viewport');
      }
      this.clock = new FixedStepClock({ fixedHz });
      this.canvas = canvas;
      this.getShape = getShape;
      this.getTransform = getTransform;
      this.collider = normalizeCollider(collider);
      this.gravity = finiteNumber(gravity, 920);
      this.restitution = Math.max(0, finiteNumber(restitution, 0.68));
      this.onImpact = onImpact;
      this.activeContacts = new Set();
      this.collisionCount = 0;
    }

    advance(frameSeconds, tick) {
      return this.clock.advance(frameSeconds, tick);
    }

    setCollider(collider) {
      this.collider = normalizeCollider(collider);
    }

    shapeFor(body) {
      if (this.getShape) return this.getShape(body);
      return transformCollider(body, this.collider, this.getTransform(body));
    }

    integrate(body, dt, {
      horizontalDampingAt60Hz = 1,
      velocityDampingAt60Hz = 1,
      gravity = this.gravity
    } = {}) {
      body.vy += finiteNumber(gravity, this.gravity) * dt;
      const velocityDamping = Math.max(0, finiteNumber(velocityDampingAt60Hz, 1));
      if (velocityDamping !== 1) {
        const factor = Math.pow(velocityDamping, dt * 60);
        body.vx *= factor;
        body.vy *= factor;
      }
      const damping = Math.max(0, finiteNumber(horizontalDampingAt60Hz, 1));
      if (damping !== 1) body.vx *= Math.pow(damping, dt * 60);
      body.x += body.vx * dt;
      body.y += body.vy * dt;
    }

    bounce(body, nx, ny, restitution = this.restitution) {
      const dot = body.vx * nx + body.vy * ny;
      if (dot >= 0) return false;
      const impactSpeed = Math.abs(dot);
      body.vx -= (1 + restitution) * dot * nx;
      body.vy -= (1 + restitution) * dot * ny;
      this.onImpact(impactSpeed);
      return true;
    }

    resolveBounds(body) {
      const bounds = normalizeBounds(this.canvas.worldBounds());
      if (bounds.width <= 0 || bounds.height <= 0) return { ...EMPTY_CONTACTS };
      const left = bounds.x;
      const top = bounds.y;
      const right = bounds.x + bounds.width;
      const bottom = bounds.y + bounds.height;
      const contacts = { ...EMPTY_CONTACTS };
      let shape = this.shapeFor(body);

      if (shape.x - shape.radiusX < left) {
        body.x += left - (shape.x - shape.radiusX);
        this.bounce(body, 1, 0);
        contacts.left = true;
      } else if (shape.x + shape.radiusX > right) {
        body.x -= shape.x + shape.radiusX - right;
        this.bounce(body, -1, 0);
        contacts.right = true;
      }

      shape = this.shapeFor(body);
      if (shape.y - shape.radiusY < top) {
        body.y += top - (shape.y - shape.radiusY);
        this.bounce(body, 0, 1);
        contacts.top = true;
      } else if (shape.y + shape.radiusY > bottom) {
        body.y -= shape.y + shape.radiusY - bottom;
        this.bounce(body, 0, -1);
        body.vx *= 0.88;
        contacts.bottom = true;
      }
      return contacts;
    }

    resolveObstacles(body, obstacles, velocityOverride = null) {
      const nextContacts = new Set();
      const contacts = [];
      for (const obstacle of obstacles.values()) {
        const localShape = this.shapeFor(body);
        const obstacleCollider = obstacle.activeCollider || obstacle.collider || this.collider;
        const obstacleShape = transformCollider(
          obstacle,
          obstacleCollider,
          {
            flip: Number(obstacle.direction) < 0,
            rotation: Number(obstacle.publicRotation) || 0
          }
        );
        const collision = collisionBetweenShapes(localShape, obstacleShape);
        if (!collision) continue;
        const { nx, ny, depth } = collision;
        const correction = Math.max(0, depth - 0.4) * 0.92 + Math.min(depth, 0.4);
        body.x += nx * correction;
        body.y += ny * correction;

        const localVx = velocityOverride?.vx ?? body.vx;
        const localVy = velocityOverride?.vy ?? body.vy;
        const relativeVx = localVx - (obstacle.vx || 0);
        const relativeVy = localVy - (obstacle.vy || 0);
        const normalSpeed = relativeVx * nx + relativeVy * ny;
        const impactSpeed = Math.max(0, -normalSpeed);

        if (normalSpeed < 0) {
          const restitution = impactSpeed > 500 ? 0.78 : impactSpeed > 120 ? 0.58 : 0.34;
          const normalImpulse = -(1 + restitution) * normalSpeed / 2;
          body.vx = localVx + normalImpulse * nx;
          body.vy = localVy + normalImpulse * ny;
          const tx = -ny;
          const ty = nx;
          const tangentSpeed = relativeVx * tx + relativeVy * ty;
          const rawFrictionImpulse = -tangentSpeed / 2;
          const frictionLimit = normalImpulse * 0.18;
          const frictionImpulse = Math.max(
            -frictionLimit,
            Math.min(frictionLimit, rawFrictionImpulse)
          );
          body.vx += frictionImpulse * tx;
          body.vy += frictionImpulse * ty;
        }

        const obstacleId = obstacle.id || obstacle.petId;
        const contactStarted = !this.activeContacts.has(obstacleId);
        nextContacts.add(obstacleId);
        if ('hit' in obstacle) {
          obstacle.hit = Math.max(obstacle.hit, Math.min(1, impactSpeed / 420 + 0.28));
        }
        if (contactStarted) {
          this.collisionCount += 1;
          if (impactSpeed > 90) this.onImpact(impactSpeed);
        }
        contacts.push({ obstacle, remote: obstacle, nx, ny, impactSpeed, contactStarted });
      }

      this.activeContacts = nextContacts;
      return contacts;
    }

    shouldStopAfterBounce(contacts, body, stopSpeed) {
      const touchedBoundary = contacts.left || contacts.right || contacts.top || contacts.bottom;
      return touchedBoundary && Math.hypot(body.vx, body.vy) <= stopSpeed;
    }
  }

  class PlanckPhysicsEngine {
    constructor({
      planck = planckApi,
      gravity = { x: 0, y: 0 },
      pixelsPerMeter = 50,
      fixedHz = 120,
      maxFrameSeconds = 0.1,
      maxSteps = 12,
      velocityIterations = 8,
      positionIterations = 3,
      subStepping = false,
      allowSleep = true,
      world = null
    } = {}) {
      this.planck = requirePlanck(planck);
      this.scale = Math.max(0.001, finiteNumber(pixelsPerMeter, 50));
      this.clock = new FixedStepClock({ fixedHz, maxFrameSeconds, maxSteps });
      this.velocityIterations = Math.max(1, Math.floor(finiteNumber(velocityIterations, 8)));
      this.positionIterations = Math.max(1, Math.floor(finiteNumber(positionIterations, 3)));
      this.bodies = new Map();
      this.contactEvents = [];
      if (world !== null && (!world || typeof world.step !== 'function')) {
        throw new TypeError('PlanckPhysicsEngine world must be a Planck world');
      }
      this.world = world || new this.planck.World({
        gravity: this.toPlanckVector(gravity)
      });
      if (world) this.setGravity(gravity);
      this.world.setSubStepping?.(Boolean(subStepping));
      this.world.setAllowSleeping?.(Boolean(allowSleep));
      this.bindContactRecorder();
    }

    static available(planck = planckApi) {
      return availablePlanck(planck);
    }

    getPlanck() {
      return this.planck;
    }

    meters(pixels) {
      return finiteNumber(pixels) / this.scale;
    }

    pixels(meters) {
      return finiteNumber(meters) * this.scale;
    }

    toPlanckVector(point) {
      const normalized = normalizePoint(point);
      return this.planck.Vec2(
        this.meters(normalized.x),
        this.meters(normalized.y)
      );
    }

    toCanvasPoint(point) {
      return {
        x: this.pixels(point?.x),
        y: this.pixels(point?.y)
      };
    }

    setGravity(gravity) {
      this.world.setGravity(this.toPlanckVector(gravity));
      return this;
    }

    gravity() {
      return this.toCanvasPoint(this.world.getGravity());
    }

    stepFixed(dt, beforeStep = null, afterStep = null) {
      if (typeof beforeStep === 'function') beforeStep(dt, this);
      this.world.step(
        dt,
        this.velocityIterations,
        this.positionIterations
      );
      if (typeof afterStep === 'function') afterStep(dt, this);
      return this;
    }

    step(frameSeconds, callbacks = {}) {
      const callbackBag = callbacks && typeof callbacks === 'object'
        ? callbacks
        : {};
      const beforeStep = typeof callbacks === 'function'
        ? callbacks
        : callbackBag.beforeStep;
      const afterStep = callbackBag.afterStep;
      return this.clock.advance(frameSeconds, (dt) => {
        this.stepFixed(dt, beforeStep, afterStep);
      });
    }

    advance(frameSeconds, callbacks = {}) {
      return this.step(frameSeconds, callbacks);
    }

    createBody({
      id = null,
      type = 'dynamic',
      x = 0,
      y = 0,
      angle = 0,
      vx = 0,
      vy = 0,
      angularVelocity = 0,
      fixedRotation = false,
      bullet = false,
      linearDamping = 0,
      angularDamping = 0,
      allowSleep = true,
      gravityScale = 1,
      userData = null
    } = {}) {
      const body = this.world.createBody({
        type: normalizePlanckBodyType(type),
        position: this.toPlanckVector({ x, y }),
        angle: finiteNumber(angle),
        fixedRotation: Boolean(fixedRotation),
        bullet: Boolean(bullet),
        linearDamping: Math.max(0, finiteNumber(linearDamping)),
        angularDamping: Math.max(0, finiteNumber(angularDamping)),
        allowSleep: Boolean(allowSleep),
        userData: userData ?? id
      });
      body.setLinearVelocity(this.toPlanckVector({ x: vx, y: vy }));
      body.setAngularVelocity(finiteNumber(angularVelocity));
      body.setGravityScale?.(finiteNumber(gravityScale, 1));
      if (id !== null && id !== undefined) this.bodies.set(String(id), body);
      return body;
    }

    bodyForId(id) {
      return this.bodies.get(String(id)) || null;
    }

    destroyBody(bodyOrId) {
      const body = this.resolveBody(bodyOrId);
      if (!body) return false;
      for (const [id, candidate] of this.bodies) {
        if (candidate === body) this.bodies.delete(id);
      }
      this.world.destroyBody(body);
      return true;
    }

    clear() {
      let body = this.world.getBodyList?.() || null;
      while (body) {
        const next = body.getNext();
        this.world.destroyBody(body);
        body = next;
      }
      this.bodies.clear();
      this.contactEvents = [];
      this.clock.reset();
      return this;
    }

    createBox(bodyOrId, {
      width,
      height,
      x = 0,
      y = 0,
      angle = 0,
      density = 1,
      friction = 0.3,
      restitution = 0,
      isSensor = false,
      userData = null,
      filterCategoryBits,
      filterMaskBits,
      filterGroupIndex
    } = {}) {
      const body = this.requireBody(bodyOrId);
      const center = this.toPlanckVector({ x, y });
      const shape = this.planck.Box(
        Math.max(0.001, this.meters(width) / 2),
        Math.max(0.001, this.meters(height) / 2),
        center,
        finiteNumber(angle)
      );
      return this.createFixture(body, shape, {
        density,
        friction,
        restitution,
        isSensor,
        userData,
        filterCategoryBits,
        filterMaskBits,
        filterGroupIndex
      });
    }

    createCircle(bodyOrId, {
      radius,
      x = 0,
      y = 0,
      density = 1,
      friction = 0.3,
      restitution = 0,
      isSensor = false,
      userData = null,
      filterCategoryBits,
      filterMaskBits,
      filterGroupIndex
    } = {}) {
      const body = this.requireBody(bodyOrId);
      const shape = this.planck.Circle(
        this.toPlanckVector({ x, y }),
        Math.max(0.001, this.meters(radius))
      );
      return this.createFixture(body, shape, {
        density,
        friction,
        restitution,
        isSensor,
        userData,
        filterCategoryBits,
        filterMaskBits,
        filterGroupIndex
      });
    }

    createEdge(bodyOrId, {
      x1,
      y1,
      x2,
      y2,
      friction = 0.3,
      restitution = 0,
      isSensor = false,
      userData = null,
      filterCategoryBits,
      filterMaskBits,
      filterGroupIndex
    } = {}) {
      const body = this.requireBody(bodyOrId);
      const shape = this.planck.Edge(
        this.toPlanckVector({ x: x1, y: y1 }),
        this.toPlanckVector({ x: x2, y: y2 })
      );
      return this.createFixture(body, shape, {
        friction,
        restitution,
        isSensor,
        userData,
        filterCategoryBits,
        filterMaskBits,
        filterGroupIndex
      });
    }

    createChain(bodyOrId, {
      points,
      loop = false,
      friction = 0.3,
      restitution = 0,
      isSensor = false,
      userData = null,
      filterCategoryBits,
      filterMaskBits,
      filterGroupIndex
    } = {}) {
      if (!Array.isArray(points) || points.length < 2) {
        throw new TypeError('Planck chain fixtures require at least two points');
      }
      if (loop && points.length < 3) {
        throw new TypeError('Planck loop chains require at least three points');
      }
      const body = this.requireBody(bodyOrId);
      const vertices = points.map((point) => this.toPlanckVector(point));
      const shape = loop
        ? this.planck.Chain(vertices, true)
        : this.planck.Chain(vertices, false);
      return this.createFixture(body, shape, {
        friction,
        restitution,
        isSensor,
        userData,
        filterCategoryBits,
        filterMaskBits,
        filterGroupIndex
      });
    }

    createPolygon(bodyOrId, {
      points,
      vertices = points,
      density = 1,
      friction = 0.3,
      restitution = 0,
      isSensor = false,
      userData = null,
      filterCategoryBits,
      filterMaskBits,
      filterGroupIndex
    } = {}) {
      if (!Array.isArray(vertices) || vertices.length < 3) {
        throw new TypeError('Planck polygon fixtures require at least three points');
      }
      const body = this.requireBody(bodyOrId);
      const shape = this.planck.Polygon(vertices.map((point) => this.toPlanckVector(point)));
      return this.createFixture(body, shape, {
        density,
        friction,
        restitution,
        isSensor,
        userData,
        filterCategoryBits,
        filterMaskBits,
        filterGroupIndex
      });
    }

    createFixture(bodyOrId, shape, definition = {}) {
      if (!shape || typeof shape.getType !== 'function') {
        throw new TypeError('A valid Planck shape is required');
      }
      return this.requireBody(bodyOrId).createFixture(shape, this.fixtureDef(definition));
    }

    fixtureDef(definition = {}) {
      const fixture = {
        density: Math.max(0, finiteNumber(definition.density, 0)),
        friction: Math.max(0, finiteNumber(definition.friction, 0.3)),
        restitution: Math.max(0, finiteNumber(definition.restitution, 0)),
        isSensor: Boolean(definition.isSensor)
      };
      if (definition.userData !== null && definition.userData !== undefined) {
        fixture.userData = definition.userData;
      }
      for (const key of ['filterCategoryBits', 'filterMaskBits', 'filterGroupIndex']) {
        if (definition[key] !== undefined) fixture[key] = Number(definition[key]);
      }
      return fixture;
    }

    setBodyTransform(bodyOrId, transform = {}) {
      const body = this.requireBody(bodyOrId);
      const position = body.getPosition();
      body.setTransform(
        this.toPlanckVector({
          x: Number.isFinite(Number(transform.x)) ? Number(transform.x) : this.pixels(position.x),
          y: Number.isFinite(Number(transform.y)) ? Number(transform.y) : this.pixels(position.y)
        }),
        finiteNumber(transform.angle, body.getAngle())
      );
      return body;
    }

    setBodyVelocity(bodyOrId, { vx, vy, angularVelocity } = {}) {
      const body = this.requireBody(bodyOrId);
      const current = body.getLinearVelocity();
      body.setLinearVelocity(this.toPlanckVector({
        x: Number.isFinite(Number(vx)) ? Number(vx) : this.pixels(current.x),
        y: Number.isFinite(Number(vy)) ? Number(vy) : this.pixels(current.y)
      }));
      if (angularVelocity !== undefined) body.setAngularVelocity(finiteNumber(angularVelocity));
      return body;
    }

    applyLinearImpulse(bodyOrId, impulse, point = null) {
      const body = this.requireBody(bodyOrId);
      const worldPoint = point
        ? this.toPlanckVector(point)
        : body.getWorldCenter();
      body.applyLinearImpulse(this.toPlanckVector(impulse), worldPoint, true);
      return body;
    }

    applySnapshot(bodyOrId, snapshot = {}) {
      const body = this.setBodyTransform(bodyOrId, {
        x: snapshot.x,
        y: snapshot.y,
        angle: snapshot.angle
      });
      this.setBodyVelocity(body, {
        vx: snapshot.vx,
        vy: snapshot.vy,
        angularVelocity: snapshot.angularVelocity
      });
      if (snapshot.awake !== undefined) body.setAwake?.(Boolean(snapshot.awake));
      return body;
    }

    snapshot(bodyOrId) {
      const body = this.requireBody(bodyOrId);
      const position = body.getPosition();
      const velocity = body.getLinearVelocity();
      return {
        id: this.bodyIdFor(body),
        x: this.pixels(position.x),
        y: this.pixels(position.y),
        vx: this.pixels(velocity.x),
        vy: this.pixels(velocity.y),
        angle: body.getAngle(),
        angularVelocity: body.getAngularVelocity(),
        awake: body.isAwake(),
        type: body.getType()
      };
    }

    syncBodyToObject(bodyOrId, target, { angleKey = 'rotation' } = {}) {
      if (!target || typeof target !== 'object') {
        throw new TypeError('syncBodyToObject requires a target object');
      }
      const snapshot = this.snapshot(bodyOrId);
      target.x = snapshot.x;
      target.y = snapshot.y;
      target.vx = snapshot.vx;
      target.vy = snapshot.vy;
      target[angleKey] = snapshot.angle;
      target.angularVelocity = snapshot.angularVelocity;
      return target;
    }

    syncObjectToBody(source, bodyOrId, { angleKey = 'rotation' } = {}) {
      if (!source || typeof source !== 'object') {
        throw new TypeError('syncObjectToBody requires a source object');
      }
      this.setBodyTransform(bodyOrId, {
        x: source.x,
        y: source.y,
        angle: source[angleKey]
      });
      this.setBodyVelocity(bodyOrId, {
        vx: source.vx,
        vy: source.vy,
        angularVelocity: source.angularVelocity
      });
      return this.requireBody(bodyOrId);
    }

    queryAABB(bounds, callback = null) {
      const rect = normalizeBounds(bounds);
      const aabb = new this.planck.AABB(
        this.toPlanckVector({ x: rect.x, y: rect.y }),
        this.toPlanckVector({ x: rect.x + rect.width, y: rect.y + rect.height })
      );
      const fixtures = [];
      this.world.queryAABB(aabb, (fixture) => {
        fixtures.push(fixture);
        return typeof callback === 'function' ? callback(fixture) !== false : true;
      });
      return fixtures;
    }

    rayCast(from, to, callback = null) {
      const hits = [];
      this.world.rayCast(
        this.toPlanckVector(from),
        this.toPlanckVector(to),
        (fixture, point, normal, fraction) => {
          const hit = {
            fixture,
            body: fixture.getBody(),
            point: this.toCanvasPoint(point),
            normal: { x: normal.x, y: normal.y },
            fraction
          };
          hits.push(hit);
          return typeof callback === 'function' ? callback(hit) : 1;
        }
      );
      return hits;
    }

    bindContactRecorder() {
      if (typeof this.world.on !== 'function') return;
      this.world.on('begin-contact', (contact) => {
        this.recordContactEvent(this.contactEvent('begin-contact', contact));
      });
      this.world.on('end-contact', (contact) => {
        this.recordContactEvent(this.contactEvent('end-contact', contact));
      });
    }

    recordContactEvent(event) {
      this.contactEvents.push(event);
      if (this.contactEvents.length > 256) {
        this.contactEvents.splice(0, this.contactEvents.length - 256);
      }
    }

    contactEvent(type, contact) {
      const fixtureA = contact.getFixtureA();
      const fixtureB = contact.getFixtureB();
      const manifold = contact.getWorldManifold?.();
      return {
        type,
        contact,
        fixtureA,
        fixtureB,
        bodyA: fixtureA.getBody(),
        bodyB: fixtureB.getBody(),
        bodyIdA: this.bodyIdFor(fixtureA.getBody()),
        bodyIdB: this.bodyIdFor(fixtureB.getBody()),
        fixtureIdA: this.fixtureIdFor(fixtureA),
        fixtureIdB: this.fixtureIdFor(fixtureB),
        touching: contact.isTouching?.() ?? false,
        normal: manifold?.normal ? { x: manifold.normal.x, y: manifold.normal.y } : null,
        points: Array.isArray(manifold?.points)
          ? manifold.points
            .slice(0, manifold.pointCount || manifold.points.length)
            .map((point) => this.toCanvasPoint(point))
          : []
      };
    }

    drainContactEvents(type = null) {
      if (type === null || type === undefined) {
        const events = this.contactEvents;
        this.contactEvents = [];
        return events;
      }
      const matching = [];
      const remaining = [];
      for (const event of this.contactEvents) {
        if (event.type === type) matching.push(event);
        else remaining.push(event);
      }
      this.contactEvents = remaining;
      return matching;
    }

    on(eventName, callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('Planck event callback must be a function');
      }
      this.world.on(eventName, callback);
      return this;
    }

    resolveBody(bodyOrId) {
      if (typeof bodyOrId === 'string' || typeof bodyOrId === 'number') {
        return this.bodyForId(bodyOrId);
      }
      return bodyOrId || null;
    }

    bodyIdFor(body) {
      if (!body || typeof body.getUserData !== 'function') return null;
      const userData = body.getUserData();
      if (userData && typeof userData === 'object') {
        for (const key of ['id', 'bodyId', 'petId']) {
          if (userData[key] !== null && userData[key] !== undefined) {
            return String(userData[key]);
          }
        }
      } else if (userData !== null && userData !== undefined) {
        return String(userData);
      }
      for (const [id, candidate] of this.bodies) {
        if (candidate === body) return id;
      }
      return null;
    }

    fixtureIdFor(fixture) {
      if (!fixture || typeof fixture.getUserData !== 'function') return null;
      const userData = fixture.getUserData();
      if (userData && typeof userData === 'object') {
        for (const key of ['id', 'fixtureId', 'colliderId']) {
          if (userData[key] !== null && userData[key] !== undefined) {
            return String(userData[key]);
          }
        }
      }
      return userData !== null && userData !== undefined ? String(userData) : null;
    }

    fixtureInfo(fixture) {
      if (!fixture || typeof fixture.getBody !== 'function') {
        throw new TypeError('A valid Planck fixture is required');
      }
      return {
        fixture,
        body: fixture.getBody(),
        bodyId: this.bodyIdFor(fixture.getBody()),
        fixtureId: this.fixtureIdFor(fixture),
        userData: fixture.getUserData?.() ?? null,
        sensor: fixture.isSensor?.() ?? false
      };
    }

    requireBody(bodyOrId) {
      const body = this.resolveBody(bodyOrId);
      if (!body || typeof body.createFixture !== 'function') {
        throw new TypeError('A valid Planck body is required');
      }
      return body;
    }
  }

  return {
    CanvasPhysicsEngine,
    FixedStepClock,
    collisionBetweenShapes,
    PlanckPhysicsEngine,
    getPlanck: () => requirePlanck(),
    hasPlanck: () => availablePlanck(),
    normalizeBounds,
    normalizeCollider,
    transformCollider,
    transformEllipse,
    transformPolygon
  };
});
