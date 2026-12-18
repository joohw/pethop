(function exposeGamePhysics(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetGamePhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, (root) => {
  'use strict';

  function loadPlanck() {
    if (root?.planck) return root.planck;
    if (typeof require === 'function') return require('planck');
    throw new Error('Planck physics runtime is unavailable');
  }

  const planck = loadPlanck();

  class ArcadeBody {
    constructor({
      gravity = 0,
      scale = 100,
      x = 0,
      y = 0,
      width = 1,
      height = 1,
      fixedRotation = true
    } = {}) {
      this.planck = planck;
      this.scale = scale;
      this.world = new planck.World({
        gravity: planck.Vec2(0, gravity / scale)
      });
      this.body = this.world.createBody({
        type: 'dynamic',
        fixedRotation,
        bullet: true,
        position: planck.Vec2(0, 0)
      });
      this.width = width;
      this.height = height;
      this.fixture = null;
      this.setSize(width, height);
      this.setTopLeft(x, y);
    }

    setGravity(gravity) {
      this.world.setGravity(planck.Vec2(0, gravity / this.scale));
    }

    setSize(width, height) {
      this.width = width;
      this.height = height;
      if (this.fixture) this.body.destroyFixture(this.fixture);
      this.fixture = this.body.createFixture({
        shape: planck.Box(
          Math.max(1, width) / this.scale / 2,
          Math.max(1, height) / this.scale / 2
        ),
        density: 1,
        friction: 0,
        restitution: 0
      });
    }

    setTopLeft(x, y) {
      this.body.setPosition(planck.Vec2(
        (x + this.width / 2) / this.scale,
        (y + this.height / 2) / this.scale
      ));
    }

    topLeft() {
      const position = this.body.getPosition();
      return {
        x: position.x * this.scale - this.width / 2,
        y: position.y * this.scale - this.height / 2
      };
    }

    setVelocity(vx, vy) {
      this.body.setLinearVelocity(planck.Vec2(vx / this.scale, vy / this.scale));
    }

    velocity() {
      const velocity = this.body.getLinearVelocity();
      return {
        vx: velocity.x * this.scale,
        vy: velocity.y * this.scale
      };
    }

    step(dt) {
      this.world.step(dt, 8, 3);
    }
  }

  function boxTransform(rect, inset = 0, rotation = 0) {
    const width = Math.max(1, rect.width - inset * 2);
    const height = Math.max(1, rect.height - inset * 2);
    return {
      shape: planck.Box(width / 2, height / 2),
      transform: planck.Transform(
        planck.Vec2(rect.x + rect.width / 2, rect.y + rect.height / 2),
        rotation
      )
    };
  }

  function rectanglesOverlap(a, b, { inset = 0, rotationA = 0, rotationB = 0 } = {}) {
    const shapeA = boxTransform(a, inset, rotationA);
    const shapeB = boxTransform(b, inset, rotationB);
    return planck.testOverlap(
      shapeA.shape,
      0,
      shapeB.shape,
      0,
      shapeA.transform,
      shapeB.transform
    );
  }

  return {
    ArcadeBody,
    rectanglesOverlap,
    planck
  };
});
