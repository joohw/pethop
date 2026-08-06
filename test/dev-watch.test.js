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
