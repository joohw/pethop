const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocket } = require('ws');

const targetUrl = process.argv[2] || 'ws://127.0.0.1:17654';
const userId = `mock-${crypto.randomUUID()}`;
const petId = `pet-${userId}`;
const petDirectory = path.join(__dirname, '..', 'assets', 'pets', 'default');
const manifest = JSON.parse(fs.readFileSync(path.join(petDirectory, 'default.pet.json'), 'utf8'));
const image = fs.readFileSync(path.join(petDirectory, manifest.sprite.image));
const asset = {
  hash: crypto.createHash('sha256').update(image).digest('hex'),
  mimeType: 'image/webp',
  dataUrl: `data:image/webp;base64,${image.toString('base64')}`,
  profile: {
    formatVersion: manifest.formatVersion,
    id: manifest.id,
    name: manifest.name,
    sprite: {
      cellWidth: manifest.sprite.cellWidth,
      cellHeight: manifest.sprite.cellHeight,
      columns: manifest.sprite.columns,
      anchor: manifest.sprite.anchor
    },
    animations: manifest.animations,
    defaultAnimation: 'idle'
  }
};

const socket = new WebSocket(targetUrl, {
  maxPayload: 1024 * 1024,
  perMessageDeflate: {
    threshold: 1024,
    clientNoContextTakeover: true,
    serverNoContextTakeover: true
  }
});

let sequence = 0;
let timer = null;
let reaction = null;
const startedAt = Date.now();

function send(message) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function sendSnapshot() {
  const elapsed = (Date.now() - startedAt) / 1000;
  const phase = (Math.sin(elapsed * 0.55) + 1) / 2;
  const movingRight = Math.cos(elapsed * 0.55) >= 0;
  if (reaction && Date.now() >= reaction.until) reaction = null;
  const state = reaction?.action === 'heart'
    ? 'heart'
    : reaction?.action === 'punch'
      ? reaction.state
      : movingRight ? 'walk-right' : 'walk-left';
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
        u: 0.58 + phase * 0.3,
        v: 0.62,
        velocityU: Math.cos(elapsed * 0.55) * 0.0825,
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

socket.on('open', () => {
  send({
    type: 'hello',
    protocolVersion: 5,
    userId,
    petId,
    displayName: '模拟访客',
    asset
  });
  sendSnapshot();
  timer = setInterval(sendSnapshot, 100);
  process.stdout.write(`MOCK_CLIENT_CONNECTED ${targetUrl} ${petId}\n`);
});

socket.on('message', (raw) => {
  try {
    const message = JSON.parse(raw.toString('utf8'));
    if (message.type === 'pet.interaction' && message.event?.targetPetId === petId) {
      reaction = message.event.action === 'heart'
        ? { action: 'heart', until: Date.now() + 1200 }
        : {
            action: 'punch',
            state: Math.random() < 0.5 ? 'punched-left' : 'punched-right',
            until: Date.now() + 650
          };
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
