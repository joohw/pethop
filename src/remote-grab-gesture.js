'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createRemoteGrabGesture = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createRemoteGrabGesture({
  remoteCharacters, petCollider, previousPointer, screenSpace, displayForRemote,
  relativePositionInDisplay, targetForRemote, isDesktop, sendInteraction, newId,
  onStart, onFinish, traceRemoteGrab, PET_SIZE, MAX_PULL, REMOTE_SLINGSHOT_MAX_DURATION_MS
}) {
  const REMOTE_GRAB_SEND_INTERVAL_MS = 50;
  let remoteGrabGesture = null;
  let remoteGrabTimer = null;
  let remoteGrabChangeTimer = null;
  let releasedRemoteGrabPreview = null;
  function remoteGrabAnchorSpace(remote, anchorX, anchorY) {
    // The wire point is always the sprite anchor. The merged collider only
    // defines the legal travel rectangle for that anchor across all poses.
    const collider = remote.collider || petCollider;
    return {
      ...relativePositionInDisplay(
        { x: anchorX, y: anchorY },
        displayForRemote(remote),
        collider
      )
    };
  }

  function previewRemoteGrab() {
    const gesture = remoteGrabGesture || releasedRemoteGrabPreview;
    const remote = gesture && remoteCharacters.get(gesture.targetPetId);
    if (!remote) return;
    const point = screenSpace.relativeToPoint(
      gesture.space,
      displayForRemote(remote),
      remote.collider || petCollider,
      PET_SIZE / 2
    );
    remote.x = point.x;
    remote.y = point.y;
    remote.targetX = point.x;
    remote.targetY = point.y;
  }

  function sendRemoteGrabPhase(phase) {
    const gesture = remoteGrabGesture;
    if (!gesture) return;
    traceRemoteGrab(`initiator-send-${phase}`, {
      targetPetId: gesture.targetPetId,
      space: { u: gesture.space.u, v: gesture.space.v },
      startSpace: gesture.startSpace
        ? { u: gesture.startSpace.u, v: gesture.startSpace.v }
        : null,
      pointerDelta: gesture.startPointer
        ? {
            x: previousPointer.x - gesture.startPointer.x,
            y: previousPointer.y - gesture.startPointer.y
          }
        : null
    });
    sendInteraction(gesture.targetPetId, gesture.action, {
      grabId: gesture.grabId,
      phase,
      space: gesture.space
    });
    gesture.lastSentAt = performance.now();
  }

  function cancelPendingRemoteGrabChange() {
    if (remoteGrabChangeTimer) clearTimeout(remoteGrabChangeTimer);
    remoteGrabChangeTimer = null;
    if (remoteGrabGesture) remoteGrabGesture.changePending = false;
  }

  function flushRemoteGrabChange() {
    remoteGrabChangeTimer = null;
    if (!remoteGrabGesture?.changePending) return false;
    remoteGrabGesture.changePending = false;
    sendRemoteGrabPhase('change');
    return true;
  }

  function queueRemoteGrabChange() {
    const gesture = remoteGrabGesture;
    if (!gesture) return false;
    gesture.changePending = true;
    const remaining = REMOTE_GRAB_SEND_INTERVAL_MS -
      (performance.now() - gesture.lastSentAt);
    if (remaining <= 0) return flushRemoteGrabChange();
    if (!remoteGrabChangeTimer) {
      remoteGrabChangeTimer = setTimeout(flushRemoteGrabChange, remaining);
    }
    return true;
  }

  function finishRemoteGrabGesture() {
    if (!remoteGrabGesture) return false;
    const action = remoteGrabGesture.action;
    const remote = remoteCharacters.get(remoteGrabGesture.targetPetId);
    cancelPendingRemoteGrabChange();
    sendRemoteGrabPhase('stop');
    releasedRemoteGrabPreview = {
      targetPetId: remoteGrabGesture.targetPetId,
      mode: 'desktop',
      action,
      space: remoteGrabGesture.space,
      afterSeq: Number(remote?.seq) || 0
    };
    remoteGrabGesture = null;
    if (remoteGrabTimer) clearTimeout(remoteGrabTimer);
    remoteGrabTimer = null;
    onFinish(action);
    return true;
  }

  function beginRemoteGrab(event, remote, action = 'grab') {
    if (!isDesktop() ||
        remote.presentationMode !== 'desktop') {
      return false;
    }
    const desktopCollider = remote.collider || petCollider;
    const desktopDisplay = displayForRemote(remote);
    const desktopStartSpace = remoteGrabAnchorSpace(remote, remote.x, remote.y);
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;
    remoteGrabGesture = {
      targetPetId: remote.petId,
      action,
      grabId: newId(),
      lastSentAt: 0,
      changePending: false,
      mode: 'desktop',
      space: { ...desktopStartSpace },
      startSpace: { ...desktopStartSpace },
      startPoint: { x: remote.x, y: remote.y },
      startPointer: { x: event.clientX, y: event.clientY },
      display: desktopDisplay,
      collider: desktopCollider
    };
    traceRemoteGrab('initiator-begin', {
      targetPetId: remote.petId,
      pointer: { x: event.clientX, y: event.clientY },
      remotePoint: { x: remote.x, y: remote.y },
      startSpace: { u: desktopStartSpace.u, v: desktopStartSpace.v },
      travel: screenSpace.travelBounds(
        desktopDisplay,
        desktopCollider,
        PET_SIZE / 2
      )
    });
    releasedRemoteGrabPreview = null;
    sendRemoteGrabPhase('start');
    if (action === 'slingshot') {
      remoteGrabTimer = setTimeout(
        finishRemoteGrabGesture,
        REMOTE_SLINGSHOT_MAX_DURATION_MS
      );
    }
    onStart();
    return true;
  }

  function updateRemoteGrabPoint(canvasX, canvasY) {
    if (!remoteGrabGesture) return false;
    const remote = remoteCharacters.get(remoteGrabGesture.targetPetId);
    if (!remote) return false;
    let pointerDelta = {
      x: canvasX - remoteGrabGesture.startPointer.x,
      y: canvasY - remoteGrabGesture.startPointer.y
    };
    if (remoteGrabGesture.action === 'slingshot') {
      const distance = Math.hypot(pointerDelta.x, pointerDelta.y);
      if (distance > MAX_PULL) {
        pointerDelta = {
          x: pointerDelta.x / distance * MAX_PULL,
          y: pointerDelta.y / distance * MAX_PULL
        };
      }
    }
    const relative = screenSpace.relativeAfterPointerDelta(
      remoteGrabGesture.startSpace,
      pointerDelta,
      remoteGrabGesture.display,
      remoteGrabGesture.collider,
      PET_SIZE / 2
    );
    remoteGrabGesture.space = {
      ...relative
    };
    previewRemoteGrab();
    return true;
  }

  function confirmRelease(snapshot, remote) {
    const preview = releasedRemoteGrabPreview;
    const newerThanPreview = preview?.mode !== 'scene' && preview &&
      preview.targetPetId === snapshot.petId &&
      Number(snapshot.seq) > preview.afterSeq;
    const authoritativeRelease = newerThanPreview && (
      preview.action === 'slingshot' || (
        Math.abs(Number(snapshot.space?.u) - preview.space.u) < 0.0001 &&
        Math.abs(Number(snapshot.space?.v) - preview.space.v) < 0.0001
      )
    );
    if (authoritativeRelease) {
      remote.motionSamples = remote.motionSamples.slice(-1);
      const anchor = targetForRemote(remote);
      remote.x = anchor.x;
      remote.y = anchor.y;
      remote.targetX = anchor.x;
      remote.targetY = anchor.y;
      traceRemoteGrab('initiator-confirm-snapshot', {
        petId: snapshot.petId,
        seq: Number(snapshot.seq),
        space: { u: Number(snapshot.space?.u), v: Number(snapshot.space?.v) },
        point: { x: anchor.x, y: anchor.y }
      });
      releasedRemoteGrabPreview = null;
    }
  }

  function forget(petId) {
    if (releasedRemoteGrabPreview?.targetPetId === petId) releasedRemoteGrabPreview = null;
  }

  return {
    beginRemoteGrab, updateRemoteGrabPoint, queueRemoteGrabChange, finishRemoteGrabGesture,
    previewRemoteGrab, confirmRelease, forget,
    dispose() {
      cancelPendingRemoteGrabChange();
      clearTimeout(remoteGrabTimer);
      remoteGrabTimer = null;
      if (remoteGrabGesture) sendRemoteGrabPhase('stop');
      remoteGrabGesture = null;
      releasedRemoteGrabPreview = null;
    },
    get current() { return remoteGrabGesture; }
  };
});
