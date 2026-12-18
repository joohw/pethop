(function exposeSceneWorld(root, factory) {
  const screenSpace = typeof module === 'object' && module.exports
    ? require('../../screen-space')
    : root?.PetScreenSpace;
  const api = factory(screenSpace);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSceneWorld = api;
})(typeof window !== 'undefined' ? window : globalThis, (screenSpace) => {
  'use strict';

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  /**
   * World owns the physical/simulation environment: display topology and the
   * coordinate mapping between display-local descriptors and scene positions.
   * It does not own characters, rules, lifecycle, networking, or rendering.
   */
  class World {
    constructor(topology = null) {
      if (!screenSpace?.mapNetworkSpace) {
        throw new Error('Scene world requires PetScreenSpace');
      }
      this.topology = null;
      if (topology) this.update(topology);
    }

    update(topology) {
      if (!topology || typeof topology !== 'object') return false;
      this.topology = { ...topology };
      return true;
    }

    get x() {
      return finiteNumber(this.topology?.x);
    }

    get y() {
      return finiteNumber(this.topology?.y);
    }

    get width() {
      return Math.max(0, finiteNumber(this.topology?.width));
    }

    get height() {
      return Math.max(0, finiteNumber(this.topology?.height));
    }

    get bounds() {
      return { x: this.x, y: this.y, width: this.width, height: this.height };
    }

    get selectedDisplayId() {
      return this.topology?.selectedDisplayId ?? null;
    }

    get developmentMode() {
      return this.topology?.developmentMode === true;
    }

    get displays() {
      if (Array.isArray(this.topology?.displays) && this.topology.displays.length) {
        return this.topology.displays;
      }
      const primary = this.topology?.primary || {
        x: 0,
        y: 0,
        width: this.width,
        height: this.height
      };
      return [{
        index: 0,
        role: 'primary',
        x: finiteNumber(primary.x),
        y: finiteNumber(primary.y),
        width: Math.max(0, finiteNumber(primary.width)),
        height: Math.max(0, finiteNumber(primary.height)),
        scaleFactor: 1
      }];
    }

    displayAtPoint(x, y) {
      const displays = this.displays;
      return displays.find((display) =>
        x >= display.x && x < display.x + display.width &&
        y >= display.y && y < display.y + display.height
      ) || displays[0];
    }

    selectedDisplay(selectedDisplayId = this.selectedDisplayId) {
      const displays = this.displays;
      return displays.find((display) =>
        String(display.id) === String(selectedDisplayId)
      ) || displays.find((display) => display.role === 'primary') || displays[0];
    }

    displayForRemote(remote) {
      return this.displays.find((display) =>
        String(display.id) === String(remote?.targetDisplayId)
      ) || this.selectedDisplay();
    }

    travelBounds(display, collider, fallbackRadius = 0) {
      return screenSpace.travelBounds(display, collider, fallbackRadius);
    }

    relativeToPoint(relative, display, collider, fallbackRadius = 0) {
      return screenSpace.relativeToPoint(relative, display, collider, fallbackRadius);
    }

    mapToDisplay(space, display, collider, fallbackRadius = 0) {
      return screenSpace.mapNetworkSpace(space, display, collider, fallbackRadius);
    }

    pointToRelative(point, display, collider, fallbackRadius = 0) {
      return screenSpace.pointToRelative(point, display, collider, fallbackRadius);
    }

    encodeDisplaySpace({
      x,
      y,
      vx = 0,
      vy = 0,
      display,
      collider,
      fallbackRadius = 0
    }) {
      const travel = this.travelBounds(display, collider, fallbackRadius);
      return {
        displayIndex: display.index,
        displayRole: display.role,
        displayWidth: display.width,
        displayHeight: display.height,
        petWidth: finiteNumber(collider?.radiusX) * 2,
        petHeight: finiteNumber(collider?.radiusY) * 2,
        u: Math.max(0, Math.min(1, (finiteNumber(x) - travel.minX) / travel.width)),
        v: Math.max(0, Math.min(1, (finiteNumber(y) - travel.minY) / travel.height)),
        velocityU: finiteNumber(vx) / travel.width,
        velocityV: finiteNumber(vy) / travel.height
      };
    }

    decodeDisplaySpace(space, targetDisplayId = null, collider = null, fallbackRadius = 0) {
      const available = this.displays;
      let display = targetDisplayId === null || targetDisplayId === undefined
        ? null
        : available.find((candidate) => String(candidate.id) === String(targetDisplayId));
      if (!display) {
        display = available.find((candidate) =>
          candidate.role === space.displayRole && candidate.index === space.displayIndex
        );
      }
      if (!display && space.displayRole === 'primary') {
        display = available.find((candidate) => candidate.role === 'primary');
      }
      if (!display) {
        const secondary = available.filter((candidate) => candidate.role === 'secondary');
        display = secondary[Math.min(Number(space.displayIndex) || 0, secondary.length - 1)] ||
          available.find((candidate) => candidate.role === 'primary') ||
          available[0];
      }
      return this.mapToDisplay(space, display, collider, fallbackRadius);
    }
  }

  return { World };
});
