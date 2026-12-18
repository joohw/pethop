'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createDesktopCoordinates = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createDesktopCoordinates({
  world, pet, petCollider, PET_SIZE, movementBounds, shapeFor
}) {
  function displays() {
    return world.displays;
  }

  function selectedDisplay() {
    return world.selectedDisplay();
  }

  function relativePositionInDisplay(point, display, collider = petCollider) {
    return world.pointToRelative(point, display, collider, PET_SIZE / 2);
  }

  function displayForRemote(remote) {
    return world.displayForRemote(remote);
  }

  function movePointToDisplay(point, relativePosition, display, collider = petCollider) {
    Object.assign(point, world.relativeToPoint(relativePosition, display, collider, PET_SIZE / 2));
  }

  function clampPetToSelectedDisplay() {
    const display = selectedDisplay();
    const movement = movementBounds(display);
    const shape = shapeFor(pet);
    const minX = movement.x + shape.radiusX;
    const maxX = movement.x + movement.width - shape.radiusX;
    const minY = movement.y + shape.radiusY;
    const maxY = movement.y + movement.height - shape.radiusY;
    const targetX = Math.max(minX, Math.min(maxX, shape.x));
    const targetY = Math.max(minY, Math.min(maxY, shape.y));
    pet.x += targetX - shape.x;
    pet.y += targetY - shape.y;
  }

  function travelBounds(display, collider) {
    return world.travelBounds(display, collider, PET_SIZE / 2);
  }

  function pointToNetworkSpace(x, y, vx, vy) {
    // Local pets are owned by the selected display. Do not infer the display
    // from virtual-desktop coordinates: gaps and macOS display origins can
    // otherwise select a different screen.
    return world.encodeDisplaySpace({
      x,
      y,
      vx,
      vy,
      display: selectedDisplay(),
      collider: petCollider,
      fallbackRadius: PET_SIZE / 2
    });
  }

  function mapNetworkSpaceToDisplay(space, display, collider) {
    return world.mapToDisplay(space, display, collider, PET_SIZE / 2);
  }

  function networkSpaceToPoint(space, targetDisplayId = null, collider = petCollider) {
    return world.decodeDisplaySpace(space, targetDisplayId, collider, PET_SIZE / 2);
  }

  function targetForRemote(remote) {
    return networkSpaceToPoint(
      remote.space,
      remote.targetDisplayId,
      remote.collider
    );
  }

  function runCoordinateMappingSelfTest() {
    const sourceDisplay = { x: 0, y: 0, width: 1440, height: 900 };
    const targetDisplay = { x: 0, y: 0, width: 1920, height: 1080 };
    const collider = { radiusX: 38, radiusY: 42, offsetX: 3, offsetY: -2 };
    const sourceTravel = travelBounds(sourceDisplay, collider);
    const targetTravel = travelBounds(targetDisplay, collider);
    const mapped = mapNetworkSpaceToDisplay({
      u: 1,
      v: 1,
      velocityU: 0.25,
      velocityV: -0.5
    }, targetDisplay, collider);
    return sourceTravel.width === sourceDisplay.width - collider.radiusX * 2 &&
      sourceTravel.height === sourceDisplay.height - collider.radiusY * 2 &&
      Math.abs(mapped.x - (targetTravel.minX + targetTravel.width)) < 0.001 &&
      Math.abs(mapped.y - (targetTravel.minY + targetTravel.height)) < 0.001 &&
      Math.abs(mapped.vx - targetTravel.width * 0.25) < 0.001 &&
      Math.abs(mapped.vy + targetTravel.height * 0.5) < 0.001;
  }

  return {
    selectedDisplay, displays, displayForRemote, targetForRemote, clampPetToSelectedDisplay,
    relativePositionInDisplay, movePointToDisplay, mapNetworkSpaceToDisplay,
    networkSpaceToPoint, pointToNetworkSpace, runCoordinateMappingSelfTest
  };
});
