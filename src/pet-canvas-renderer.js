(function universalPetCanvasRenderer(root, factory) {
  const commonJs = typeof module === 'object' && module.exports;
  const api = factory(
    commonJs ? require('./engine/player/sprite').DEBUG_SPRITE_COLORS : root?.PetAnimation?.DEBUG_SPRITE_COLORS,
    commonJs ? require('./engine/scene/graph') : root?.PetSceneGraph
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasRenderer = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetCanvasRendererApi(
  debugSpriteColors,
  sceneGraph
) {
  'use strict';

  if (!sceneGraph?.Actor2D || !sceneGraph?.CollisionShape2D || !sceneGraph?.SpriteNode) {
    throw new Error('PetCanvasRenderer requires PetSceneGraph');
  }

  const {
    Actor2D,
    CallbackNode,
    CollisionShape2D,
    SpriteNode,
    centerOffsetFromAnchor,
    normalizeAnchor
  } = sceneGraph;

  const debugColors = {
    grid: '#ffd54f',
    anchor: '#ff5252',
    collider: '#00e5ff',
    colliderFill: 'rgba(0, 229, 255, 0.1)',
    ...debugSpriteColors
  };

  const OFFSCREEN_AVATAR_RADIUS = 22;
  const OFFSCREEN_EDGE_INSET = 48;
  const OFFSCREEN_INDICATOR_GAP = 58;

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function formatWorldDistance(value) {
    const distance = Math.max(0, finiteNumber(value));
    if (distance < 1000) return String(Math.round(distance));
    const thousands = distance / 1000;
    if (thousands < 10) return `${thousands.toFixed(1).replace(/\.0$/, '')}k`;
    return `${Math.round(thousands)}k`;
  }

  function remoteRenderBounds(remote) {
    const width = Math.max(0, finiteNumber(remote?.renderWidth));
    const height = Math.max(0, finiteNumber(remote?.renderHeight));
    const scaleX = Math.abs(finiteNumber(remote?.sceneTransform?.scaleX, 1));
    const scaleY = Math.abs(finiteNumber(remote?.sceneTransform?.scaleY, 1));
    const rotation = finiteNumber(remote?.publicRotation,
      finiteNumber(remote?.sceneTransform?.rotation));
    const scaledWidth = width * scaleX;
    const scaledHeight = height * scaleY;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    const boundsWidth = scaledWidth * cos + scaledHeight * sin;
    const boundsHeight = scaledWidth * sin + scaledHeight * cos;
    return {
      x: finiteNumber(remote?.x) - boundsWidth / 2,
      y: finiteNumber(remote?.y) - boundsHeight / 2,
      width: boundsWidth,
      height: boundsHeight
    };
  }

  function offscreenIndicatorFor(remote, viewport, localTransform, options = {}) {
    const view = {
      x: finiteNumber(viewport?.x),
      y: finiteNumber(viewport?.y),
      width: Math.max(0, finiteNumber(viewport?.width)),
      height: Math.max(0, finiteNumber(viewport?.height))
    };
    if (!view.width || !view.height) return null;
    const bounds = remoteRenderBounds(remote);
    const side = bounds.x + bounds.width <= view.x
      ? 'left'
      : (bounds.x >= view.x + view.width ? 'right' : null);
    if (!side) return null;

    const centerX = view.x + view.width / 2;
    const centerY = view.y + view.height / 2;
    const dx = finiteNumber(remote?.x) - centerX;
    const dy = finiteNumber(remote?.y) - centerY;
    if (!dx && !dy) return null;

    const inset = Math.max(0, finiteNumber(options.inset, OFFSCREEN_EDGE_INSET));
    const halfWidth = Math.max(0, view.width / 2 - inset);
    const rayScale = dx === 0 ? 0 : halfWidth / Math.abs(dx);
    const minY = view.y + inset;
    const maxY = view.y + view.height - inset;
    const originX = finiteNumber(localTransform?.x, centerX);
    const originY = finiteNumber(localTransform?.y, centerY);
    return {
      remote,
      side,
      x: centerX + dx * rayScale,
      y: Math.max(minY, Math.min(maxY, centerY + dy * rayScale)),
      distance: Math.hypot(finiteNumber(remote?.x) - originX, finiteNumber(remote?.y) - originY)
    };
  }

  function layoutOffscreenIndicators(indicators, viewport, gap = OFFSCREEN_INDICATOR_GAP) {
    const result = indicators.map((indicator) => ({ ...indicator }));
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const vertical = side === 'left' || side === 'right';
      const group = result
        .filter((indicator) => indicator.side === side)
        .sort((a, b) => (vertical ? a.y - b.y : a.x - b.x));
      if (group.length < 2) continue;
      const start = (vertical ? viewport.y : viewport.x) + OFFSCREEN_EDGE_INSET;
      const length = vertical ? viewport.height : viewport.width;
      const end = (vertical ? viewport.y : viewport.x) + length - OFFSCREEN_EDGE_INSET;
      const effectiveGap = Math.min(gap, Math.max(0, (end - start) / (group.length - 1)));
      const positions = group.map((indicator) => Math.max(
        start,
        Math.min(end, vertical ? indicator.y : indicator.x)
      ));
      for (let index = 1; index < positions.length; index += 1) {
        positions[index] = Math.max(positions[index], positions[index - 1] + effectiveGap);
      }
      const overflow = Math.max(0, positions.at(-1) - end);
      if (overflow) {
        for (let index = 0; index < positions.length; index += 1) positions[index] -= overflow;
      }
      for (let index = positions.length - 2; index >= 0; index -= 1) {
        positions[index] = Math.min(positions[index], positions[index + 1] - effectiveGap);
      }
      const underflow = Math.max(0, start - positions[0]);
      if (underflow) {
        for (let index = 0; index < positions.length; index += 1) positions[index] += underflow;
      }
      group.forEach((indicator, index) => {
        if (vertical) indicator.y = positions[index];
        else indicator.x = positions[index];
      });
    }
    return result;
  }

  class PetCanvasRenderer {
    constructor({
      context,
      petSize,
      petWidth = petSize,
      petHeight = petSize,
      spriteGrid = null,
      states,
      stateLabels,
      airborneStates,
      frameFromAnimation,
      basePoseForState,
      getActiveScene,
      isSameSceneSession,
      drawSceneAccessory = () => false,
      sceneLabelForId = () => null
    }) {
      this.context = context;
      this.petSize = petSize;
      this.petWidth = petWidth;
      this.petHeight = petHeight;
      this.spriteGrid = spriteGrid || {
        width: 192,
        height: 208,
        anchor: { x: 0.5, y: 198 / 208 }
      };
      this.states = states;
      this.stateLabels = stateLabels;
      this.airborneStates = airborneStates;
      this.frameFromAnimation = frameFromAnimation;
      this.basePoseForState = basePoseForState;
      this.getActiveScene = getActiveScene;
      this.isSameSceneSession = isSameSceneSession;
      this.drawSceneAccessory = drawSceneAccessory;
      this.sceneLabelForId = sceneLabelForId;
      this.localPetScene = null;
    }

    createPetScene({
      image,
      centerX,
      centerY,
      width,
      height,
      grid = this.spriteGrid,
      rotation = 0,
      scaleX = 1,
      scaleY = 1,
      opacity = 1,
      shadow = null,
      accessory = null,
      collider = null
    }) {
      const anchor = normalizeAnchor(grid?.anchor);
      const root = new Actor2D({
        name: 'pet',
        x: centerX,
        y: centerY,
        rotation,
        scaleX,
        scaleY,
        opacity
      });
      const centerOffset = centerOffsetFromAnchor(width, height, anchor);
      if (typeof accessory === 'function') {
        root.add(new CallbackNode({
          name: 'accessory',
          x: 0,
          y: 0,
          zIndex: -1,
          draw: accessory
        }));
      }
      const sprite = root.add(new SpriteNode({
        name: 'sprite',
        x: -centerOffset.x,
        y: -centerOffset.y,
        image,
        width,
        height,
        anchor,
        shadow,
        imageSmoothingEnabled: false
      }));
      const collision = root.add(new CollisionShape2D({
        name: 'collision',
        shape: collider
      }));
      return { root, actor: root, sprite, collision, anchor };
    }

    drawBadge(label, x, y, colors = {}) {
      const text = String(label || '').trim();
      if (!text) return null;
      const ctx = this.context;
      ctx.save();
      ctx.font = '600 12px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const width = Math.ceil(ctx.measureText(text).width) + 16;
      const height = 22;
      ctx.fillStyle = colors.background || 'rgba(25, 35, 54, 0.82)';
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - height / 2, width, height, height / 2);
      ctx.fill();
      ctx.fillStyle = colors.foreground || '#f4f8ff';
      ctx.fillText(text, x, y + 0.5);
      ctx.restore();
      return { x: x - width / 2, y: y - height / 2, width, height };
    }

    drawLocalDisplayName(displayName, x, y, renderHeight = this.petHeight) {
      return this.drawBadge(displayName, x, y - renderHeight / 2 - 15, {
        background: 'rgba(84, 48, 18, 0.88)',
        foreground: '#fff1d5'
      });
    }

    drawLocalUpdatePrompt(status, x, y, renderHeight = this.petHeight) {
      const version = String(status?.latestVersion || '').trim();
      if (!version) return null;
      let label = `发现新版本 v${version} · 点击更新`;
      if (status.installing) {
        if (status.phase === 'downloading') {
          label = Number.isFinite(status.percent)
            ? `正在下载更新 · ${status.percent}%`
            : '正在下载更新…';
        } else if (status.phase === 'verifying' || status.phase === 'ready') {
          label = '正在校验更新…';
        } else if (status.phase === 'launching') {
          label = '正在启动安装…';
        } else {
          label = '正在准备更新…';
        }
      }
      return this.drawBadge(label, x, y - renderHeight / 2 - 41, {
        background: 'rgba(174, 65, 31, 0.94)',
        foreground: '#fff7e8'
      });
    }

    drawDevelopmentDisplayBoundary(display, enabled, viewport = null) {
      if (!enabled || !display) return false;
      const lineWidth = 4;
      // Draw the configured movement area's outer edge at its real coordinates.
      // Canvas clipping intentionally hides a macOS full-screen top edge that
      // lies behind the menu bar; the edge becomes visible when avoidance moves
      // the area below the menu bar.
      const inset = lineWidth;
      if (display.width <= 0 || display.height <= 0) return false;
      const ctx = this.context;
      ctx.save();
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = lineWidth;
      ctx.setLineDash([]);
      ctx.strokeRect(
        display.x + inset,
        display.y + inset,
        Math.max(0, display.width - inset * 2),
        Math.max(0, display.height - inset * 2)
      );
      ctx.restore();
      return true;
    }

    drawDevelopmentCollisionEllipse(shape, enabled) {
      if (!enabled ||
          !Number.isFinite(shape?.x) ||
          !Number.isFinite(shape?.y) ||
          !Number.isFinite(shape?.radiusX) ||
          !Number.isFinite(shape?.radiusY) ||
          shape.radiusX <= 0 ||
          shape.radiusY <= 0) return false;
      const ctx = this.context;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(
        shape.x,
        shape.y,
        shape.radiusX,
        shape.radiusY,
        Number(shape.rotation) || 0,
        0,
        Math.PI * 2
      );
      ctx.fillStyle = debugColors.colliderFill;
      ctx.fill();
      ctx.strokeStyle = debugColors.collider;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
      return true;
    }

    drawDevelopmentCollisionShape(shape, enabled) {
      if (shape?.type !== 'polygon') {
        return this.drawDevelopmentCollisionEllipse(shape, enabled);
      }
      if (!enabled || !Array.isArray(shape.points) || shape.points.length < 3 ||
          shape.points.some((point) =>
            !Number.isFinite(point?.x) || !Number.isFinite(point?.y)
          )) return false;
      const ctx = this.context;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(shape.points[0].x, shape.points[0].y);
      for (const point of shape.points.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.fillStyle = debugColors.colliderFill;
      ctx.fill();
      ctx.strokeStyle = debugColors.collider;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
      return true;
    }

    drawDevelopmentSpriteGeometry(geometry, enabled) {
      if (!enabled || !geometry) return false;
      const grid = geometry.grid;
      const points = grid?.points;
      let drawn = false;
      if (Array.isArray(points) && points.length === 4 && points.every((point) =>
        Number.isFinite(point?.x) && Number.isFinite(point?.y)
      )) {
        const ctx = this.context;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        ctx.strokeStyle = debugColors.grid;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.restore();
        drawn = true;
      }
      const anchor = grid?.anchor;
      if (Number.isFinite(anchor?.x) && Number.isFinite(anchor?.y)) {
        const ctx = this.context;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(anchor.x - 7, anchor.y);
        ctx.lineTo(anchor.x + 7, anchor.y);
        ctx.moveTo(anchor.x, anchor.y - 7);
        ctx.lineTo(anchor.x, anchor.y + 7);
        ctx.strokeStyle = debugColors.anchor;
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = debugColors.anchor;
        ctx.fill();
        ctx.restore();
        drawn = true;
      }
      return this.drawDevelopmentCollisionShape(geometry.collider, enabled) || drawn;
    }

    drawLocalPet({ image, pet, pose, displayName, showName, grid = this.spriteGrid, collider = null }) {
      if (!(image?.naturalWidth || image?.width)) return false;
      const scene = this.createPetScene({
        image,
        centerX: pet.x,
        centerY: pet.y + pose.bob,
        width: this.petWidth,
        height: this.petHeight,
        grid,
        rotation: pose.rotation,
        scaleX: pose.flip ? -pose.sx : pose.sx,
        scaleY: pose.sy,
        shadow: {
          color: 'rgba(0, 0, 0, 0.28)',
          blur: 7,
          offsetY: 5
        },
        collider
      });
      scene.root.render(this.context);
      this.localPetScene = scene;
      if (showName) {
        const bounds = scene.sprite.worldBounds();
        this.drawBadge(displayName, bounds.x + bounds.width / 2, bounds.y - 15, {
          background: 'rgba(84, 48, 18, 0.88)',
          foreground: '#fff1d5'
        });
      }
      return true;
    }

    localSpriteDebugDescriptor(shape = null, grid = this.spriteGrid) {
      if (!this.localPetScene?.sprite) return null;
      return {
        spriteNode: this.localPetScene.sprite,
        collisionShape: this.localPetScene.collision,
        grid,
        ...(shape ? { shape } : {})
      };
    }

    remoteCharacterDebugDescriptors(remoteCharacters) {
      return [...remoteCharacters.values()]
        .map((remote) => remote.debugSpriteDescriptor)
        .filter(Boolean);
    }

    remoteFrame(remote, now) {
      const animationName = remote.animationName ||
        remote.basePose || this.basePoseForState(remote.state);
      const animationElapsed = remote.animationElapsedOffset +
        (now - remote.animationStartedAt) / 1000;
      return this.frameFromAnimation(
        remote.animations,
        animationName,
        animationElapsed,
        remote.direction,
        remote.image
      );
    }

    drawRemoteCharacters(remoteCharacters, now) {
      const ctx = this.context;
      const t = now / 1000;
      const activeScene = this.getActiveScene();
      for (const remote of remoteCharacters.values()) {
        remote.debugSpriteDescriptor = null;
        if (activeScene?.sceneId !== 'default' &&
            (remote.presentationMode !== 'scene' ||
             !this.isSameSceneSession(activeScene, remote))) continue;
        const image = this.remoteFrame(remote, now);
        if (!(image?.naturalWidth || image?.width)) continue;
        const walking = remote.state === this.states.WALK_LEFT ||
          remote.state === this.states.WALK_RIGHT;
        const airborne = this.airborneStates.has(remote.state);
        const punched = remote.state === this.states.PUNCHED_LEFT ||
          remote.state === this.states.PUNCHED_RIGHT;
        const loved = remote.state === this.states.HEART;
        const stateHit = punched ? 0.9 : 0;
        const hitReaction = Math.max(
          stateHit,
          remote.hit > 0 ? Math.sin(remote.hit * Math.PI) : 0
        );
        const scenePresentation = remote.presentationMode === 'scene';
        const bob = scenePresentation
          ? 0
          : loved
            ? -5 - Math.abs(Math.sin(t * 5)) * 3
            : walking
              ? -Math.abs(Math.sin(t * 10)) * 3
              : Math.sin(t * 2.3) * 1.2;
        const rotation = punched
          ? (remote.state === this.states.PUNCHED_LEFT ? -1 : 1) *
            (0.28 + Math.sin(t * 36) * 0.09)
          : airborne
          ? Math.atan2(remote.vy, Math.abs(remote.vx || 1)) * 0.25 * remote.direction
          : 0;
        const renderedRotation = remote.publicRotation === null
          ? rotation
          : remote.publicRotation;
        const renderWidth = scenePresentation ? remote.renderWidth : this.petWidth;
        const renderHeight = scenePresentation ? remote.renderHeight : this.petHeight;
        const sceneScaleX = scenePresentation
          ? Number(remote.sceneTransform?.scaleX) || 1
          : 1;
        const sceneScaleY = scenePresentation
          ? Number(remote.sceneTransform?.scaleY) || 1
          : 1;
        if (!renderWidth || !renderHeight) continue;

        const scene = this.createPetScene({
          image,
          centerX: remote.x,
          centerY: remote.y + bob,
          width: renderWidth,
          height: renderHeight,
          grid: remote.spriteGrid || this.spriteGrid,
          rotation: renderedRotation + hitReaction * 0.12,
          scaleX: sceneScaleX,
          scaleY: sceneScaleY,
          opacity: 0.9 * remote.opacity,
          shadow: {
            color: 'rgba(0, 0, 0, 0.25)',
            blur: 7,
            offsetY: 5
          },
          accessory: scenePresentation
            ? (context) => this.drawSceneAccessory(context, remote)
            : null,
          collider: scenePresentation
            ? remote.sceneCollider
            : remote.activeCollider || remote.collider
        });
        scene.root.render(ctx);
        const collider = scenePresentation
          ? remote.sceneCollider
          : remote.activeCollider || remote.collider;
        remote.debugSpriteDescriptor = {
          spriteNode: scene.sprite,
          collisionShape: scene.collision,
          grid: remote.spriteGrid || this.spriteGrid,
          transform: {
            x: remote.x,
            y: remote.y + bob,
            width: renderWidth,
            height: renderHeight,
            rotation: renderedRotation + hitReaction * 0.12,
            scaleX: renderWidth / this.petWidth * sceneScaleX,
            scaleY: renderHeight / this.petHeight * sceneScaleY
          },
          ...(collider ? { collider } : {})
        };

        const spriteBounds = scene.sprite.worldBounds();
        const nameX = spriteBounds.x + spriteBounds.width / 2;
        const nameY = spriteBounds.y - 15;
        this.drawBadge(remote.displayName || '远程宠物', nameX, nameY);
        let statusY = nameY - 26;

        if (remote.statusLabel &&
            (remote.statusExpiresAt === null || now < remote.statusExpiresAt)) {
          this.drawBadge(remote.statusLabel, remote.x, statusY, {
            background: 'rgba(92, 67, 38, 0.9)',
            foreground: '#fff0cf'
          });
          statusY -= 26;
        }

        if (loved && Math.floor(t * 4) % 2 === 0) {
          ctx.save();
          ctx.globalAlpha = 0.82;
          ctx.fillStyle = '#ff4f86';
          ctx.font = 'bold 20px "Segoe UI Symbol", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('♥', remote.x - 28, remote.y - 52);
          ctx.fillText('♥', remote.x + 30, remote.y - 62);
          ctx.restore();
        }
        if (remote.state === this.states.PLAYING &&
            !this.isSameSceneSession(this.getActiveScene(), remote)) {
          const gameLabel = this.sceneLabelForId(remote.sceneId);
          const playingLabel = gameLabel
            ? `正在玩：${gameLabel}`
            : this.stateLabels[this.states.PLAYING];
          this.drawBadge(playingLabel, remote.x, statusY, {
            background: 'rgba(48, 65, 92, 0.88)',
            foreground: '#dceaff'
          });
        }
      }
    }

    drawRemoteCharacterIndicators(remoteCharacters, {
      now = performance.now(),
      viewport,
      localTransform,
      activeScene = this.getActiveScene()
    } = {}) {
      if (!activeScene || activeScene.sceneId === 'default') return [];
      const candidates = [];
      for (const remote of remoteCharacters.values()) {
        if (remote.presentationMode !== 'scene' ||
            !this.isSameSceneSession(activeScene, remote) ||
            remote.opacity <= 0) continue;
        const indicator = offscreenIndicatorFor(remote, viewport, localTransform);
        if (indicator) candidates.push(indicator);
      }
      const indicators = layoutOffscreenIndicators(candidates, viewport);
      for (const indicator of indicators) {
        const remote = indicator.remote;
        const image = this.remoteFrame(remote, now);
        const ctx = this.context;
        const radius = OFFSCREEN_AVATAR_RADIUS;
        ctx.save();
        ctx.beginPath();
        ctx.arc(indicator.x, indicator.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(24, 34, 52, 0.94)';
        ctx.fill();
        ctx.clip();
        if (image?.naturalWidth || image?.width) {
          const imageWidth = image.naturalWidth || image.width;
          const imageHeight = image.naturalHeight || image.height;
          const maxSize = radius * 1.75;
          const scale = Math.min(maxSize / imageWidth, maxSize / imageHeight);
          const drawWidth = imageWidth * scale;
          const drawHeight = imageHeight * scale;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            image,
            indicator.x - drawWidth / 2,
            indicator.y - drawHeight / 2,
            drawWidth,
            drawHeight
          );
        } else {
          ctx.fillStyle = '#fff4d2';
          ctx.font = '700 18px "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(remote.displayName || '?').trim().slice(0, 1), indicator.x, indicator.y);
        }
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.arc(indicator.x, indicator.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffb54a';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();

        const distanceLabel = `距离 ${formatWorldDistance(indicator.distance)}`;
        ctx.save();
        ctx.font = '600 12px "Segoe UI", sans-serif';
        const labelWidth = Math.ceil(ctx.measureText(distanceLabel).width) + 16;
        ctx.restore();
        let labelX = indicator.x;
        let labelY = indicator.y;
        if (indicator.side === 'left') labelX += radius + 7 + labelWidth / 2;
        else if (indicator.side === 'right') labelX -= radius + 7 + labelWidth / 2;
        else if (indicator.side === 'top') labelY += radius + 14;
        else labelY -= radius + 14;
        this.drawBadge(distanceLabel, labelX, labelY, {
          background: 'rgba(24, 34, 52, 0.9)',
          foreground: '#fff4d2'
        });
      }
      return indicators;
    }

    drawHeartParticles(particles) {
      const ctx = this.context;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const particle of particles) {
        const remaining = Math.max(0, 1 - particle.age / particle.life);
        ctx.globalAlpha = remaining;
        ctx.fillStyle = '#ff4f86';
        ctx.font = `bold ${particle.size}px "Segoe UI Symbol", sans-serif`;
        ctx.fillText('♥', particle.x, particle.y);
      }
      ctx.restore();
    }
  }

  return {
    PetCanvasRenderer,
    formatWorldDistance,
    layoutOffscreenIndicators,
    offscreenIndicatorFor,
    remoteRenderBounds
  };
});
