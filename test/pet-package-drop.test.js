const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src', 'desktop-input.js'), 'utf8');
const pets = fs.readFileSync(path.join(root, 'src', 'pet-service.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

test('desktop pet drop converts a File through preload and uses a dedicated IPC', () => {
  assert.match(preload, /webUtils\.getPathForFile\(file\)/);
  assert.match(preload, /pets:replace-from-path/);
  assert.match(main, /event\.sender !== overlay\.webContents/);
  assert.match(pets, /activateManagedPet\(imported\.kind, imported\.profile\.id\)/);
});

test('desktop pet accepts one .pethop only when dropped on the local pet', () => {
  assert.match(renderer, /petHitTest\(event\.clientX, event\.clientY\)/);
  assert.match(renderer, /files\.length !== 1/);
  assert.match(renderer, /endsWith\('\.pethop'\)/);
  assert.match(renderer, /window\.desktopPet\.replacePetFromFile\(files\[0\]\)/);
});
