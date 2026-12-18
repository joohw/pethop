(function () {
  'use strict';

  function measureAlphaBounds(pixels, width, height, renderWidth, renderHeight, padding) {
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] <= 8) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < left || bottom < top) return null;

    const scaleX = renderWidth / width;
    const scaleY = renderHeight / height;
    return {
      radiusX: Math.min(
        renderWidth / 2,
        (right - left + 1) * scaleX / 2 + padding
      ),
      radiusY: Math.min(
        renderHeight / 2,
        (bottom - top + 1) * scaleY / 2 + padding
      ),
      offsetX: ((left + right + 1) / 2 - width / 2) * scaleX,
      offsetY: ((top + bottom + 1) / 2 - height / 2) * scaleY
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = { measureAlphaBounds };
  else window.PetSpriteCollider = { measureAlphaBounds };
})();
