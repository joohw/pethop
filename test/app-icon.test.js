const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath));
}

test('desktop, installer and website share the same Orange Owl app icon', () => {
  const master = read('assets/app-icon.png');
  for (const relativePath of [
    'assets/pet-hd.png',
    'landing/public/app-icon.png',
    'ui/public/app-icon.png'
  ]) {
    assert.deepEqual(read(relativePath), master, `${relativePath} drifted from the app icon master`);
  }

  const packageJson = JSON.parse(read('package.json').toString('utf8'));
  assert.equal(packageJson.build.win.icon, 'assets/app-icon.png');
  assert.equal(packageJson.build.mac.icon, 'assets/app-icon.png');
  assert.ok(read('src/main.js').toString('utf8').includes("'assets', 'app-icon.png'"));
  assert.ok(read('landing/app/layout.tsx').toString('utf8').includes('"/app-icon.png"'));
  assert.ok(read('landing/public/favicon.ico').length > 0);
  assert.ok(read('landing/public/apple-touch-icon.png').length > 0);
});

test('website Orange Owl artwork uses the default pet idle pose', () => {
  assert.deepEqual(
    read('landing/public/owl.png'),
    read('assets/pets/default/poses/idle.png')
  );
});

test('landing hero uses the current Orange Owl animation frame', () => {
  assert.deepEqual(
    read('landing/public/orange-owl-current.webp'),
    read('assets/pets/default/actions/idle/000.webp')
  );
});
