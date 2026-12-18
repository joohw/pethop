// @ts-nocheck -- shared CommonJS/browser UMD runtime; consumers provide boundary types.
(function universalPetAnimation(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetAnimation = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetAnimationApi() {
  'use strict';

  const DEBUG_SPRITE_COLORS = Object.freeze({
    grid: '#ffd54f',
    anchor: '#ff5252',
    collider: '#00e5ff',
    colliderFill: 'rgba(0, 229, 255, 0.1)'
  });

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
        collisionTrack: Array.isArray(definition.collisionTrack)
          ? definition.collisionTrack.map((keyframe) => ({ ...keyframe }))
          : legacyCollisionTrack(definition),
        collisionShapes: nonEmptyCollisionShapes(profile?.collisionShapes)
          ? profile.collisionShapes
          : legacyCollisionShapes(definition),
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
        collisionTrack: Array.isArray(source.collisionTrack)
          ? source.collisionTrack.map((keyframe) => ({ ...keyframe }))
          : [],
        collisionShapes: source.collisionShapes || {},
        frames: source.frames.map((frame) =>
          animationCell(frame, {
            cellWidth: frame.width,
            cellHeight: frame.height
          }, 0, 0, Boolean(definition.flipX), createCanvas)
        )
      });
    }
    return animations;
  }

  function legacyCollisionShapes(definition) {
    const shapes = {};
    for (const [index, shape] of (definition?.frameColliders || []).entries()) {
      shapes[`legacy-frame-${index + 1}`] = { ...shape };
    }
    return shapes;
  }

  function legacyCollisionTrack(definition) {
    const fps = Math.max(0.001, Number(definition?.fps) || 1);
    return (definition?.frameColliders || []).map((_, index) => ({
      time: index / fps,
      shape: `legacy-frame-${index + 1}`
    }));
  }

  function nonEmptyCollisionShapes(shapes) {
    return Boolean(shapes && Object.keys(shapes).length > 0);
  }

  function flipColliderX(collider) {
    if (!collider || typeof collider !== 'object') return collider;
    if (collider.type === 'polygon' && Array.isArray(collider.points)) {
      return {
        ...collider,
        points: collider.points.map((point) => ({ x: -point.x, y: point.y })).reverse()
      };
    }
    return { ...collider, offsetX: -(Number(collider.offsetX) || 0) };
  }

  async function loadAnimationSet(profile, loadImage, createCanvas) {
    if (typeof loadImage !== 'function') throw new TypeError('loadImage must be a function');
    const animations = new Map();
    for (const [name, definition] of Object.entries(profile?.animations || {})) {
      if (!Array.isArray(definition.frameDataUrls)) continue;
      const loaded = await Promise.all(definition.frameDataUrls.map((source) => loadImage(source)));
      const flipX = Boolean(definition.flipX);
      const frames = flipX
        ? loaded.map((frame) => animationCell(frame, {
          cellWidth: frame.width,
          cellHeight: frame.height
        }, 0, 0, true, createCanvas))
        : loaded;
      animations.set(name, {
        fps: Number(definition.fps) || 1,
        playback: definition.playback || 'loop',
        collisionTrack: Array.isArray(definition.collisionTrack)
          ? definition.collisionTrack.map((keyframe) => ({ ...keyframe }))
          : legacyCollisionTrack(definition),
        collisionShapes: nonEmptyCollisionShapes(profile?.collisionShapes)
          ? profile.collisionShapes
          : legacyCollisionShapes(definition),
        frames
      });
    }
    return animations;
  }

  function fallbackAnimationName(name, animations, direction = 1) {
    const requestedName = typeof name === 'string' && name ? name : 'idle';
    const candidates = [requestedName];
    const actionNames = new Set(['idle', 'walk', 'run', 'jump', 'hit', 'dizzy', 'sleep', 'interact']);
    const requestedDirection = typeof direction === 'string' && direction
      ? direction
      : direction < 0 ? 'left' : 'right';
    if (actionNames.has(requestedName)) {
      candidates.push(`${requestedName}-${requestedDirection}`);
      if (requestedName === 'run') candidates.push(`walk-${requestedDirection}`);
    }
    if (requestedName.startsWith('run-')) {
      candidates.push(`walk-${requestedName.slice(4)}`);
    }
    const movement = candidates.find((candidate) => /^(?:walk|run)-/.test(candidate));
    if (movement) {
      const separator = movement.indexOf('-');
      const prefix = movement.slice(0, separator);
      const movementDirection = movement.slice(separator + 1);
      if (movementDirection.includes('-')) {
        const [vertical, horizontal] = movementDirection.split('-');
        candidates.push(`${prefix}-${vertical}`, `${prefix}-${horizontal}`);
      }
    }
    const resolved = candidates.find((candidate) => animations.has(candidate));
    if (resolved) return resolved;
    if (requestedName === 'dizzy') {
      if (animations.has('hit-right')) return 'hit-right';
      if (animations.has('hit')) return 'hit';
    }
    if (animations.has('idle-right')) return 'idle-right';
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
    const elapsedSeconds = Math.max(0, Number(elapsed) || 0);
    const duration = Math.max(1, frameIndex + 1, frames.length, frameDataUrls.length) /
      Math.max(0.001, Number(animation?.fps) || 1);
    const playbackTime = animation?.playback === 'loop' ? elapsedSeconds % duration : elapsedSeconds;
    const keyframe = [...(animation?.collisionTrack || [])]
      .reverse()
      .find((candidate) => playbackTime >= candidate.time) || animation?.collisionTrack?.[0];
    const definition = keyframe?.enabled === false
      ? null
      : animation?.collisionShapes?.[keyframe?.shape];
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

  function collisionStateFromAnimation(
    animations,
    name,
    elapsed = 0,
    direction = 1,
    fallbackCollider = null
  ) {
    const resolved = fallbackAnimationName(name, animations, direction);
    const animation = resolved ? animations.get(resolved) : null;
    if (!animation) return { shape: fallbackCollider, enabled: true };
    const elapsedSeconds = Math.max(0, Number(elapsed) || 0);
    const duration = Math.max(1, animation.frames.length) / Math.max(0.001, Number(animation.fps) || 1);
    const playbackTime = animation.playback === 'loop'
      ? elapsedSeconds % duration
      : Math.min(duration, elapsedSeconds);
    const keyframe = [...(animation.collisionTrack || [])]
      .reverse()
      .find((candidate) => playbackTime >= candidate.time) || animation.collisionTrack?.[0];
    if (!keyframe) return { shape: fallbackCollider, enabled: true };
    if (keyframe.enabled === false) return { shape: null, enabled: false };
    const shape = animation.collisionShapes?.[keyframe.shape] || fallbackCollider;
    return {
      shape: animation.flipX ? flipColliderX(shape) : shape,
      enabled: true
    };
  }

  function colliderFromSprite(sprite) {
    if (sprite?.shape) return { ...sprite.shape };
    if (typeof sprite?.collisionShape?.worldShape === 'function') {
      const worldShape = sprite.collisionShape.worldShape();
      if (worldShape) return worldShape;
    }
    const collider = sprite?.collider || {};
    if (sprite?.spriteNode?.localToWorld && sprite.spriteNode?.worldMatrix) {
      const node = sprite.spriteNode;
      const centerX = (0.5 - node.anchor.x) * node.width;
      const centerY = (0.5 - node.anchor.y) * node.height;
      if (collider.type === 'polygon' && Array.isArray(collider.points)) {
        return {
          type: 'polygon',
          points: collider.points.map((point) => node.localToWorld({
            x: centerX + (Number(point.x) || 0),
            y: centerY + (Number(point.y) || 0)
          }))
        };
      }
      const matrix = node.worldMatrix();
      const center = node.localToWorld({
        x: centerX + (Number(collider.offsetX) || 0),
        y: centerY + (Number(collider.offsetY) || 0)
      });
      return {
        type: 'ellipse',
        x: center.x,
        y: center.y,
        radiusX: Math.max(0, Number(collider.radiusX) || node.width / 2) *
          Math.hypot(matrix.a, matrix.b),
        radiusY: Math.max(0, Number(collider.radiusY) || node.height / 2) *
          Math.hypot(matrix.c, matrix.d),
        rotation: Math.atan2(matrix.b, matrix.a)
      };
    }
    const transform = sprite?.transform || {};
    const width = Math.max(0, Number(transform.width) || 0);
    const height = Math.max(0, Number(transform.height) || 0);
    const scaleX = Math.abs(Number(transform.scaleX) || 1);
    const scaleY = Math.abs(Number(transform.scaleY) || 1);
    const direction = Number(transform.direction) < 0 ? -1 : 1;
    const rotation = Number(transform.rotation) || 0;
    const offsetX = (Number(collider.offsetX) || 0) * scaleX * direction;
    const offsetY = (Number(collider.offsetY) || 0) * scaleY;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    if (collider.type === 'polygon' && Array.isArray(collider.points)) {
      const points = collider.points.map((point) => {
        const localX = (Number(point.x) || 0) * scaleX * direction;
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

  function spriteLocalToWorld(transform, localX, localY) {
    const rotation = Number(transform?.rotation) || 0;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return {
      x: (Number(transform?.x) || 0) + localX * cos - localY * sin,
      y: (Number(transform?.y) || 0) + localX * sin + localY * cos
    };
  }

  function gridFromSprite(sprite) {
    if (sprite?.spriteNode?.worldBounds && sprite.spriteNode?.localToWorld) {
      const bounds = sprite.spriteNode.worldBounds();
      const grid = sprite?.grid || {};
      const anchor = sprite.spriteNode.localToWorld({ x: 0, y: 0 });
      const matrix = sprite.spriteNode.worldMatrix();
      return {
        type: 'grid',
        logicalWidth: Math.max(1, Number(grid.width) || sprite.spriteNode.width || 1),
        logicalHeight: Math.max(1, Number(grid.height) || sprite.spriteNode.height || 1),
        points: bounds.points,
        anchor,
        anchorNormalized: { ...sprite.spriteNode.anchor },
        rotation: Math.atan2(matrix.b, matrix.a)
      };
    }
    const transform = sprite?.transform || {};
    const grid = sprite?.grid || {};
    const width = Math.max(0, Number(transform.width) || 0);
    const height = Math.max(0, Number(transform.height) || 0);
    if (width <= 0 || height <= 0) return null;
    const scaleX = Math.abs(Number(transform.scaleX) || 1);
    const scaleY = Math.abs(Number(transform.scaleY) || 1);
    const direction = Number(transform.direction) < 0 ? -1 : 1;
    const halfWidth = width * scaleX / 2;
    const halfHeight = height * scaleY / 2;
    const anchorSource = sprite?.anchor || grid.anchor || {};
    const anchorXValue = Number(anchorSource.x);
    const anchorX = Math.max(0, Math.min(1,
      Number.isFinite(anchorXValue) ? anchorXValue : 0.5
    ));
    const anchorYValue = Number(anchorSource.y);
    const anchorY = Math.max(0, Math.min(1,
      Number.isFinite(anchorYValue) ? anchorYValue : 0.5
    ));
    const point = (x, y) => spriteLocalToWorld(
      transform,
      x * direction,
      y
    );
    return {
      type: 'grid',
      logicalWidth: Math.max(1, Number(grid.width) || width),
      logicalHeight: Math.max(1, Number(grid.height) || height),
      points: [
        point(-halfWidth, -halfHeight),
        point(halfWidth, -halfHeight),
        point(halfWidth, halfHeight),
        point(-halfWidth, halfHeight)
      ],
      anchor: point(
        (anchorX - 0.5) * width * scaleX,
        (anchorY - 0.5) * height * scaleY
      ),
      anchorNormalized: { x: anchorX, y: anchorY },
      rotation: Number(transform.rotation) || 0
    };
  }

  function debugGeometryFromSprite(sprite) {
    return {
      collider: colliderFromSprite(sprite),
      grid: gridFromSprite(sprite)
    };
  }

  class SpriteEngine {
    constructor({
      getSprites = () => [],
      drawCollisionEllipse = () => false,
      drawCollisionShape = drawCollisionEllipse,
      drawDebugSprite = null,
      isDebugEnabled = () => false
    } = {}) {
      this.getSprites = getSprites;
      this.drawCollisionShape = drawCollisionShape;
      this.drawDebugSprite = typeof drawDebugSprite === 'function'
        ? drawDebugSprite
        : (geometry, enabled) => this.drawCollisionShape(geometry.collider, enabled);
      this.isDebugEnabled = isDebugEnabled;
    }

    drawDebug(frame) {
      if (!this.isDebugEnabled(frame)) return 0;
      let count = 0;
      for (const sprite of this.getSprites(frame) || []) {
        const geometry = debugGeometryFromSprite(sprite);
        if (this.drawDebugSprite(geometry, true, sprite, frame)) count += 1;
      }
      return count;
    }
  }

  return {
    DEBUG_SPRITE_COLORS,
    SpriteEngine,
    animationCell,
    buildAnimationSet,
    loadAnimationSet,
    colliderFromSprite,
    debugGeometryFromSprite,
    gridFromSprite,
    collisionStateFromAnimation,
    animationFrameIndex,
    fallbackAnimationName,
    flipColliderX,
    frameFromAnimation,
    previewFrameFromAnimation
  };
});
