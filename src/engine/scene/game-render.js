(function exposeGameRender(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetGameRender = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  function drawSceneActor(ctx, {
    entity,
    image,
    rotation = 0,
    offsetY = 0,
    opacity = 1,
    transform,
    beforeImage,
    imageTransform
  }) {
    if (!entity) return false;
    ctx.save();
    ctx.translate(
      entity.x + entity.width / 2,
      entity.y + entity.height / 2 + offsetY
    );
    if (rotation) ctx.rotate(rotation);
    transform?.(ctx, entity);
    const currentOpacity = Number(ctx.globalAlpha);
    ctx.globalAlpha = (Number.isFinite(currentOpacity) ? currentOpacity : 1) *
      Math.max(0, Math.min(1, Number(opacity) || 0));
    beforeImage?.(ctx, entity);
    ctx.imageSmoothingEnabled = false;
    if (image?.naturalWidth || image?.width) {
      ctx.save();
      imageTransform?.(ctx, entity);
      ctx.drawImage(
        image,
        -entity.width / 2,
        -entity.height / 2,
        entity.width,
        entity.height
      );
      ctx.restore();
    }
    ctx.restore();
    return true;
  }

  function drawGameHud(ctx, area, {
    width,
    height,
    background,
    color,
    title,
    message
  }) {
    const x = area.x + 18;
    const y = area.y + 18;
    ctx.fillStyle = background;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = color;
    ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
    ctx.fillText(title, area.x + 32, area.y + 48);
    ctx.font = '13px "Microsoft YaHei UI", sans-serif';
    ctx.fillText(message, area.x + 32, area.y + 72);
  }

  function drawTransientFeedback(ctx, particles, texts, {
    minRadiusScale = 0.6
  } = {}) {
    for (const particle of particles || []) {
      const ratio = 1 - particle.age / particle.life;
      ctx.globalAlpha = Math.max(0, ratio);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(
        particle.x,
        particle.y,
        particle.radius * (minRadiusScale + ratio * (1 - minRadiusScale)),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.font = 'bold 18px "Microsoft YaHei UI", sans-serif';
    ctx.textAlign = 'center';
    for (const item of texts || []) {
      const ratio = 1 - item.age / item.life;
      ctx.globalAlpha = Math.max(0, ratio);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, item.x, item.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'start';
  }

  return { drawGameHud, drawSceneActor, drawTransientFeedback };
});
