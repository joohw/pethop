(function universalCanvasPhysics(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasPhysics = api;
})(typeof window !== 'undefined' ? window : globalThis, function createCanvasPhysicsApi() {
  'use strict';

  const EMPTY_CONTACTS = Object.freeze({
    left: false,
    right: false,
    top: false,
    bottom: false
  });
  const SLINGSHOT_CONFIG = Object.freeze({
    maxPull: 150,
    minimumPull: 12,
    launchMultiplier: 20,
    gravity: 0,
    dampingAt60Hz: 0.99,
    restitution: 0.68,
    stopSpeed: 55,
    returnSpeed: 200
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

  function slingshotLaunchVelocity(anchor, pulledPoint, config = SLINGSHOT_CONFIG) {
    const dx = finiteNumber(anchor?.x) - finiteNumber(pulledPoint?.x);
    const dy = finiteNumber(anchor?.y) - finiteNumber(pulledPoint?.y);
    const multiplier = Math.max(0, finiteNumber(
      config?.launchMultiplier,
      SLINGSHOT_CONFIG.launchMultiplier
    ));
    return {
      vx: dx * multiplier,
      vy: dy * multiplier,
      distance: Math.hypot(dx, dy)
    };
  }

  function advanceSlingshotFlight(
    engine,
    body,
    dt,
    config = SLINGSHOT_CONFIG
  ) {
    if (!engine || typeof engine.integrate !== 'function' ||
        typeof engine.resolveBounds !== 'function' ||
        typeof engine.shouldStopAfterBounce !== 'function') {
      throw new TypeError('Slingshot flight requires a canvas physics engine');
    }
    const stopSpeed = Math.max(0, finiteNumber(
      config?.stopSpeed,
      SLINGSHOT_CONFIG.stopSpeed
    ));
    engine.integrate(body, dt, {
      gravity: finiteNumber(config?.gravity, SLINGSHOT_CONFIG.gravity),
      velocityDampingAt60Hz: Math.max(0, finiteNumber(
        config?.dampingAt60Hz,
        SLINGSHOT_CONFIG.dampingAt60Hz
      )),
      horizontalDampingAt60Hz: 1
    });
    const contacts = engine.resolveBounds(body);
    const speed = Math.hypot(body.vx, body.vy);
    const stopped = speed <= stopSpeed ||
      engine.shouldStopAfterBounce(contacts, body, stopSpeed);
    if (stopped) {
      body.vx = 0;
      body.vy = 0;
    }
    return { contacts, speed, stopped };
  }

  function advanceSlingshotReturn(
    body,
    anchor,
    dt,
    config = SLINGSHOT_CONFIG
  ) {
    const dx = finiteNumber(anchor?.x) - finiteNumber(body?.x);
    const dy = finiteNumber(anchor?.y) - finiteNumber(body?.y);
    const distance = Math.hypot(dx, dy);
    const returnSpeed = Math.max(0, finiteNumber(
      config?.returnSpeed,
      SLINGSHOT_CONFIG.returnSpeed
    ));
    const step = returnSpeed * Math.max(0, finiteNumber(dt));
    if (distance <= step || distance < 0.5) {
      body.x = finiteNumber(anchor?.x);
      body.y = finiteNumber(anchor?.y);
      body.vx = 0;
      body.vy = 0;
      return { complete: true, distance: 0 };
    }
    const scale = returnSpeed / distance;
    body.vx = dx * scale;
    body.vy = dy * scale;
    body.x += body.vx * dt;
    body.y += body.vy * dt;
    return { complete: false, distance };
  }

  return {
    SLINGSHOT_CONFIG,
    CanvasPhysicsEngine,
    FixedStepClock,
    advanceSlingshotFlight,
    advanceSlingshotReturn,
    collisionBetweenShapes,
    normalizeBounds,
    normalizeCollider,
    transformCollider,
    transformEllipse,
    transformPolygon,
    slingshotLaunchVelocity
  };
});
