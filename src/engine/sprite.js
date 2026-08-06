// @ts-nocheck -- shared CommonJS/browser UMD runtime; consumers provide boundary types.
(function universalPetAnimation(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetAnimation = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetAnimationApi() {
  'use strict';

  function animationCell(image, spriteProfile, row, column, flipX = false, createCanvas) {
    const width = Number(spriteProfile?.cellWidth) || 192;
    const height = Number(spriteProfile?.cellHeight) || 208;
    const makeCanvas = createCanvas || (() => document.createElement('canvas'));
    const cell = makeCanvas();
    cell.width = width;
    cell.height = height;
    const context = cell.getContext('2d', { alpha: true });
    context.imageSmoothingEnabled = false;
    if (flipX) {
      context.translate(width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(
      image,
      column * width,
      row * height,
      width,
      height,
      0,
      0,
      width,
      height
    );
    return cell;
  }

  function buildAnimationSet(image, profile, createCanvas) {
    const definitions = profile?.animations || {};
    const animations = new Map();
    for (const [name, definition] of Object.entries(definitions)) {
      if (definition.source) continue;
      animations.set(name, {
        fps: Number(definition.fps) || 1,
        playback: definition.playback || 'loop',
        colliders: Array.isArray(definition.frameColliders)
          ? definition.frameColliders.slice()
          : [],
        frames: definition.frames.map((column) =>
          animationCell(image, profile.sprite, definition.row, column, false, createCanvas)
        )
      });
    }
    for (const [name, definition] of Object.entries(definitions)) {
      if (!definition.source) continue;
      const source = animations.get(definition.source);
      if (!source) continue;
      animations.set(name, {
        fps: source.fps,
        playback: source.playback,
        colliders: source.colliders.slice(),
        frames: source.frames.map((frame) =>
          animationCell(frame, {
            cellWidth: frame.width,
            cellHeight: frame.height
          }, 0, 0, Boolean(definition.flipX), createCanvas)
        )
      });
    }
    if (!animations.has('move-left') && animations.has('move-right')) {
      const source = animations.get('move-right');
      animations.set('move-left', {
        fps: source.fps,
        playback: source.playback,
        colliders: source.colliders.slice(),
        frames: source.frames.map((frame) =>
          animationCell(frame, {
            cellWidth: frame.width,
            cellHeight: frame.height
          }, 0, 0, true, createCanvas)
        )
      });
    }
    return animations;
  }

  async function loadAnimationSet(profile, loadImage) {
    if (typeof loadImage !== 'function') throw new TypeError('loadImage must be a function');
    const animations = new Map();
    for (const [name, definition] of Object.entries(profile?.animations || {})) {
      if (!Array.isArray(definition.frameDataUrls)) continue;
      const frames = await Promise.all(definition.frameDataUrls.map((source) => loadImage(source)));
      animations.set(name, {
        fps: Number(definition.fps) || 1,
        playback: definition.playback || 'loop',
        colliders: Array.isArray(definition.frameColliders)
          ? definition.frameColliders.slice()
          : [],
        frames
      });
    }
    return animations;
  }

  function fallbackAnimationName(name, animations, direction = 1) {
    if (animations.has(name)) return name;
    if (name === 'move-left' && animations.has('move-right')) return 'move-right';
    if ((name === 'move-up' || name === 'move-down') && animations.has('move-right')) {
      return 'move-right';
    }
    if (name === 'dizzy' && animations.has('hit')) return 'hit';
    if (name === 'hit') {
      const movement = direction < 0 ? 'move-left' : 'move-right';
      if (animations.has(movement)) return movement;
    }
    return animations.has('idle') ? 'idle' : null;
  }

  function animationFrameIndex(animation, elapsed = 0) {
    const frameCount = Array.isArray(animation?.frameDataUrls) && animation.frameDataUrls.length > 0
      ? animation.frameDataUrls.length
      : Array.isArray(animation?.frames) ? animation.frames.length : 0;
    if (frameCount < 1) return 0;
    const fps = Math.max(0, Number(animation?.fps) || 0);
    const rawIndex = Math.floor(Math.max(0, Number(elapsed) || 0) * fps);
    return animation?.playback === 'loop'
      ? rawIndex % frameCount
      : Math.min(frameCount - 1, rawIndex);
  }

  function previewFrameFromAnimation(
    animation,
    spriteProfile,
    elapsed = 0,
    { fallbackDataUrl = '', showCollider = false } = {}
  ) {
    const frameDataUrls = Array.isArray(animation?.frameDataUrls)
      ? animation.frameDataUrls
      : [];
    const frames = Array.isArray(animation?.frames) ? animation.frames : [];
    const frameIndex = animationFrameIndex(animation, elapsed);
    const independentFrames = frameDataUrls.length > 0;
    const columns = independentFrames ? 1 : Math.max(1, Number(spriteProfile?.columns) || 1);
    const rows = independentFrames ? 1 : Math.max(1, Number(spriteProfile?.rows) || 1);
    const flipX = Boolean(animation?.flipX);
    let collider = null;
    const definition = animation?.frameColliders?.[frameIndex];
    if (showCollider && definition?.type === 'ellipse') {
      const offsetX = Number(definition.offsetX) || 0;
      collider = {
        type: 'ellipse',
        centerX: 0.5 + (flipX ? -offsetX : offsetX),
        centerY: 0.5 + (Number(definition.offsetY) || 0),
        radiusX: Math.max(0, Number(definition.radiusX) || 0),
        radiusY: Math.max(0, Number(definition.radiusY) || 0)
      };
    } else if (showCollider && definition?.type === 'polygon') {
      collider = {
        type: 'polygon',
        points: definition.points.map((point) => ({
          x: 0.5 + (flipX ? -point.x : point.x),
          y: 0.5 + point.y
        }))
      };
    }
    return {
      dataUrl: independentFrames
        ? String(frameDataUrls[frameIndex] || frameDataUrls[0] || fallbackDataUrl)
        : String(animation?.dataUrl || fallbackDataUrl),
      frameIndex,
      column: independentFrames ? 0 : Number(frames[frameIndex]) || 0,
      row: independentFrames ? 0 : Number(animation?.row) || 0,
      columns,
      rows,
      flipX,
      collider
    };
  }

  function frameFromAnimation(
    animations,
    name,
    elapsed = 0,
    direction = 1,
    fallbackImage = null
  ) {
    const resolved = fallbackAnimationName(name, animations, direction);
    const animation = resolved ? animations.get(resolved) : null;
    if (!animation?.frames.length) return fallbackImage;
    const index = animationFrameIndex(animation, elapsed);
    return animation.frames[index];
  }

  function colliderFromAnimation(
    animations,
    name,
    elapsed = 0,
    direction = 1,
    fallbackCollider = null
  ) {
    const resolved = fallbackAnimationName(name, animations, direction);
    const animation = resolved ? animations.get(resolved) : null;
    if (!animation) return fallbackCollider;
    const index = animationFrameIndex(animation, elapsed);
    return animation.colliders?.[index] || animation.frameColliders?.[index] || fallbackCollider;
  }

  function colliderFromSprite(sprite) {
    if (sprite?.shape) return { ...sprite.shape };
    const transform = sprite?.transform || {};
    const collider = sprite?.collider || {};
    const width = Math.max(0, Number(transform.width) || 0);
    const height = Math.max(0, Number(transform.height) || 0);
    const scaleX = Math.abs(Number(transform.scaleX) || 1);
    const scaleY = Math.abs(Number(transform.scaleY) || 1);
    const rotation = Number(transform.rotation) || 0;
    const offsetX = (Number(collider.offsetX) || 0) * scaleX;
    const offsetY = (Number(collider.offsetY) || 0) * scaleY;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    if (collider.type === 'polygon' && Array.isArray(collider.points)) {
      const points = collider.points.map((point) => {
        const localX = (Number(point.x) || 0) * scaleX;
        const localY = (Number(point.y) || 0) * scaleY;
        return {
          x: (Number(transform.x) || 0) + localX * cos - localY * sin,
          y: (Number(transform.y) || 0) + localX * sin + localY * cos
        };
      });
      return { type: 'polygon', points, rotation };
    }
    return {
      type: 'ellipse',
      x: (Number(transform.x) || 0) + offsetX * cos - offsetY * sin,
      y: (Number(transform.y) || 0) + offsetX * sin + offsetY * cos,
      radiusX: Math.max(0, Number(collider.radiusX) || width / 2) * scaleX,
      radiusY: Math.max(0, Number(collider.radiusY) || height / 2) * scaleY,
      rotation
    };
  }

  class SpriteEngine {
    constructor({
      getSprites = () => [],
      drawCollisionEllipse = () => false,
      drawCollisionShape = drawCollisionEllipse,
      isDebugEnabled = () => false
    } = {}) {
      this.getSprites = getSprites;
      this.drawCollisionShape = drawCollisionShape;
      this.isDebugEnabled = isDebugEnabled;
    }

    drawDebug(frame) {
      if (!this.isDebugEnabled(frame)) return 0;
      let count = 0;
      for (const sprite of this.getSprites(frame) || []) {
        if (this.drawCollisionShape(colliderFromSprite(sprite), true)) count += 1;
      }
      return count;
    }
  }

  return {
    SpriteEngine,
    animationCell,
    buildAnimationSet,
    loadAnimationSet,
    colliderFromSprite,
    colliderFromAnimation,
    animationFrameIndex,
    fallbackAnimationName,
    frameFromAnimation,
    previewFrameFromAnimation
  };
});
