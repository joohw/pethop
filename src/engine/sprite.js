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
    const rawIndex = Math.floor(Math.max(0, elapsed) * animation.fps);
    const index = animation.playback === 'loop'
      ? rawIndex % animation.frames.length
      : Math.min(animation.frames.length - 1, rawIndex);
    return animation.frames[index];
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
    return {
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
      isDebugEnabled = () => false
    } = {}) {
      this.getSprites = getSprites;
      this.drawCollisionEllipse = drawCollisionEllipse;
      this.isDebugEnabled = isDebugEnabled;
    }

    drawDebug(frame) {
      if (!this.isDebugEnabled(frame)) return 0;
      let count = 0;
      for (const sprite of this.getSprites(frame) || []) {
        if (this.drawCollisionEllipse(colliderFromSprite(sprite), true)) count += 1;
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
    fallbackAnimationName,
    frameFromAnimation
  };
});
