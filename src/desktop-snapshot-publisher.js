'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createDesktopSnapshotPublisher = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createDesktopSnapshotPublisher({
  pet, petCollider, motion, world, coordinates, publishSnapshot, desktopPublishScheduler
}) {
  const { selectedDisplay, displays, pointToNetworkSpace } = coordinates;
  const { fsm, interactions } = motion;
  let networkSequence = 0;
  let networkTopology = null;
  let networkTopologyDirty = true;
  function publishNetworkSnapshot(now) {
    const { pendingRemoteGrabSpace } = interactions;
    const display = selectedDisplay();
    const space = pendingRemoteGrabSpace
      ? {
          displayIndex: display.index,
          displayRole: display.role,
          displayWidth: display.width,
          displayHeight: display.height,
          petWidth: petCollider.radiusX * 2,
          petHeight: petCollider.radiusY * 2,
          u: pendingRemoteGrabSpace.u,
          v: pendingRemoteGrabSpace.v,
          velocityU: 0,
          velocityV: 0
        }
      : pointToNetworkSpace(pet.x, pet.y, pet.vx, pet.vy);
    let topologyChanged = false;
    if (networkTopologyDirty || !networkTopology) {
      networkTopology = {
        virtualWidth: world.width,
        virtualHeight: world.height,
        displays: displays().map((display) => ({
          index: display.index,
          role: display.role,
          width: display.width,
          height: display.height,
          scaleFactor: display.scaleFactor
        }))
      };
      topologyChanged = desktopPublishScheduler.observeTopology(networkTopology);
      networkTopologyDirty = false;
    }
    if (!desktopPublishScheduler.shouldPublish({
      now,
      state: fsm.state,
      force: topologyChanged,
      signature: {
        state: fsm.state,
        direction: pet.direction,
        rotation: pet.rotation,
        u: space.u,
        v: space.v,
        velocityU: space.velocityU,
        velocityV: space.velocityV
      }
    })) return;
    publishSnapshot({
      petId: 'local',
      ownerId: 'local',
      seq: ++networkSequence,
      sentAt: Date.now(),
      state: fsm.state,
      stateAgeMs: Math.round(fsm.age * 1000),
      direction: pet.direction,
      rotation: pet.rotation,
      space,
      ...(topologyChanged ? { topology: networkTopology } : {})
    });
    interactions.markGrabPublished();
  }

  return {
    publishNetworkSnapshot,
    invalidateTopology() { networkTopologyDirty = true; }
  };
});
