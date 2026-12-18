const assert = require('node:assert/strict');
const test = require('node:test');

const { HudPanelHost } = require('../src/hud-panel-host');

class FakeElement {
  constructor() {
    this.classes = new Set();
    this.attributes = new Map();
    this.dataset = {};
    this.classList = {
      add: (value) => this.classes.add(value),
      remove: (value) => this.classes.delete(value),
      contains: (value) => this.classes.has(value)
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }
}

class FakeModel {
  constructor(view) {
    this.view = view;
    this.listeners = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setActivePanel(panel) {
    this.view = { ...this.view, activePanel: panel };
    for (const listener of this.listeners) listener(this.view);
  }

  closePanel() {
    this.setActivePanel(null);
  }

  openPanel(panel) {
    this.setActivePanel(panel);
  }
}

test('HUD panel host opens one isolated layer per active panel and closes it with the model', () => {
  const root = new FakeElement();
  const model = new FakeModel({ activePanel: null });
  const calls = [];
  const api = {
    open(options) {
      calls.push({ type: 'open', ...options });
    },
    close() {
      calls.push({ type: 'close' });
    }
  };
  const host = new HudPanelHost({ root, model, api });

  assert.equal(root.classList.contains('is-open'), false);
  assert.equal(calls.length, 0);

  model.setActivePanel('pet');
  assert.equal(root.classList.contains('is-open'), true);
  assert.equal(root.attributes.get('aria-hidden'), 'false');
  assert.equal(root.dataset.panel, 'pet');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, 'open');
  assert.equal(calls[0].panel, 'pet');
  assert.equal(calls[0].layer, root);
  assert.equal(calls[0].onOpenPanel, undefined);
  model.openPanel('settings');
  assert.equal(model.view.activePanel, 'settings');
  assert.equal(calls.at(-1).panel, 'settings');

  calls.at(-1).onClose();
  assert.equal(root.classList.contains('is-open'), false);
  assert.equal(root.attributes.get('aria-hidden'), 'true');
  assert.equal(root.dataset.panel, undefined);
  assert.equal(calls.at(-1).type, 'close');

  host.dispose();
  assert.equal(model.listeners.size, 0);
});

test('HUD panel host reports a missing panel API without opening the layer', () => {
  const root = new FakeElement();
  const model = new FakeModel({ activePanel: null });
  const originalError = console.error;
  const errors = [];
  console.error = (message) => errors.push(String(message));
  try {
    const host = new HudPanelHost({ root, model, api: null });
    model.setActivePanel('settings');
    assert.equal(root.classList.contains('is-open'), false);
    assert.deepEqual(errors, ['HUD_PANEL_API_MISSING']);
    host.dispose();
  } finally {
    console.error = originalError;
  }
});

test('closing stops input immediately and only the latest fade can unmount a panel', async () => {
  const root = new FakeElement();
  const model = new FakeModel({ activePanel: 'pet' });
  const fades = [];
  root.getAnimations = () => [{
    transitionProperty: 'opacity',
    finished: new Promise(resolve => fades.push(resolve))
  }];
  let closes = 0;
  const host = new HudPanelHost({
    root, model, api: { open() {}, close() { closes += 1; } }
  });
  model.closePanel();
  assert.equal(root.inert, true);
  assert.equal(root.classList.contains('is-open'), false);
  assert.equal(closes, 0);
  model.openPanel('network');
  assert.equal(root.inert, false);
  model.openPanel('settings');
  model.closePanel();
  fades[0]();
  await Promise.resolve();
  assert.equal(closes, 0);
  fades[1]();
  await Promise.resolve();
  assert.equal(closes, 1);
  host.dispose();
  assert.equal(closes, 1);
});
