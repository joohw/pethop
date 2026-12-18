const assert = require('node:assert/strict');
const test = require('node:test');

const { HudModel, normalizeSnapshot } = require('../src/hud-model');

class FakeClientChannel {
  constructor(snapshot) {
    this.current = snapshot;
    this.listeners = new Set();
    this.eventListeners = new Map();
    this.calls = [];
    this.responses = new Map();
  }

  invoke(method, payload) {
    this.calls.push({ method, payload });
    const response = this.responses.get(method) ?? { ok: true, value: null };
    return Promise.resolve(typeof response === 'function' ? response(payload) : response);
  }

  snapshot() {
    return Promise.resolve(this.current);
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(snapshot) {
    this.current = snapshot;
    for (const listener of this.listeners) listener(snapshot);
  }

  on(topic, listener) {
    const listeners = this.eventListeners.get(topic) || new Set();
    listeners.add(listener);
    this.eventListeners.set(topic, listeners);
    return () => listeners.delete(listener);
  }

  emitEvent(topic, payload) {
    for (const listener of this.eventListeners.get(topic) || []) listener(payload);
  }
}

function sampleSnapshot(overrides = {}) {
  return {
    revision: 1,
    version: '2.0.273',
    tools: {
      items: [
        { id: 'move', label: '移动', icon: 'move', instruction: '拖动' },
        { id: 'slingshot', label: '弹弓', icon: 'slingshot', instruction: '瞄准' }
      ],
      activeId: 'move',
      locked: false
    },
    pets: {
      items: [
        { key: 'built-in:orange-owl', kind: 'built-in', id: 'orange-owl', name: '橘团', selected: true }
      ],
      activeKey: 'built-in:orange-owl'
    },
    displays: { items: [{ id: 1, label: '显示器 1 · 主显示器', selected: true }], activeId: 1 },
    network: { connected: false, petnetConnected: false, remotePetCount: 0 },
    update: { available: false, latestVersion: null, installing: false, phase: null, percent: null },
    ...overrides
  };
}

test('HUD model requires an injected client channel and normalizes snapshots', () => {
  assert.throws(() => new HudModel(), /client channel/);
  assert.deepEqual(normalizeSnapshot({ tools: { locked: true } }).tools, {
    items: [],
    activeId: '',
    locked: true
  });
  assert.equal(normalizeSnapshot(null).network.connected, false);
});

test('HUD model subscribes to client snapshots and exposes a readable view state', async () => {
  const client = new FakeClientChannel(sampleSnapshot());
  const model = new HudModel({ client });
  const views = [];
  model.subscribe((view) => views.push(view));
  await model.start();

  assert.equal(client.listeners.size, 1);
  assert.equal(model.view.ready, true);
  assert.equal(model.view.snapshot.tools.activeId, 'move');
  assert.equal(model.view.snapshot.pets.activeKey, 'built-in:orange-owl');
  assert.equal(model.view.activePanel, null);
  assert.equal(views.length, 1);

  client.emit(sampleSnapshot({ revision: 2, tools: { ...sampleSnapshot().tools, activeId: 'slingshot' } }));
  assert.equal(model.view.snapshot.revision, 2);
  assert.equal(model.view.snapshot.tools.activeId, 'slingshot');
  assert.equal(views.length, 2);
});

test('HUD model ignores stale snapshots delivered after newer revisions', async () => {
  const client = new FakeClientChannel(sampleSnapshot({ revision: 5 }));
  const model = new HudModel({ client });
  await model.start();
  client.emit(sampleSnapshot({ revision: 4 }));
  assert.equal(model.view.snapshot.revision, 5);
  client.emit(sampleSnapshot({ revision: 6 }));
  assert.equal(model.view.snapshot.revision, 6);
});

test('HUD model dispatches tool capabilities through the unified client channel', async () => {
  const client = new FakeClientChannel(sampleSnapshot());
  let release = null;
  client.responses.set('tools.activate', () => new Promise((resolve) => {
    release = () => resolve({ ok: true, value: { activeId: 'slingshot' } });
  }));
  const model = new HudModel({ client });
  await model.start();

  model.openPanel('pet');
  const pending = model.activateTool('slingshot');
  assert.equal(model.view.activePanel, null);
  model.openPanel('settings');
  assert.deepEqual(model.view.pending, ['tools.activate']);
  assert.equal(model.view.busy, true);
  assert.deepEqual(client.calls.slice(-1), [{
    method: 'tools.activate',
    payload: { toolId: 'slingshot' }
  }]);
  release();
  assert.deepEqual(await pending, { ok: true, value: { activeId: 'slingshot' } });
  assert.equal(model.view.activePanel, 'settings');
  assert.deepEqual(model.view.pending, []);
  assert.equal(model.view.busy, false);
  assert.equal(model.view.notice, null);
});

test('HUD model surfaces client errors and keeps the panel on failed selection', async () => {
  const client = new FakeClientChannel(sampleSnapshot());
  client.responses.set('pet.activate', { ok: false, error: '宠物选择无效' });
  const model = new HudModel({ client });
  await model.start();
  model.togglePanel('pet');

  const result = await model.run('pet.activate', { kind: 'installed', id: 'missing' });

  assert.deepEqual(result, { ok: false, error: '宠物选择无效' });
  assert.deepEqual(model.view.notice, { tone: 'error', text: '宠物选择无效' });
  assert.equal(model.view.activePanel, 'pet');
  model.clearNotice();
  assert.equal(model.view.notice, null);
});

test('HUD model opens modeled HUD panels and accepts channel panel-open events', async () => {
  const client = new FakeClientChannel(sampleSnapshot());
  const model = new HudModel({ client });
  const views = [];
  model.subscribe((view) => views.push(view));
  await model.start();

  model.togglePanel('pet');
  assert.equal(model.view.activePanel, 'pet');
  model.togglePanel('pet');
  assert.equal(model.view.activePanel, null);
  model.togglePanel('network');
  assert.equal(model.view.activePanel, 'network');
  model.togglePanel('pet');
  assert.equal(model.view.activePanel, 'pet');

  model.openPanel('settings');
  assert.equal(model.view.activePanel, 'settings');
  assert.equal(model.openPanel('unknown'), false);
  assert.equal(model.view.activePanel, 'settings');

  client.emitEvent('hud.open-panel', { panel: 'network' });
  assert.equal(model.view.activePanel, 'network');
  model.closePanel();
  assert.equal(model.view.activePanel, null);
  assert.ok(views.length >= 4);

  model.dispose();
  assert.equal(client.eventListeners.get('hud.open-panel').size, 0);
});

test('HUD exposes three direct panel actions and rejects old standalone pages', async () => {
  const { PANEL_ACTIONS } = require('../src/hud');
  const { PANEL_IDS } = require('../src/hud-model');
  assert.deepEqual(PANEL_IDS, ['pet', 'network', 'settings']);
  assert.deepEqual(PANEL_ACTIONS.map(item => item.panel), PANEL_IDS);
  assert.deepEqual(PANEL_ACTIONS.map(item => item.label), ['宠物', '联机', '系统设置']);
  const client = new FakeClientChannel(sampleSnapshot());
  const model = new HudModel({ client });
  await model.start();
  for (const old of ['pets', 'petnet', 'lan']) assert.equal(model.openPanel(old), false);
  assert.equal(model.view.activePanel, null);
  await model.installUpdate();
  assert.deepEqual(client.calls.map(call => call.method), ['update.install']);
  model.dispose();
});

test('HUD model disposes its client subscription', async () => {
  const client = new FakeClientChannel(sampleSnapshot());
  const model = new HudModel({ client });
  await model.start();
  model.dispose();
  assert.equal(client.listeners.size, 0);
  client.emit(sampleSnapshot({ revision: 9 }));
  assert.equal(model.view.snapshot.revision, 1);
  assert.deepEqual(await model.activateTool('move'), { ok: false, error: 'HUD 已关闭' });
});
