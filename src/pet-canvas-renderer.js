(function universalPetCanvasRenderer(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCanvasRenderer = api;
})(typeof window !== 'undefined' ? window : globalThis, function createPetCanvasRendererApi() {
  'use strict';

  class PetCanvasRenderer {
    constructor({
      context,
      petSize,
      states,
      stateLabels,
      airborneStates,
      frameFromAnimation,
      basePoseForState,
      getActiveScene,
      isSameSceneSession,
      sceneLabelForId = () => null
    }) {
      this.context = context;
      this.petSize = petSize;
      this.states = states;
      this.stateLabels = stateLabels;
      this.airborneStates = airborneStates;
      this.frameFromAnimation = frameFromAnimation;
      this.basePoseForState = basePoseForState;
      this.getActiveScene = getActiveScene;
      this.isSameSceneSession = isSameSceneSession;
      this.sceneLabelForId = sceneLabelForId;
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

    drawLocalDisplayName(displayName, x, y, renderHeight = this.petSize) {
      return this.drawBadge(displayName, x, y - renderHeight / 2 - 15, {
        background: 'rgba(84, 48, 18, 0.88)',
        foreground: '#fff1d5'
      });
    }

    drawLocalUpdatePrompt(latestVersion, x, y, renderHeight = this.petSize) {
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
      // Keep the whole stroke inside the transparent window. In particular,
      // macOS clips pixels that touch the lower WindowServer boundary even
      // when the stroke's center line is technically inside the canvas.
      const inset = lineWidth;
      const left = Math.max(display.x, 0);
      const top = Math.max(display.y, 0);
      const right = Math.min(
        display.x + display.width,
        Number(viewport?.width) || display.x + display.width
      );
      const bottom = Math.min(
        display.y + display.height,
        Number(viewport?.height) || display.y + display.height
      );
      if (right <= left || bottom <= top) return false;
      const ctx = this.context;
      ctx.save();
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = lineWidth;
      ctx.setLineDash([]);
      ctx.strokeRect(
        left + inset,
        top + inset,
        Math.max(0, right - left - inset * 2),
        Math.max(0, bottom - top - inset * 2)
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
      ctx.fillStyle = 'rgba(0, 229, 255, 0.1)';
      ctx.fill();
      ctx.strokeStyle = '#00e5ff';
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
      ctx.fillStyle = 'rgba(0, 229, 255, 0.1)';
      ctx.fill();
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
      return true;
    }

    drawLocalPet({ image, pet, pose, displayName, showName }) {
      if (!(image?.naturalWidth || image?.width)) return false;
      const ctx = this.context;
      ctx.save();
      ctx.translate(pet.x, pet.y + pose.bob);
      ctx.rotate(pose.rotation);
      ctx.scale(pose.flip ? -pose.sx : pose.sx, pose.sy);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 5;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        image,
        -this.petSize / 2,
        -this.petSize / 2,
        this.petSize,
        this.petSize
      );
      ctx.restore();
      if (showName) this.drawLocalDisplayName(displayName, pet.x, pet.y + pose.bob);
      return true;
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
          : walking ? Math.sin(t * 10) * 0.06 * remote.direction : 0;
        const renderedRotation = remote.publicRotation === null
          ? rotation
          : remote.publicRotation;
        const scenePresentation = remote.presentationMode === 'scene';
        const renderWidth = scenePresentation ? remote.renderWidth : this.petSize;
        const renderHeight = scenePresentation ? remote.renderHeight : this.petSize;
        if (!renderWidth || !renderHeight) continue;

        ctx.save();
        ctx.translate(remote.x, remote.y + bob);
        ctx.rotate(renderedRotation + hitScale * 0.12);
        ctx.scale(1 + hitScale * 0.14, 1 - hitScale * 0.16);
        ctx.globalAlpha = 0.9 * remote.opacity;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
        ctx.shadowBlur = 7;
        ctx.shadowOffsetY = 5;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          image,
          -renderWidth / 2,
          -renderHeight / 2,
          renderWidth,
          renderHeight
        );
        ctx.restore();

        const nameY = remote.y + bob - renderHeight / 2 - 15;
        this.drawBadge(remote.displayName || '远程宠物', remote.x, nameY);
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
