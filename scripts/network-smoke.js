const { PetRelayServer } = require('../src/network-relay');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const AdmZip = require('adm-zip');
const { PetNetworkClient } = require('../src/network-client');
const { PROTOCOL_VERSION } = require('../src/network-protocol');

assert.equal(PROTOCOL_VERSION, 21);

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
    sceneId: 'test-scene',
    sessionId: 'pose-smoke',
    state: 'playing',
    scenePose: 'test-pose-rise',
    basePose: 'jump',
    transform: {
      x,
      y: 640,
      vx: 420,
      vy: -180,
      rotation: -0.2,
      direction: 1,
      width: 66,
      height: 68,
      scaleX: 1,
      scaleY: 1,
      opacity: 1
    }
  };
}

function authorityActor(manager, sceneTick) {
  return {
    petId: manager.identity.petId,
    ownerId: manager.identity.userId,
    ackClientSeq: 0,
    state: { version: 1, sceneTick, respawnCameraVelocity: 300 },
    pose: {
      scenePose: 'test-pose-ground',
      basePose: 'run',
      transform: pose(1, 3040).transform,
      collider: { radiusX: 24, radiusY: 28, offsetX: 0, offsetY: 2 }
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

function waitUntil(predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const check = () => {
      if (predicate()) {
        resolve();
      } else if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error('network smoke condition timed out'));
      } else {
        setTimeout(check, 10);
      }
    };
    check();
  });
}

async function main() {
  const profile = {
    formatVersion: 4,
    id: 'test-pet',
    name: 'Test Pet',
    defaultAnimation: 'idle',
    states: {
      idle: {
        animation: {
          frames: [{
            image: './states/idle/000.webp',
            collider: { type: 'ellipse', radiusX: 0.34, radiusY: 0.41, offsetX: 0, offsetY: 0.04 }
          }],
          fps: 4,
          playback: 'loop'
        },
        transitions: ['move-right', 'move-up']
      },
      'move-right': {
        animation: {
          frames: [{
            image: './states/move-right/000.webp',
            collider: { type: 'ellipse', radiusX: 0.38, radiusY: 0.36, offsetX: 0, offsetY: 0.08 }
          }],
          fps: 10,
          playback: 'loop'
        },
        transitions: ['idle', 'move-up']
      },
      'move-up': {
        animation: {
          frames: [{
            image: './states/move-up/000.webp',
            collider: {
              type: 'polygon',
              points: [
                { x: -0.28, y: -0.42 },
                { x: 0.28, y: -0.42 },
                { x: 0.36, y: 0.24 },
                { x: 0.2, y: 0.45 },
                { x: -0.2, y: 0.45 },
                { x: -0.36, y: 0.24 }
              ]
            }
          }],
          fps: 10,
          playback: 'loop'
        },
        transitions: ['idle', 'move-right']
      }
    }
  };
  const bundle = new AdmZip();
  bundle.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(profile)));
  for (const stateName of Object.keys(profile.states)) {
    bundle.addFile(`states/${stateName}/000.webp`, Buffer.from(`fake-${stateName}`));
  }
  const asset = {
    hash: 'test-asset',
    mimeType: 'application/zip',
    dataUrl: `data:application/zip;base64,${bundle.toBuffer().toString('base64')}`,
    profile
  };
  const alpha = new PetNetworkClient({ identity: identity('Alpha'), asset });
  const beta = new PetNetworkClient({ relayServer: new PetRelayServer(), identity: identity('Beta'), asset });
  const observer = new PetNetworkClient({ identity: identity('Observer'), asset });
  const poseOnlyHost = new PetNetworkClient({
    relayServer: new PetRelayServer(),
    identity: identity('PoseOnlyHost'),
    asset
  });
  const lateClient = new PetNetworkClient({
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
    alpha.connect(`ws://127.0.0.1:${beta.serverPort}`, {
      peerUserId: beta.identity.userId,
      gameServer: true
    });
    const initialBeta = await betaSeenByAlpha;
    assert.equal(initialBeta.asset.hash, asset.hash);
    assert.equal(initialBeta.asset.profile.name, 'Test Pet');
    assert.equal(initialBeta.asset.profile.defaultAnimation, 'idle');
    assert.deepEqual(
      initialBeta.asset.profile.states['move-up'].animation.frames,
      profile.states['move-up'].animation.frames
    );
    assert.equal(
      initialBeta.asset.profile.states['move-up'].animation.frames[0].collider.type,
      'polygon'
    );
    assert.equal('collider' in initialBeta.asset.profile.states['move-up'], false);
    assert.equal('launcher' in initialBeta.asset.profile, false);
    assert.equal(initialBeta.assetHash, asset.hash);

    const betaSeenByObserver = waitFor((done) => {
      observer.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === beta.identity.petId) done(pet);
      });
    });
    observer.connect(`ws://127.0.0.1:${beta.serverPort}`, {
      peerUserId: beta.identity.userId,
      gameServer: true
    });
    assert.equal((await betaSeenByObserver).petId, beta.identity.petId);
    await waitUntil(() => beta.status().inboundCount === 2);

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
        if (
          pet.petId === alpha.identity.petId &&
          Number(pet.seq) > Number(receivedAlpha.seq)
        ) {
          done(pet);
        }
      });
    });
    alpha.updateLocalPet(snapshot(2, 0.42));
    const updatedAlpha = await alphaUpdateSeenByBeta;
    assert.equal(updatedAlpha.space.u, 0.42);
    assert.equal(updatedAlpha.assetHash, asset.hash);
    assert.equal(updatedAlpha.asset, undefined);

    const ownDragSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.state === 'drag-hold') done(pet);
      });
    });
    const ownDragSeenByObserver = waitFor((done) => {
      observer.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.state === 'drag-hold') done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(3, 0.51, 'drag-hold'));
    assert.equal((await ownDragSeenByBeta).space.u, 0.51);
    assert.equal((await ownDragSeenByObserver).space.u, 0.51);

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

    const grabId = randomUUID();
    const grabSeenByBeta = waitFor((done) => {
      beta.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'grab' && event.phase === 'start') done(event);
      });
    });
    const grabSeenByObserver = waitFor((done) => {
      observer.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'grab' && event.phase === 'start') done(event);
      });
    });
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'grab', {
      grabId,
      phase: 'start',
      space: { u: 0.88, v: 0.91 }
    }), true);
    const grabEvent = await grabSeenByBeta;
    assert.equal((await grabSeenByObserver).grabId, grabId);
    assert.equal(grabEvent.action, 'grab');
    assert.equal(grabEvent.space.u, 0.88);
    const remoteDragSeenByObserver = waitFor((done) => {
      observer.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === beta.identity.petId && pet.state === 'drag-hold') done(pet);
      });
    });
    beta.updateLocalPet(snapshot(2, 0.88, 'drag-hold'));
    assert.equal((await remoteDragSeenByObserver).space.u, 0.88);
    const grabStopSeenByBeta = waitFor((done) => {
      beta.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'grab' && event.phase === 'stop') done(event);
      });
    });
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'grab', {
      grabId,
      phase: 'stop',
      space: { u: 0.93, v: 0.94 }
    }), true);
    const grabStopEvent = await grabStopSeenByBeta;
    assert.equal(grabStopEvent.space.u, 0.93);
    assert.equal(grabStopEvent.space.v, 0.94);
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'grab', {
      grabId,
      phase: 'stop'
    }), false);
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'grab', {
      grabId: randomUUID(),
      phase: 'change',
      space: { u: 1.2, v: 0.5 }
    }), false);

    const slingId = randomUUID();
    const slingshotSeenByBeta = waitFor((done) => {
      beta.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'slingshot' && event.phase === 'stop') done(event);
      });
    });
    const slingshotStartSeenByObserver = waitFor((done) => {
      observer.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'slingshot' && event.phase === 'start') done(event);
      });
    });
    const slingshotStopSeenByObserver = waitFor((done) => {
      observer.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId &&
            event.action === 'slingshot' && event.phase === 'stop') done(event);
      });
    });
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'slingshot', {
      grabId: slingId,
      phase: 'start',
      space: { u: 0.5, v: 0.5 }
    }), true);
    assert.equal((await slingshotStartSeenByObserver).grabId, slingId);
    assert.equal(alpha.sendInteraction(beta.identity.petId, 'slingshot', {
      grabId: slingId,
      phase: 'stop',
      space: { u: 0.42, v: 0.58 }
    }), true);
    const slingshotEvent = await slingshotSeenByBeta;
    assert.equal((await slingshotStopSeenByObserver).grabId, slingId);
    assert.equal(slingshotEvent.space.u, 0.42);
    assert.equal(slingshotEvent.space.v, 0.58);

    const gameEventSeenByBeta = waitFor((done) => {
      beta.on('game-event', (event) => {
        if (event.sessionId === 'game-smoke') done(event);
      });
    });
    assert.equal(alpha.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'game-smoke',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 71642, fixedHz: 120, rules: {} }
    }), true);
    const gameEvent = await gameEventSeenByBeta;
    assert.equal(gameEvent.gameId, 'test-game');
    assert.equal(gameEvent.payload.seed, 71642);

    const poseSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-pose', (remotePose) => {
        if (remotePose.sessionId === 'pose-smoke') done(remotePose);
      });
    });
    assert.equal(alpha.updateLocalPose(pose(3, 14400)), true);
    const receivedPose = await poseSeenByBeta;
    assert.equal(receivedPose.scenePose, 'test-pose-rise');
    assert.equal(receivedPose.basePose, 'jump');
    assert.equal(receivedPose.state, 'playing');
    assert.equal('space' in receivedPose, false);
    assert.equal(receivedPose.transform.x, 14400);
    assert.equal(receivedPose.transform.y, 640);
    assert.equal(receivedPose.asset, undefined);
    assert.equal(receivedPose.assetHash, 'changed-asset');

    assert.equal(alpha.status().remotePetCount, 1);
    assert.equal(beta.status().inboundCount, 2);

    await poseOnlyHost.startServer(0);
    await waitUntil(() => poseOnlyHost.gameServerSocket()?.readyState === 1);
    assert.equal(poseOnlyHost.updateLocalPose(pose(1, 0.2)), true);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'late-session',
      seq: 1,
      kind: 'session.start',
      payload: { seed: 20260729, fixedHz: 120, rules: {} }
    }), true);
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'late-session',
      seq: 2,
      kind: 'checkpoint',
      payload: {
        authorityPetId: poseOnlyHost.identity.petId,
        authorityEpoch: 1,
        checkpointVersion: 1,
        sceneTick: 480,
        world: { version: 1, sceneTick: 480, distance: 3040 },
        actors: [authorityActor(poseOnlyHost, 480)]
      }
    }), true);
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
    const lateSceneStateSeen = waitFor((done) => {
      lateClient.on('game-event', (event) => {
        if (event.sessionId === 'late-session' &&
            event.kind === 'checkpoint') done(event);
      });
    });
    lateClient.connect(`ws://127.0.0.1:${poseOnlyHost.serverPort}`);
    const latePose = await latePoseSeen;
    const lateSession = await lateSessionSeen;
    const lateSceneState = await lateSceneStateSeen;
    assert.equal(latePose.asset.hash, asset.hash);
    assert.equal(latePose.assetHash, asset.hash);
    assert.deepEqual(
      latePose.asset.profile.states['move-up'].animation.frames,
      profile.states['move-up'].animation.frames
    );
    assert.equal(lateSession.kind, 'session.start');
    assert.equal(lateSession.payload.seed, 20260729);
    assert.equal(
      lateSceneState.payload.authorityPetId,
      poseOnlyHost.identity.petId
    );
    assert.equal(lateSceneState.payload.sceneTick, 480);
    assert.equal(lateSceneState.payload.world.distance, 3040);
    assert.equal(
      lateSceneState.payload.actors[0].state.respawnCameraVelocity,
      300
    );
    assert.equal(poseOnlyHost.activeSceneStates.size, 1);
    assert.equal(lateClient.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'late-session',
      seq: 1,
      kind: 'session.join',
      payload: {}
    }), true);
    await waitUntil(() => poseOnlyHost.relayServer.gameSessionParticipants
      .get('test-game')?.has(lateClient.identity.petId));
    assert.equal(poseOnlyHost.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'late-session',
      seq: 3,
      kind: 'session.end',
      payload: { reason: 'creator-left' }
    }), true);
    assert.equal(
      poseOnlyHost.relayServer.activeGameSessions.has('test-game'),
      true
    );
    assert.equal(lateClient.sendGameEvent({
      gameId: 'test-game',
      sessionId: 'late-session',
      seq: 2,
      kind: 'session.end',
      payload: { reason: 'last-player-left' }
    }), true);
    await waitUntil(() => !poseOnlyHost.relayServer.activeGameSessions.has('test-game'));
    assert.equal(poseOnlyHost.relayServer.activeGameSessions.size, 0);
    assert.equal(poseOnlyHost.relayServer.activeSceneStates.size, 0);

    const betaRemovedFromAlpha = waitFor((done) => {
      alpha.on('remote-pet-removed', (petId) => {
        if (petId === beta.identity.petId) done(petId);
      });
    });
    assert.equal(alpha.disconnectDiscoveredPeer(beta.identity.userId), true);
    await betaRemovedFromAlpha;
    await waitUntil(() => beta.status().inboundCount === 1);

    process.stdout.write('network smoke test passed\n');
  } finally {
    await Promise.all([
      alpha.shutdown(),
      beta.shutdown(),
      observer.shutdown(),
      poseOnlyHost.shutdown(),
      lateClient.shutdown()
    ]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
