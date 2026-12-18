const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('../src/client-sdk');
const { ClientControlCenter } = require('../src/client-control');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('main registers exactly the commands and events declared by the shared contract', () => {
  const main = ['main', 'overlay-client-bridge', 'network-service', 'pet-service', 'room-service', 'update-service']
    .map(name => read('src/' + name + '.js')).join('\n');
  const contract = read('src/client-contract.ts');
  function keys(name) {
    const body = contract.split('export interface ' + name + ' {')[1].split('\n}')[0];
    return [...body.matchAll(/^\s*'([^']+)':/gm)].map(match => match[1]).sort();
  }
  const names = pattern => [...new Set([...main.matchAll(pattern)].map(match => match[1]))].sort();
  assert.deepEqual(names(/clientControl\.register\('([^']+)'/g), keys('Commands'));
  assert.deepEqual(names(/\bpublishEvent\('([^']+)'/g), keys('ClientEvents'));
  const html = read('src/index.html');
  assert.match(html, /client-sdk\.js[\s\S]*hud-panels\.js[\s\S]*renderer\.js/);
  for (const file of ['src/renderer.js', 'ui/src/lib/panel-client.ts']) {
    assert.match(read(file), /window\.petClient\b/);
    assert.doesNotMatch(read(file), /window\.pethopClient/);
  }
});

test('shared startup read cannot roll back identity and update broadcasts', async () => {
  let resolve, reads = 0;
  const center = new ClientControlCenter({
    getSnapshot: () => ({ identity: { displayName: 'new' }, update: { available: true } })
  });
  const client = createClient({
    snapshot: () => {
      reads++;
      return new Promise(done => { resolve = done; });
    },
    subscribe: callback => center.subscribe(callback)
  });
  const states = [];
  const off = client.subscribe(state => states.push(state));
  const renderer = client.snapshot();
  const hud = client.snapshot();
  assert.equal(reads, 1);
  const fresh = center.publish();
  resolve({ revision: 0 });
  assert.deepEqual(await renderer, fresh);
  assert.deepEqual(await hud, fresh);
  off();
  center.publish();
  assert.deepEqual(states, [fresh]);
});

test('SDK preserves command failures, topic isolation and unsubscribe', async () => {
  const center = new ClientControlCenter();
  center.register('network.setDisplayName', ({ value }) => ({ displayName: value }));
  const client = createClient({
    invoke: (...args) => center.invoke(...args),
    on: (topic, callback) => center.onEvent(event => {
      if (topic === event.topic) callback(event.payload);
    })
  });
  assert.deepEqual(await client.invoke('network.setDisplayName', { value: 'A' }),
    { ok: true, value: { displayName: 'A' } });
  assert.equal((await client.invoke('unknown')).ok, false);
  const events = [];
  const off = client.on('pets.changed', pets => events.push(pets));
  center.publishEvent('network.status', {});
  center.publishEvent('pets.changed', []);
  off();
  center.publishEvent('pets.changed', []);
  assert.deepEqual(events, [[]]);
});
