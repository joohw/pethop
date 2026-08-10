(function universalPetCanvasRenderer(root, factory) {
  const commonJs = typeof module === 'object' && module.exports;
  const api = factory(
    commonJs ? require('./engine/sprite').DEBUG_SPRITE_COLORS : root?.PetAnimation?.DEBUG_SPRITE_COLORS,
    commonJs ? require('./engine/scene-graph') : root?.PetSceneGraph
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasRenderer = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetCanvasRendererApi(
  debugSpriteColors,
  sceneGraph
) {
  'use strict';

  if (!sceneGraph?.CanvasNode || !sceneGraph?.SpriteNode) {
    throw new Error('PetCanvasRenderer requires PetSceneGraph');
  }

  const {
    CallbackNode,
    CanvasNode,
    SpriteNode,
    anchorPositionForCenteredFrame,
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
      accessory = null
    }) {
      const anchor = normalizeAnchor(grid?.anchor);
      const anchorPosition = anchorPositionForCenteredFrame(
        { x: centerX, y: centerY },
        width,
        height,
        anchor
      );
      const root = new CanvasNode({
        name: 'pet',
        x: anchorPosition.x,
        y: anchorPosition.y,
        rotation,
        scaleX,
        scaleY,
        opacity
      });
      if (typeof accessory === 'function') {
        const centerOffset = centerOffsetFromAnchor(width, height, anchor);
        root.add(new CallbackNode({
          name: 'accessory',
          x: centerOffset.x,
          y: centerOffset.y,
          zIndex: -1,
          draw: accessory
        }));
      }
      const sprite = root.add(new SpriteNode({
        name: 'sprite',
        image,
        width,
        height,
        anchor,
        shadow,
        imageSmoothingEnabled: false
      }));
      return { root, sprite, anchor };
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

    drawLocalUpdatePrompt(latestVersion, x, y, renderHeight = this.petHeight) {
      const version = String(latestVersion || '').trim();
      if (!version) return null;
      return this.drawBadge(`发现新版本 v${version} · 点击更新`, x, y - renderHeight / 2 - 41, {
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

    drawLocalPet({ image, pet, pose, displayName, showName, grid = this.spriteGrid }) {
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
        }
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
        grid,
        ...(shape ? { shape } : {})
      };
    }

    drawRemotePets(remotePets, now) {
      const ctx = this.context;
      const t = now / 1000;
      for (const remote of remotePets.values()) {
        const animationName = remote.animationName ||
          remote.basePose || this.basePoseForState(remote.state);
        const animationElapsed = remote.animationElapsedOffset +
          (performance.now() - remote.animationStartedAt) / 1000;
        const image = this.frameFromAnimation(
          remote.animations,
          animationName,
          animationElapsed,
          remote.direction,
          remote.image
        );
        if (!(image?.naturalWidth || image?.width)) continue;
        const walking = remote.state === this.states.WALK_LEFT ||
          remote.state === this.states.WALK_RIGHT;
        const airborne = this.airborneStates.has(remote.state);
        const punched = remote.state === this.states.PUNCHED_LEFT ||
          remote.state === this.states.PUNCHED_RIGHT;
        const loved = remote.state === this.states.HEART;
        const stateHit = punched ? 0.9 : 0;
        const hitScale = Math.max(
          stateHit,
          remote.hit > 0 ? Math.sin(remote.hit * Math.PI) : 0
        );
        const bob = loved
          ? -5 - Math.abs(Math.sin(t * 5)) * 3
          : walking ? -Math.abs(Math.sin(t * 10)) * 3 : Math.sin(t * 2.3) * 1.2;
        const rotation = punched
          ? (remote.state === this.states.PUNCHED_LEFT ? -1 : 1) *
            (0.28 + Math.sin(t * 36) * 0.09)
          : airborne
          ? Math.atan2(remote.vy, Math.abs(remote.vx || 1)) * 0.25 * remote.direction
          : 0;
        const renderedRotation = remote.publicRotation === null
          ? rotation
          : remote.publicRotation;
        const scenePresentation = remote.presentationMode === 'scene';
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
          rotation: renderedRotation + hitScale * 0.12,
          scaleX: sceneScaleX * (1 + hitScale * 0.14),
          scaleY: sceneScaleY * (1 - hitScale * 0.16),
          opacity: 0.9 * remote.opacity,
          shadow: {
            color: 'rgba(0, 0, 0, 0.25)',
            blur: 7,
            offsetY: 5
          },
          accessory: scenePresentation
            ? (context) => this.drawSceneAccessory(context, remote)
            : null
        });
        scene.root.render(ctx);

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

  return { PetCanvasRenderer };
});
