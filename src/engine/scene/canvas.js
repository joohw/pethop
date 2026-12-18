(function universalCanvasEngine(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function createCanvasEngineApi() {
  'use strict';

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function normalizeRect(rect) {
    return {
      x: finiteNumber(rect?.x),
      y: finiteNumber(rect?.y),
      width: Math.max(0, finiteNumber(rect?.width)),
      height: Math.max(0, finiteNumber(rect?.height))
    };
  }

  class CanvasCamera {
    constructor({ x = 0, y = 0 } = {}) {
      this.x = finiteNumber(x);
      this.y = finiteNumber(y);
    }

    setOrigin(x, y) {
      this.x = finiteNumber(x);
      this.y = finiteNumber(y);
      return this;
    }

    lookAt(point, viewport, anchor = { x: 0.5, y: 0.5 }) {
      const view = normalizeRect(viewport);
      this.x = finiteNumber(point?.x) - view.width * finiteNumber(anchor?.x, 0.5);
      this.y = finiteNumber(point?.y) - view.height * finiteNumber(anchor?.y, 0.5);
      return this;
    }
  }

  class CanvasViewport {
    constructor({ camera = new CanvasCamera(), getViewport } = {}) {
      if (!(camera instanceof CanvasCamera)) {
        throw new TypeError('CanvasViewport requires a CanvasCamera');
      }
      if (typeof getViewport !== 'function') {
        throw new TypeError('CanvasViewport requires a viewport provider');
      }
      this.camera = camera;
      this.getViewport = getViewport;
    }

    viewport() {
      return normalizeRect(this.getViewport());
    }

    worldBounds() {
      const viewport = this.viewport();
      return {
        x: this.camera.x,
        y: this.camera.y,
        width: viewport.width,
        height: viewport.height
      };
    }

    worldToCanvas(point) {
      const viewport = this.viewport();
      return {
        x: viewport.x + finiteNumber(point?.x) - this.camera.x,
        y: viewport.y + finiteNumber(point?.y) - this.camera.y
      };
    }

    canvasToWorld(point) {
      const viewport = this.viewport();
      return {
        x: this.camera.x + finiteNumber(point?.x) - viewport.x,
        y: this.camera.y + finiteNumber(point?.y) - viewport.y
      };
    }

    localToWorld(point, transform = {}) {
      const scaleX = finiteNumber(transform.scaleX, 1);
      const scaleY = finiteNumber(transform.scaleY, 1);
      const rotation = finiteNumber(transform.rotation);
      const localX = finiteNumber(point?.x) * scaleX;
      const localY = finiteNumber(point?.y) * scaleY;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      return {
        x: finiteNumber(transform.x) + localX * cos - localY * sin,
        y: finiteNumber(transform.y) + localX * sin + localY * cos
      };
    }

    localToCanvas(point, transform = {}) {
      return this.worldToCanvas(this.localToWorld(point, transform));
    }

    draw(context, drawWorld) {
      if (!context || typeof drawWorld !== 'function') {
        throw new TypeError('CanvasViewport.draw requires a context and callback');
      }
      const viewport = this.viewport();
      context.save();
      try {
        context.beginPath();
        context.rect(viewport.x, viewport.y, viewport.width, viewport.height);
        context.clip();
        context.translate(viewport.x - this.camera.x, viewport.y - this.camera.y);
        return drawWorld(context);
      } finally {
        context.restore();
      }
    }
  }

  return { CanvasCamera, CanvasViewport, normalizeRect };
});
