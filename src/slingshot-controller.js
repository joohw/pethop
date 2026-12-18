'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createSlingshotController = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createSlingshotController({
  pet, fsm, State, physics, launchAnchorPoint, coordinates, showHint,
  resetDesktopInteractionMode, cancelPointer, resetSettleTime
}) {
  let slingshotActive = false;
  let slingshotLaunched = false;

  function beginRemotePull(space) {
    slingshotActive = true;
    slingshotLaunched = false;
    coordinates.movePointToDisplay(launchAnchorPoint, space, coordinates.selectedDisplay());
  }

  function deactivate() {
    slingshotActive = false;
    slingshotLaunched = false;
  }

  function advanceFlight(canvasPhysics, dt) {
    const result = physics.advanceSlingshotFlight(canvasPhysics, pet, dt);
    if (result.stopped) finishSlingshotFlight();
    return result;
  }

  const { clampPetToSelectedDisplay } = coordinates;

  function launchAnchor() {
    return { x: launchAnchorPoint.x, y: launchAnchorPoint.y };
  }

  function resetSlingshot(showHelp = true) {
    clampPetToSelectedDisplay();
    launchAnchorPoint.x = pet.x;
    launchAnchorPoint.y = pet.y;
    const anchor = launchAnchor();
    pet.x = anchor.x;
    pet.y = anchor.y;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vx = 0;
    pet.vy = 0;
    pet.rotation = 0;
    pet.flightAge = 0;
    resetSettleTime();
    fsm.transition(State.SLING_READY, 'reset');
    if (showHelp) {
      showHint('弹弓：向后拖动宠物瞄准 · 松开发射 · Esc 取消', 5200);
    }
  }

  function startDefaultSlingshot() {
    slingshotActive = true;
    slingshotLaunched = false;
    resetSlingshot(true);
  }

  function cancelSlingshot(reason = 'slingshot-cancel') {
    if (!slingshotActive) return;
    cancelPointer();
    deactivate();
    pet.vx = 0;
    pet.vy = 0;
    pet.flightAge = 0;
    pet.rotation = 0;
    resetSettleTime();
    fsm.transition(State.IDLE, reason);
    resetDesktopInteractionMode();
  }

  function finishSlingshotFlight() {
    pet.vx = 0;
    pet.vy = 0;
    pet.flightAge = 0;
    pet.rotation = 0;
    resetSettleTime();
    slingshotLaunched = false;
    fsm.transition(State.SLING_MOVING, 'slingshot-walk-return');
  }

  function updateSlingshotReturn(dt) {
    const anchor = launchAnchor();
    const dx = anchor.x - pet.x;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.rotation = 0;
    const result = physics.advanceSlingshotReturn(
      pet,
      anchor,
      dt
    );
    if (result.complete) {
      slingshotActive = false;
      fsm.transition(State.IDLE, 'slingshot-walk-returned');
      resetDesktopInteractionMode();
      return;
    }
    if (Math.abs(dx) >= 0.5) pet.direction = dx < 0 ? -1 : 1;
  }

  function launch(vx, vy) {
    if (slingshotActive) slingshotLaunched = true;
    pet.vx = vx;
    pet.vy = vy;
    pet.flightAge = 0;
    resetSettleTime();
    fsm.syncAirborne();
  }

  return {
    startDefaultSlingshot, resetSlingshot, cancelSlingshot, beginRemotePull, deactivate,
    launchAnchor, launch, advanceFlight, updateSlingshotReturn,
    get active() { return slingshotActive; },
    get flying() { return slingshotActive && slingshotLaunched; }
  };
});
