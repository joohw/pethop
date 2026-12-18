const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const desktopProtocol = require('../src/network-manager');

async function loadWorkerProtocol() {
  return import(pathToFileURL(path.join(
    __dirname,
    '..',
    'server',
    'cloudflare',
    'src',
    'protocol.mjs'
  )).href);
}

test('Cloudflare relay protocol constants match the desktop transport', async () => {
  const workerProtocol = await loadWorkerProtocol();
  for (const name of [
    'PROTOCOL_VERSION',
    'MAX_GAME_EVENT_PAYLOAD_BYTES',
    'MAX_GAME_EVENT_BYTES',
    'MAX_INTERACTION_EVENT_BYTES'
  ]) {
    assert.equal(workerProtocol[name], desktopProtocol[name], `${name} must stay in sync`);
  }
});

test('Cloudflare and desktop relays accept and reject the same bounded events', async () => {
  const workerProtocol = await loadWorkerProtocol();
  const validInteraction = {
    eventId: 'interaction-1',
    action: 'heart',
    targetPetId: 'pet-b',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a'
  };
  const validGameEvent = {
    eventId: 'game-1',
    gameId: 'runner',
    sessionId: 'session-1',
    seq: 1,
    kind: 'session.join',
    actorPetId: 'pet-a',
    actorOwnerId: 'owner-a',
    payload: {}
  };
  const corpus = [
    ['interaction', validInteraction, true],
    ['interaction', { ...validInteraction, eventId: 'x'.repeat(101) }, false],
    ['interaction', { ...validInteraction, actorPetId: 'bad pet' }, false],
    ['interaction', { ...validInteraction, ignored: '🐾'.repeat(2100) }, false],
    ['game', validGameEvent, true],
    ['game', { ...validGameEvent, actorOwnerId: '' }, false],
    ['game', { ...validGameEvent, payload: { ignored: '🐾'.repeat(17000) } }, false]
  ];

  for (const [kind, value, expected] of corpus) {
    const desktopResult = kind === 'interaction'
      ? desktopProtocol.validInteraction(value)
      : desktopProtocol.validGameEvent(value);
    const workerResult = kind === 'interaction'
      ? workerProtocol.validInteraction(value)
      : workerProtocol.validGameEvent(value);
    assert.equal(desktopResult, expected);
    assert.equal(workerResult, expected);
  }
});
