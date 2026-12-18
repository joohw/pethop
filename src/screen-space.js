(function exposeScreenSpace(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetScreenSpace = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

  function alignDesktopBoundsToViewport(desktop, viewport) {
    const offsetX = desktop.x - viewport.x;
    const offsetY = desktop.y - viewport.y;
    const shiftRect = (rect) => ({
      ...rect,
      x: rect.x + offsetX,
      y: rect.y + offsetY
    });
    return {
      ...desktop,
      x: viewport.x,
      y: viewport.y,
      width: viewport.width,
      height: viewport.height,
      primary: shiftRect(desktop.primary),
      displays: desktop.displays.map((display) => ({
        ...shiftRect(display),
        workArea: shiftRect(display.workArea),
        ...(display.movementArea
          ? { movementArea: shiftRect(display.movementArea) }
          : {})
      }))
    };
  }

  function movementBounds(display) {
    return display.movementArea || display;
  }

  function systemBarMovementBounds(display, platform, avoidSystemBars) {
    if (!avoidSystemBars || !display?.workArea) return display;
    if (platform === 'win32') return { ...display.workArea };
    if (platform === 'darwin') {
      const menuBarHeight = Math.max(
        0,
        Math.min(display.height, display.workArea.y - display.y)
      );
      return {
        x: display.x,
        y: display.y + menuBarHeight,
        width: display.width,
        height: Math.max(0, display.height - menuBarHeight)
      };
    }
    return display;
  }

  function mergeColliders(colliders, fallback = null) {
    const valid = colliders.filter((collider) =>
      collider &&
      Number.isFinite(collider.radiusX) &&
      Number.isFinite(collider.radiusY) &&
      Number.isFinite(collider.offsetX) &&
      Number.isFinite(collider.offsetY)
    );
    if (!valid.length) return fallback;
    const left = Math.min(...valid.map((value) => value.offsetX - value.radiusX));
    const right = Math.max(...valid.map((value) => value.offsetX + value.radiusX));
    const top = Math.min(...valid.map((value) => value.offsetY - value.radiusY));
    const bottom = Math.max(...valid.map((value) => value.offsetY + value.radiusY));
    return {
      radiusX: (right - left) / 2,
      radiusY: (bottom - top) / 2,
      offsetX: (left + right) / 2,
      offsetY: (top + bottom) / 2
    };
  }

  function travelBounds(display, collider, fallbackRadius = 0) {
    const movement = movementBounds(display);
    const radiusX = Math.max(0, Number(collider?.radiusX) || fallbackRadius);
    const radiusY = Math.max(0, Number(collider?.radiusY) || fallbackRadius);
    const offsetX = Number(collider?.offsetX) || 0;
    const offsetY = Number(collider?.offsetY) || 0;
    return {
      minX: movement.x + radiusX - offsetX,
      minY: movement.y + radiusY - offsetY,
      width: Math.max(1, movement.width - radiusX * 2),
      height: Math.max(1, movement.height - radiusY * 2)
    };
  }

  function pointToRelative(point, display, collider, fallbackRadius = 0) {
    const travel = travelBounds(display, collider, fallbackRadius);
    return {
      u: clamp01((point.x - travel.minX) / travel.width),
      v: clamp01((point.y - travel.minY) / travel.height)
    };
  }

  function relativeToPoint(relative, display, collider, fallbackRadius = 0) {
    const travel = travelBounds(display, collider, fallbackRadius);
    return {
      x: travel.minX + clamp01(relative.u) * travel.width,
      y: travel.minY + clamp01(relative.v) * travel.height
    };
  }

  function relativeAfterPointerDelta(relative, delta, display, collider, fallbackRadius = 0) {
    const travel = travelBounds(display, collider, fallbackRadius);
    return {
      u: clamp01(Number(relative?.u) + (Number(delta?.x) || 0) / travel.width),
      v: clamp01(Number(relative?.v) + (Number(delta?.y) || 0) / travel.height)
    };
  }

  function mapNetworkSpace(space, display, collider, fallbackRadius = 0) {
    const travel = travelBounds(display, collider, fallbackRadius);
    const u = clamp01(space.u);
    const v = clamp01(space.v);
    const rawX = travel.minX + u * travel.width;
    const rawY = travel.minY + v * travel.height;
    return {
      x: Math.max(travel.minX, Math.min(travel.minX + travel.width, rawX)),
      y: Math.max(travel.minY, Math.min(travel.minY + travel.height, rawY)),
      vx: (Number(space.velocityU) || 0) * travel.width,
      vy: (Number(space.velocityV) || 0) * travel.height
    };
  }

  return {
    alignDesktopBoundsToViewport,
    mapNetworkSpace,
    mergeColliders,
    movementBounds,
    pointToRelative,
    relativeAfterPointerDelta,
    relativeToPoint,
    systemBarMovementBounds,
    travelBounds
  };
});
