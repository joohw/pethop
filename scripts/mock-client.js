const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocket } = require('ws');
const { bundlePetPackage, readPetManifest } = require('../src/pet-package-archive');
const { PROTOCOL_VERSION } = require('../src/network-manager');
const { RunnerGame } = require('../src/runner-game');

const targetUrl = process.argv[2] || 'ws://127.0.0.1:17654';
const runnerMode = process.argv.includes('--runner');
const stationaryMode = process.argv.includes('--stationary');
const userId = `mock-${crypto.randomUUID()}`;
const petId = `pet-${userId}`;
const petDirectory = path.join(__dirname, '..', 'assets', 'pets', 'default');
const manifestPath = path.join(petDirectory, 'default.pet.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const bundle = bundlePetPackage(readPetManifest(manifestPath));
const asset = {
  hash: crypto.createHash('sha256').update(bundle).digest('hex'),
  mimeType: 'application/zip',
  dataUrl: `data:application/zip;base64,${bundle.toString('base64')}`,
  profile: { ...manifest, defaultAnimation: 'idle' }
};

const socket = new WebSocket(targetUrl, {
  maxPayload: 12 * 1024 * 1024,
  perMessageDeflate: {
    threshold: 1024,
    clientNoContextTakeover: true,
    serverNoContextTakeover: true
  }
});

let sequence = 0;
let timer = null;
let reaction = null;
let settledGrabSpace = null;
let gameSequence = 0;
let scenePoseSequence = 0;
let runnerSessionId = `mock-runner-${crypto.randomUUID()}`;
let runnerJoined = false;
let runnerLastUpdatedAt = Date.now();
let runnerGame = createRunnerGame();
const startedAt = Date.now();

function createRunnerGame() {
  const game = new RunnerGame({
    seed: 42,
    sessionId: runnerSessionId,
    viewport: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    authorityReplica: true
  });
  game.start();
  game.configureSimulation({ worldX: 420, obstacleCollisions: false });
  return game;
}

function resetRunnerGame() {
  runnerGame = createRunnerGame();
  runnerLastUpdatedAt = Date.now();
}

function send(message) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function sendSnapshot() {
  const elapsed = (Date.now() - startedAt) / 1000;
  const phase = stationaryMode ? 0.5 : (Math.sin(elapsed * 0.55) + 1) / 2;
  const movingRight = Math.cos(elapsed * 0.55) >= 0;
  if (reaction && Date.now() >= reaction.until) {
    if (reaction.action === 'grab') settledGrabSpace = reaction.space;
    reaction = null;
  }
  const state = settledGrabSpace && reaction?.action !== 'grab'
    ? 'idle'
    : reaction?.action === 'heart'
    ? 'heart'
    : reaction?.action === 'punch'
      ? reaction.state
      : reaction?.action === 'grab'
        ? 'drag-hold'
      : stationaryMode ? 'idle' : movingRight ? 'walk-right' : 'walk-left';
  const grabSpace = reaction?.action === 'grab' ? reaction.space : settledGrabSpace;
  send({
    type: 'pet.snapshot',
    pet: {
      petId,
      ownerId: userId,
      seq: ++sequence,
      sentAt: Date.now(),
      state,
      stateAgeMs: Math.round((elapsed % 2) * 1000),
      direction: movingRight ? 1 : -1,
      rotation: 0,
      space: {
        displayIndex: 0,
        displayRole: 'primary',
        u: grabSpace?.u ?? 0.58 + phase * 0.3,
        v: grabSpace?.v ?? 0.62,
        velocityU: grabSpace || stationaryMode ? 0 : Math.cos(elapsed * 0.55) * 0.0825,
        velocityV: 0
      },
      topology: {
        virtualWidth: 1920,
        virtualHeight: 1080,
        displays: [{
          index: 0,
          role: 'primary',
          width: 1920,
          height: 1080,
          scaleFactor: 1
        }]
      }
    }
  });
}

function runnerActorRecord() {
  const pose = runnerGame.sceneAvatar.snapshot();
  const state = runnerGame.exportActorState();
  if (!Number.isFinite(state.respawnCameraVelocity)) {
    throw new Error('Runner actor state is missing respawnCameraVelocity');
  }
  return {
    petId,
    ownerId: userId,
    ackClientSeq: 0,
    state,
    pose: {
      scenePose: pose.scenePose,
      basePose: pose.basePose,
      transform: runnerGame.coordinates.encode(pose.transform),
      collider: { ...pose.collider }
    }
  };
}

function sendGameEvent(kind, payload) {
  send({
    type: 'game.event',
    event: {
      eventId: crypto.randomUUID(),
      gameId: 'runner',
      sessionId: runnerSessionId,
      seq: ++gameSequence,
      kind,
      actorPetId: petId,
      actorOwnerId: userId,
      sentAt: Date.now(),
      payload
    }
  });
}

function sendRunnerPose(actor = runnerActorRecord()) {
  send({
    type: 'pet.pose',
    pose: {
      petId,
      ownerId: userId,
      seq: ++scenePoseSequence,
      sceneId: 'runner',
      sessionId: runnerSessionId,
      state: 'playing',
      scenePose: actor.pose.scenePose,
      basePose: actor.pose.basePose,
      transform: actor.pose.transform
    }
  });
}

function sendRunnerFrame() {
  if (!runnerMode || !runnerJoined) return;
  const now = Date.now();
  runnerGame.update(Math.min(0.1, Math.max(0, now - runnerLastUpdatedAt) / 1000));
  runnerLastUpdatedAt = now;
  const actor = runnerActorRecord();
  sendRunnerPose(actor);
  sendGameEvent('authority.frame', {
    authorityPetId: petId,
    authorityEpoch: 1,
    sceneTick: actor.state.sceneTick,
    actors: [actor]
  });
  runnerGame.releaseSceneGrabAfterPublish();
}

socket.on('open', () => {
  send({
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    userId,
    petId,
    displayName: '模拟访客',
    asset
  });
  sendSnapshot();
  if (runnerMode) {
    sendGameEvent('session.start', {
      seed: 42,
      fixedHz: 120,
      rules: { ...runnerGame.rules(), mock: true }
    });
    sendRunnerPose();
  }
  timer = setInterval(() => {
    sendSnapshot();
    if (runnerMode) sendRunnerFrame();
  }, runnerMode ? 50 : 100);
  process.stdout.write(`MOCK_CLIENT_CONNECTED ${targetUrl} ${petId}\n`);
});

socket.on('message', (raw) => {
  try {
    const message = JSON.parse(raw.toString('utf8'));
    if (runnerMode && message.type === 'game.event') {
      const event = message.event;
      if (event?.gameId === 'runner' && event.kind === 'session.start' &&
          event.actorPetId !== petId && event.sessionId !== runnerSessionId) {
        runnerSessionId = event.sessionId;
        runnerJoined = true;
        resetRunnerGame();
        sendGameEvent('session.join', {});
        sendRunnerPose();
      }
      if (event?.gameId === 'runner' && event.sessionId === runnerSessionId) {
        if (event.kind === 'session.join') {
          runnerJoined = true;
          resetRunnerGame();
        } else if (event.kind === 'input' &&
            event.payload?.targetPetId === petId &&
            event.payload.control === 'pet-grab') {
          runnerGame.handleInput(event.payload, {
            source: 'authority',
            petId,
            sourcePetId: event.actorPetId
          });
        }
      }
    }
    if (message.type === 'pet.interaction' && message.event?.targetPetId === petId) {
      if (message.event.action === 'heart') {
        reaction = { action: 'heart', until: Date.now() + 1200 };
      } else if (message.event.action === 'grab') {
        process.stdout.write(
          `MOCK_GRAB_${message.event.phase.toUpperCase()} ${JSON.stringify(message.event.space)}\n`
        );
        if (message.event.phase === 'start' && reaction?.action !== 'grab') {
          reaction = {
            action: 'grab',
            grabId: message.event.grabId,
            space: message.event.space,
            until: Date.now() + 2000
          };
        } else if (reaction?.action === 'grab' &&
            reaction.grabId === message.event.grabId) {
          if (message.event.phase === 'change') reaction.space = message.event.space;
          else if (message.event.phase === 'stop') {
            settledGrabSpace = message.event.space;
            reaction = null;
          }
        }
      } else if (message.event.action === 'punch') {
        reaction = {
          action: 'punch',
          state: Math.random() < 0.5 ? 'punched-left' : 'punched-right',
          until: Date.now() + 650
        };
      }
      process.stdout.write(`MOCK_INTERACTION ${message.event.action}\n`);
    }
  } catch {
    // Ignore malformed messages in this development-only simulator.
  }
});

socket.on('error', (error) => {
  console.error(`MOCK_CLIENT_ERROR ${error.message}`);
  process.exitCode = 1;
});

socket.on('close', () => {
  if (timer) clearInterval(timer);
  process.stdout.write('MOCK_CLIENT_DISCONNECTED\n');
});

function shutdown() {
  if (timer) clearInterval(timer);
  socket.close(1000, 'mock-client-stop');
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
