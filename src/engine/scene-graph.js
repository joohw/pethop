(function universalSceneGraph(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSceneGraph = api;
})(typeof window !== 'undefined' ? window : globalThis, function createSceneGraphApi() {
  'use strict';

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function normalizeAnchor(anchor) {
    return {
      x: Math.max(0, Math.min(1, finiteNumber(anchor?.x, 0.5))),
      y: Math.max(0, Math.min(1, finiteNumber(anchor?.y, 0.5)))
    };
  }

  function multiplyMatrix(parent, local) {
    return {
      a: parent.a * local.a + parent.c * local.b,
      b: parent.b * local.a + parent.d * local.b,
      c: parent.a * local.c + parent.c * local.d,
      d: parent.b * local.c + parent.d * local.d,
      e: parent.a * local.e + parent.c * local.f + parent.e,
      f: parent.b * local.e + parent.d * local.f + parent.f
    };
  }

  function transformPoint(matrix, point) {
    const x = finiteNumber(point?.x);
    const y = finiteNumber(point?.y);
    return {
      x: matrix.a * x + matrix.c * y + matrix.e,
      y: matrix.b * x + matrix.d * y + matrix.f
    };
  }

  const IDENTITY_MATRIX = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

  class CanvasNode {
    constructor({
      name = '',
      x = 0,
      y = 0,
      rotation = 0,
      scaleX = 1,
      scaleY = 1,
      opacity = 1,
      visible = true,
      zIndex = 0
    } = {}) {
      this.name = String(name || '');
      this.x = finiteNumber(x);
      this.y = finiteNumber(y);
      this.rotation = finiteNumber(rotation);
      this.scaleX = finiteNumber(scaleX, 1);
      this.scaleY = finiteNumber(scaleY, 1);
      this.opacity = Math.max(0, Math.min(1, finiteNumber(opacity, 1)));
      this.visible = visible !== false;
      this.zIndex = finiteNumber(zIndex);
      this.parent = null;
      this.children = [];
      this._childSequence = 0;
      this._sequence = 0;
    }

    add(child) {
      if (!(child instanceof CanvasNode)) {
        throw new TypeError('Canvas scene children must be CanvasNode instances');
      }
      if (child === this || child.contains(this)) {
        throw new Error('Canvas scene graph cannot contain cycles');
      }
      child.parent?.remove(child);
      child.parent = this;
      child._sequence = this._childSequence++;
      this.children.push(child);
      return child;
    }

    remove(child) {
      const index = this.children.indexOf(child);
      if (index < 0) return false;
      this.children.splice(index, 1);
      child.parent = null;
      return true;
    }

    clear() {
      for (const child of this.children) child.parent = null;
      this.children.length = 0;
    }

    contains(node) {
      if (node === this) return true;
      return this.children.some((child) => child.contains(node));
    }

    localMatrix() {
      const cos = Math.cos(this.rotation);
      const sin = Math.sin(this.rotation);
      return {
        a: cos * this.scaleX,
        b: sin * this.scaleX,
        c: -sin * this.scaleY,
        d: cos * this.scaleY,
        e: this.x,
        f: this.y
      };
    }

    worldMatrix() {
      const local = this.localMatrix();
      return this.parent
        ? multiplyMatrix(this.parent.worldMatrix(), local)
        : local;
    }

    localToWorld(point) {
      return transformPoint(this.worldMatrix(), point);
    }

    draw() {}

    render(context) {
      if (!this.visible || this.opacity <= 0) return false;
      context.save();
      context.translate(this.x, this.y);
      if (this.rotation !== 0) context.rotate(this.rotation);
      if (this.scaleX !== 1 || this.scaleY !== 1) context.scale(this.scaleX, this.scaleY);
      if (typeof context.globalAlpha === 'number') context.globalAlpha *= this.opacity;
      this.draw(context);
      const children = this.children.slice().sort((left, right) =>
        left.zIndex - right.zIndex || left._sequence - right._sequence
      );
      for (const child of children) child.render(context);
      context.restore();
      return true;
    }
  }

  class CallbackNode extends CanvasNode {
    constructor({ draw, ...options } = {}) {
      super(options);
      if (typeof draw !== 'function') throw new TypeError('CallbackNode requires draw');
      this.drawCallback = draw;
    }

    draw(context) {
      this.drawCallback(context, this);
    }
  }

  class SpriteNode extends CanvasNode {
    constructor({
      image = null,
      width = 0,
      height = 0,
      anchor = null,
      imageSmoothingEnabled = false,
      shadow = null,
      ...options
    } = {}) {
      super(options);
      this.image = image;
      this.width = Math.max(0, finiteNumber(width));
      this.height = Math.max(0, finiteNumber(height));
      this.anchor = normalizeAnchor(anchor);
      this.imageSmoothingEnabled = Boolean(imageSmoothingEnabled);
      this.shadow = shadow;
    }

    localBounds() {
      return {
        x: -this.anchor.x * this.width,
        y: -this.anchor.y * this.height,
        width: this.width,
        height: this.height
      };
    }

    worldBounds() {
      const bounds = this.localBounds();
      const points = [
        this.localToWorld({ x: bounds.x, y: bounds.y }),
        this.localToWorld({ x: bounds.x + bounds.width, y: bounds.y }),
        this.localToWorld({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }),
        this.localToWorld({ x: bounds.x, y: bounds.y + bounds.height })
      ];
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      return {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
        points
      };
    }

    draw(context) {
      if (!(this.image?.naturalWidth || this.image?.width) ||
          this.width <= 0 || this.height <= 0) return;
      context.imageSmoothingEnabled = this.imageSmoothingEnabled;
      if (this.shadow) {
        context.shadowColor = this.shadow.color || 'rgba(0, 0, 0, 0)';
        context.shadowBlur = Math.max(0, finiteNumber(this.shadow.blur));
        context.shadowOffsetX = finiteNumber(this.shadow.offsetX);
        context.shadowOffsetY = finiteNumber(this.shadow.offsetY);
      }
      const bounds = this.localBounds();
      context.drawImage(this.image, bounds.x, bounds.y, bounds.width, bounds.height);
    }
  }

  function anchorPositionForCenteredFrame(center, width, height, anchor) {
    const normalized = normalizeAnchor(anchor);
    return {
      x: finiteNumber(center?.x) + (normalized.x - 0.5) * Math.max(0, finiteNumber(width)),
      y: finiteNumber(center?.y) + (normalized.y - 0.5) * Math.max(0, finiteNumber(height))
    };
  }

  function centerOffsetFromAnchor(width, height, anchor) {
    const normalized = normalizeAnchor(anchor);
    return {
      x: (0.5 - normalized.x) * Math.max(0, finiteNumber(width)),
      y: (0.5 - normalized.y) * Math.max(0, finiteNumber(height))
    };
  }

  return {
    IDENTITY_MATRIX,
    CallbackNode,
    CanvasNode,
    SpriteNode,
    anchorPositionForCenteredFrame,
    centerOffsetFromAnchor,
    multiplyMatrix,
    normalizeAnchor,
    transformPoint
  };
});
