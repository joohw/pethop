(function exposeNetworkPrediction(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetNetworkPrediction = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  function evaluateSceneGrabConfirmation({
    preview,
    actor,
    authoritativeTransform,
    tolerance = 0.75
  }) {
    if (!preview?.grabId || !actor) {
      return { confirmed: false, observedByAuthority: Boolean(preview?.authorityObserved) };
    }
    const activeGrabId = actor.state?.sceneGrab?.grabId || null;
    const observedByAuthority = Boolean(
      preview.authorityObserved || activeGrabId === preview.grabId
    );
    if (activeGrabId === preview.grabId || !authoritativeTransform) {
      return { confirmed: false, observedByAuthority };
    }
    const expectedX = Number(preview.point?.x) - Number(preview.anchor?.offsetX);
    const expectedY = Number(preview.point?.y) - Number(preview.anchor?.offsetY);
    const actualX = Number(authoritativeTransform.x);
    const actualY = Number(authoritativeTransform.y);
    const positionMatches = [expectedX, expectedY, actualX, actualY].every(Number.isFinite) &&
      Math.hypot(actualX - expectedX, actualY - expectedY) <= tolerance;
    return {
      confirmed: observedByAuthority || positionMatches,
      observedByAuthority
    };
  }

  return { evaluateSceneGrabConfirmation };
});
