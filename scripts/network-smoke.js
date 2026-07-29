const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PetNetworkManager } = require('../src/network-manager');

function identity(name) {
  return {
    userId: randomUUID(),
    petId: randomUUID(),
    displayName: name
  };
}

function snapshot(sequence, x, state = 'idle') {
  return {
    petId: 'local',
    ownerId: 'local',
    seq: sequence,
    state,
    direction: 1,
    space: {
      displayIndex: 0,
      displayRole: 'primary',
      u: x,
      v: 0.5,
      velocityU: 0,
      velocityV: 0
    }
  };
}

function pose(sequence, x) {
  return {
    petId: 'local',
    ownerId: 'local',
    seq: sequence,
    sceneId: 'ski-adventure',
    sessionId: 'pose-smoke',
    state: 'playing',
    scenePose: 'ski-jump-rise',
    basePose: 'move-up',
    transform: {
      rotation: -0.2,
      direction: 1,
      opacity: 1
    },
    sceneSpace: {
      coordinateVersion: 1,
      u: x,
      v: 0.35,
      velocityU: 0,
      velocityV: -0.4
    },
    space: {
      coordinateVersion: 2,
      displayIndex: 0,
      displayRole: 'primary',
      u: 0.2,
      v: 0.35,
      velocityU: 0,
      velocityV: -0.4
    }
  };
}

function waitFor(register, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network smoke test timed out')), timeoutMs);
    register((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

async function main() {
  const asset = {
    hash: 'test-asset',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    profile: {
      formatVersion: 3,
      id: 'test-pet',
      name: 'Test Pet',
      sprite: {
        cellWidth: 192,
        cellHeight: 208,
        columns: 8,
        anchor: { x: 0.5, y: 0.9 }
      },
      defaultAnimation: 'idle',
      animations: {
        idle: { row: 0, frames: [0], fps: 4, playback: 'loop' },
        'move-right': { row: 1, frames: [0, 1], fps: 10, playback: 'loop' },
        'move-up': { row: 3, frames: [0], fps: 10, playback: 'loop' }
      }
    }
  };
  const alpha = new PetNetworkManager({ identity: identity('Alpha'), asset });
  const beta = new PetNetworkManager({ identity: identity('Beta'), asset });
  const poseOnlyHost = new PetNetworkManager({
    identity: identity('PoseOnlyHost'),
    asset
  });
  const lateClient = new PetNetworkManager({
    identity: identity('LateClient'),
    asset
  });

  try {
    beta.updateLocalPet(snapshot(1, 0.7));
    await beta.startServer(0);

    const betaSeenByAlpha = waitFor((done) => {
      alpha.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === beta.identity.petId) done(pet);
      });
    });
    alpha.connect(`ws://127.0.0.1:${beta.serverPort}`);
    const initialBeta = await betaSeenByAlpha;
    assert.equal(initialBeta.asset.hash, asset.hash);
    assert.equal(initialBeta.asset.profile.name, 'Test Pet');
    assert.equal(initialBeta.asset.profile.defaultAnimation, 'idle');
    assert.ok(initialBeta.asset.profile.animations['move-up']);
    assert.equal('launcher' in initialBeta.asset.profile, false);
    assert.equal(initialBeta.assetHash, asset.hash);

    const alphaSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId) done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(1, 0.3, 'sling-ready'));
    const receivedAlpha = await alphaSeenByBeta;
    assert.equal(receivedAlpha.ownerId, alpha.identity.userId);
    assert.equal(receivedAlpha.state, 'sling-ready');
    assert.equal('slingSpace' in receivedAlpha, false);
    assert.equal(receivedAlpha.assetHash, asset.hash);
    assert.equal(beta.status().remotePetCount, 1);

    const alphaUpdateSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.seq === 2) done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(2, 0.42));
    const updatedAlpha = await alphaUpdateSeenByBeta;
    assert.equal(updatedAlpha.space.u, 0.42);
    assert.equal(updatedAlpha.assetHash, asset.hash);
    assert.equal(updatedAlpha.asset, undefined);

    const changedAssetSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.asset?.hash === 'changed-asset') done(pet);
      });
    });
    assert.equal(alpha.setAsset({
      hash: 'changed-asset',
      dataUrl: asset.dataUrl,
      profile: {
        ...asset.profile,
        name: 'Changed Pet'
      }
    }), true);
    assert.equal((await changedAssetSeenByBeta).asset.profile.name, 'Changed Pet');

    const interactionSeenByBeta = waitFor((done) => {
      beta.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId) done(event);
      });
    });
    alpha.sendInteraction(beta.identity.petId, 'heart');
    assert.equal((await interactionSeenByBeta).action, 'heart');

    const gameEventSeenByBeta = waitFor((done) => {
      beta.on('game-event', (event) => {
        if (event.sessionId === 'runner-smoke') done(event);
      });
    });
    assert.equal(alpha.sendGameEvent({
      gameId: 'runner',
      sessionId: 'runner-smoke',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 71642 }
    }), true);
    const gameEvent = await gameEventSeenByBeta;
    assert.equal(gameEvent.gameId, 'runner');
    assert.equal(gameEvent.payload.seed, 71642);

    const poseSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-pose', (remotePose) => {
        if (remotePose.sessionId === 'pose-smoke') done(remotePose);
      });
    });
    assert.equal(alpha.updateLocalPose(pose(3, 0.44)), true);
    const receivedPose = await poseSeenByBeta;
    assert.equal(receivedPose.scenePose, 'ski-jump-rise');
    assert.equal(receivedPose.basePose, 'move-up');
    assert.equal(receivedPose.state, 'playing');
    assert.equal(receivedPose.space.u, 0.2);
    assert.equal(receivedPose.sceneSpace.u, 0.44);
    assert.equal(receivedPose.sceneSpace.v, 0.35);
    assert.equal(receivedPose.asset, undefined);
    assert.equal(receivedPose.assetHash, 'changed-asset');

    assert.equal(alpha.status().remotePetCount, 1);
    assert.equal(beta.status().inboundCount, 1);

    assert.equal(poseOnlyHost.updateLocalPose(pose(1, 0.2)), true);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'ski-adventure',
      sessionId: 'late-session',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 20260729 }
    }), true);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'runner',
      sessionId: 'late-runner-session',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 71642 }
    }), true);
    await poseOnlyHost.startServer(0);
    const latePoseSeen = waitFor((done) => {
      lateClient.on('remote-pet-pose', (remotePose) => {
        if (remotePose.petId === poseOnlyHost.identity.petId) done(remotePose);
      });
    });
    const lateSessionSeen = waitFor((done) => {
      lateClient.on('game-event', (event) => {
        if (event.sessionId === 'late-session') done(event);
      });
    });
    const lateRunnerSessionSeen = waitFor((done) => {
      lateClient.on('game-event', (event) => {
        if (event.sessionId === 'late-runner-session') done(event);
      });
    });
    lateClient.connect(`ws://127.0.0.1:${poseOnlyHost.serverPort}`);
    const latePose = await latePoseSeen;
    const lateSession = await lateSessionSeen;
    const lateRunnerSession = await lateRunnerSessionSeen;
    assert.equal(latePose.asset.hash, asset.hash);
    assert.equal(latePose.assetHash, asset.hash);
    assert.ok(latePose.asset.profile.animations['move-up']);
    assert.equal(lateSession.kind, 'session.start');
    assert.equal(lateSession.payload.seed, 20260729);
    assert.equal(lateRunnerSession.kind, 'session.start');
    assert.equal(lateRunnerSession.payload.seed, 71642);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'ski-adventure',
      sessionId: 'late-session',
      seq: 2,
      kind: 'session.end',
      payload: { reason: 'smoke-complete' }
    }), true);
    assert.equal(poseOnlyHost.activeGameSessions.size, 1);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'runner',
      sessionId: 'late-runner-session',
      seq: 2,
      kind: 'session.end',
      payload: { reason: 'smoke-complete' }
    }), true);
    assert.equal(poseOnlyHost.activeGameSessions.size, 0);

    process.stdout.write('network smoke test passed\n');
  } finally {
    await Promise.all([
      alpha.shutdown(),
      beta.shutdown(),
      poseOnlyHost.shutdown(),
      lateClient.shutdown()
    ]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
