const test = require('node:test');
const assert = require('node:assert/strict');

test('Electron dev restart only accepts top-level desktop code files', async () => {
  const { isElectronCodeFilename } = await import('../scripts/dev-watch.mjs');

  assert.equal(isElectronCodeFilename('main.js'), true);
  assert.equal(isElectronCodeFilename('index.html'), true);
  assert.equal(isElectronCodeFilename('styles.css'), true);
  assert.equal(isElectronCodeFilename('cache/generated.js'), false);
  assert.equal(isElectronCodeFilename('cache\\generated.css'), false);
  assert.equal(isElectronCodeFilename('pet.json'), false);
  assert.equal(isElectronCodeFilename('sprite.webp'), false);
  assert.equal(isElectronCodeFilename('package.json'), false);
  assert.equal(isElectronCodeFilename(''), false);
});

test('engine source filenames use the same Electron restart filter', async () => {
  const { isElectronCodeFilename } = await import('../scripts/dev-watch.mjs');

  assert.equal(isElectronCodeFilename('sprite.js'), true);
  assert.equal(isElectronCodeFilename('physics.js'), true);
  assert.equal(isElectronCodeFilename('generated/cache.js'), false);
});

test('Electron dev child environments drop inherited ELECTRON_RUN_AS_NODE', async () => {
  const { electronDevEnvironment } = await import('../scripts/dev-watch.mjs');

  const environment = electronDevEnvironment({
    ELECTRON_RUN_AS_NODE: '1',
    PATH: '/usr/bin'
  });
  assert.equal('ELECTRON_RUN_AS_NODE' in environment, false);
  assert.equal(environment.PATH, '/usr/bin');
});
