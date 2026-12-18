const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = path.resolve(__dirname, '../src');
const read = name => fs.readFileSync(path.join(src, name), 'utf8');
const noop = () => {};

// No browser or real input. Exercise the actual script order and one engine tick
// against inert drawing methods to catch missing dependencies at composition time.
test('desktop runtime publishes a pose and consumes heart once without echoing tool snapshots', async () => {
  const frames = [];
  const toolReports = [];
  let provider, pushSnapshot, pointerDown;
  const poses = [];
  const subscriptions = new Set();
  const listen = handler => {
    subscriptions.add(handler);
    return () => subscriptions.delete(handler);
  };
  let close;
  const signals = [];
  const context = new Proxy({
    createLinearGradient: () => ({ addColorStop: noop }),
    measureText: () => ({ width: 20 })
  }, { get: (target, key) => target[key] ?? noop });
  const canvas = { style: {}, getContext: () => context };
  const runtime = vm.createContext({
    console, performance, setTimeout, clearTimeout, AbortController,
    innerWidth: 1280, innerHeight: 720,
    Image: class {},
    document: {
      documentElement: { classList: { toggle: noop } },
      getElementById: id => id === 'world' ? canvas : null,
      createElement: () => canvas
    },
    addEventListener(type, callback, options) {
      if (type === 'pagehide') close = callback;
      if (type === 'mousedown') pointerDown = callback;
      if (options?.signal) signals.push(options.signal);
    },
    removeEventListener: noop,
    requestAnimationFrame: callback => frames.push(callback),
    desktopPet: {
      reportClientToolState: state => toolReports.push({ ...state }),
      registerClientProvider(callback) {
        provider = callback;
        return listen(callback);
      },
      onDesktopBounds: listen, onPetProfile: listen, onCommand: listen,
      onRemotePet: listen, onRemotePetAssetFailed: listen, onRemotePetAssetProgress: listen,
      onRemotePetRemoved: listen, onPetInteraction: listen, onRemoteInteractionCommand: listen,
      publishSnapshot: pose => poses.push(pose)
    },
    pethopClient: {
      subscribe(callback) {
        pushSnapshot = callback;
        return listen(callback);
      },
      snapshot: async () => ({
        revision: 1, identity: { displayName: 'Test', petId: 'local' }, update: {}
      })
    }
  });
  runtime.window = runtime;
  for (const [, name] of read('index.html').matchAll(/<script src="([^"]+)"/g)) {
    if (name.startsWith('../ui-dist/')) continue;
    vm.runInContext(read(name), runtime, { filename: name });
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.__petDebug.selfTestPassed, true);
  assert.equal(runtime.__petDebug.coordinateMappingSelfTestPassed, true);
  assert.equal(frames.length, 1);
  frames.shift()(performance.now());
  assert.equal(poses.length, 1);
  assert.equal(poses[0].seq, 1);
  assert.equal(runtime.__petDebug.collisionEngineSelfTestPassed, true);
  assert.equal(runtime.__petDebug.ballisticSelfTestPassed, true);
  assert.equal(subscriptions.size, 11);
  assert.ok(signals.length > 0);

  // A tool report may return as a newer snapshot after the one-shot tool has reset.
  provider('tools.activate', { toolId: 'heart' });
  const { x, y } = runtime.__petDebug.pet;
  pointerDown({ button: 0, clientX: x, clientY: y });
  assert.deepEqual(toolReports.at(-1), { activeId: 'move', locked: true });
  assert.deepEqual(toolReports.slice(1), [
    { activeId: 'heart', locked: false },
    { activeId: 'move', locked: true }
  ]);
  const count = toolReports.length;
  let revision = 1;
  for (const activeId of ['heart', 'move', 'heart']) {
    pushSnapshot({
      revision: ++revision, identity: { displayName: 'Test', petId: 'local' },
      update: {}, tools: { activeId, locked: true }
    });
  }
  assert.equal(toolReports.length, count, 'tool snapshots must not trigger more reports');
  const start = performance.now();
  for (let frame = 1; frame <= 100; frame++) frames.shift()(start + frame * 17);
  assert.deepEqual(toolReports.slice(count), [{ activeId: 'move', locked: false }]);
  assert.equal(runtime.__petDebug.activeTool, 'move');
  assert.equal(provider('tools.activate', { toolId: 'heart' }).activeId, 'heart');
  close();
  assert.equal(subscriptions.size, 0);
  assert.ok(signals.every(signal => signal.aborted));
});

test('main wires the complete command contract, trusts only its overlay and persists selection', async t => {
  const { EventEmitter } = require('node:events');
  const { createRequire } = require('node:module');
  const { ClientControlCenter } = require('../src/client-control');
  const load = createRequire(path.join(src, 'main.js'));
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pethop-composition-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const display = { id: 7, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1 };
  display.workArea = display.bounds;
  const sender = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: noop, send: noop, isDestroyed: () => false
  });
  const handlers = new Map();
  const commands = [];
  let boot;
  const electron = {
    app: Object.assign(new EventEmitter(), {
      getPath: () => temp, setPath: noop, requestSingleInstanceLock: () => true,
      disableHardwareAcceleration: noop, setActivationPolicy: noop, getVersion: () => 'test',
      whenReady: () => ({ then: callback => { boot = callback(); } })
    }),
    BrowserWindow: class extends EventEmitter {
      webContents = sender;
      setAlwaysOnTop() {}
      setVisibleOnAllWorkspaces() {}
      setIgnoreMouseEvents() {}
      loadFile() {}
      isDestroyed() { return false; }
    },
    ipcMain: Object.assign(new EventEmitter(), {
      handle: (name, callback) => handlers.set(name, callback),
      removeHandler: name => handlers.delete(name)
    }),
    screen: Object.assign(new EventEmitter(), { getAllDisplays: () => [display], getPrimaryDisplay: () => display })
  };
  vm.runInNewContext(read('main.js'), {
    process: { platform: process.platform, argv: ['node', 'main.js', '--smoke-test'], env: {} },
    console, __dirname: src,
    require(name) {
      if (name === 'electron') return electron;
      if (name === './client-control') {
        return {
          ClientControlCenter: class extends ClientControlCenter {
            register(method, handler) {
              commands.push(method);
              return super.register(method, handler);
            }
          }
        };
      }
      return load(name);
    }
  }, { filename: 'main.js' });
  await boot;
  t.after(() => {
    electron.app.emit('before-quit');
    assert.equal(electron.screen.eventNames().length, 0);
    assert.equal(electron.ipcMain.eventNames().length, 0);
    assert.equal(handlers.size, 0);
    assert.equal(handlers.has('client:invoke'), false);
    assert.equal(handlers.has('client:snapshot'), false);
    assert.equal(electron.ipcMain.listenerCount('client:provider-result'), 0);
    assert.equal(electron.ipcMain.listenerCount('client:tool-state'), 0);
  });
  const contract = read('client-contract.ts').split('export interface Commands {')[1].split('\n}')[0];
  assert.deepEqual(commands.sort(), [...contract.matchAll(/^\s*'([^']+)':/gm)].map(m => m[1]).sort());
  const snapshot = handlers.get('client:snapshot');
  const invoke = handlers.get('client:invoke');
  assert.equal(snapshot({ sender: {} }), null);
  assert.equal((await invoke({ sender: {} }, 'pets.list')).ok, false);
  const state = snapshot({ sender });
  assert.equal(state.displays.activeId, 7);
  const pet = state.pets.items.find(item => item.kind === 'built-in');
  const result = await invoke({ sender }, 'pet.activate', { kind: pet.kind, id: pet.id });
  assert.equal(result.ok, true, result.error);
  assert.equal(snapshot({ sender }).pets.activeKey, pet.key);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'pet-preference.json'))).builtInId, pet.id);
  const name = await invoke({ sender }, 'network.setDisplayName', { value: 'New' });
  assert.equal(name.ok, true, name.error);
  assert.equal(snapshot({ sender }).identity.displayName, 'New');
});

test('preload listeners unsubscribe independently and expose only payloads', () => {
  const { EventEmitter } = require('node:events');
  const ipcRenderer = new EventEmitter();
  const exposed = {};
  vm.runInNewContext(read('preload.js'), {
    process: { argv: [] },
    require: () => ({
      ipcRenderer,
      contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }
    })
  });
  const first = exposed.desktopPet.registerClientProvider(noop);
  const next = exposed.desktopPet.registerClientProvider(noop);
  first();
  assert.equal(ipcRenderer.listenerCount('client:provider-command'), 1);
  next();
  assert.equal(ipcRenderer.listenerCount('client:provider-command'), 0);
  const data = [];
  const off = exposed.desktopPet.onRemotePet((...values) => data.push(values));
  const second = exposed.desktopPet.onRemotePet(noop);
  ipcRenderer.emit('network:remote-pet', { sender: 'private' }, 'payload');
  assert.deepEqual(data, [['payload']]);
  off();
  off();
  assert.equal(ipcRenderer.listenerCount('network:remote-pet'), 1);
  second();
  assert.equal(ipcRenderer.listenerCount('network:remote-pet'), 0);
  for (const [name, method] of Object.entries(exposed.desktopPet)) {
    if (name.startsWith('on')) {
      const remove = method(noop);
      assert.equal(typeof remove, 'function', name);
      remove();
    }
  }
  const unsubscribe = exposed.pethopClient.on('network.status', noop);
  unsubscribe();
  assert.equal(ipcRenderer.listenerCount('client:event'), 0);
});
