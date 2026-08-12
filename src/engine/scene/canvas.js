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

  function normalizedZoom(value) {
    const zoom = finiteNumber(value, 1);
    return zoom > 0 ? zoom : 1;
  }

  class CanvasCamera {
    constructor({ x = 0, y = 0, zoom = 1 } = {}) {
      this.x = finiteNumber(x);
      this.y = finiteNumber(y);
      this.zoom = normalizedZoom(zoom);
    }

    setOrigin(x, y, zoom = this.zoom) {
      this.x = finiteNumber(x);
      this.y = finiteNumber(y);
      this.zoom = normalizedZoom(zoom);
      return this;
    }

    setZoom(zoom) {
      this.zoom = normalizedZoom(zoom);
      return this;
    }

    lookAt(point, viewport, anchor = { x: 0.5, y: 0.5 }) {
      const view = normalizeRect(viewport);
      this.x = finiteNumber(point?.x) -
        view.width * finiteNumber(anchor?.x, 0.5) / this.zoom;
      this.y = finiteNumber(point?.y) -
        view.height * finiteNumber(anchor?.y, 0.5) / this.zoom;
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
        width: viewport.width / this.camera.zoom,
        height: viewport.height / this.camera.zoom
      };
    }

    worldToCanvas(point) {
      const viewport = this.viewport();
      return {
        x: viewport.x + (finiteNumber(point?.x) - this.camera.x) * this.camera.zoom,
        y: viewport.y + (finiteNumber(point?.y) - this.camera.y) * this.camera.zoom
      };
    }

    canvasToWorld(point) {
      const viewport = this.viewport();
      return {
        x: this.camera.x + (finiteNumber(point?.x) - viewport.x) / this.camera.zoom,
        y: this.camera.y + (finiteNumber(point?.y) - viewport.y) / this.camera.zoom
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
        context.translate(viewport.x, viewport.y);
        context.scale(this.camera.zoom, this.camera.zoom);
        context.translate(-this.camera.x, -this.camera.y);
        return drawWorld(context);
      } finally {
        context.restore();
      }
    }
  }

  return { CanvasCamera, CanvasViewport, normalizeRect };
});
