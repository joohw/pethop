const assert = require('node:assert/strict');
const test = require('node:test');

const {
  normalizeVersion,
  compareVersions,
  isNewerVersion,
  installerFileName,
  installerDownloadUrl,
  parseChecksumDigest,
} = require('../src/desktop-update');

test('normalizes and compares release versions', () => {
  assert.equal(normalizeVersion(' v2.0.2\n'), '2.0.2');
  assert.equal(compareVersions('v2.0.10', '2.0.2'), 1);
  assert.equal(isNewerVersion('v2.0.2', '2.0.1'), true);
  assert.equal(isNewerVersion('v2.0.1', '2.0.1'), false);
});

test('uses immutable versioned installer URLs for each supported platform', () => {
  assert.equal(installerFileName('win32', '2.0.2'), 'AngryOwlPet-2.0.2-setup.exe');
  assert.equal(installerFileName('darwin', '2.0.2'), 'AngryOwlPet-2.0.2-universal.dmg');
  assert.equal(
    installerDownloadUrl('v2.0.2', 'win32'),
    'https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/v2.0.2/AngryOwlPet-2.0.2-setup.exe',
  );
  assert.throws(() => installerFileName('linux', '2.0.2'), /not supported/);
});

test('accepts sha256 sidecars in standard checksum format only', () => {
  const digest = 'a'.repeat(64);
  assert.equal(parseChecksumDigest(`${digest}  AngryOwlPet-2.0.2-setup.exe`), digest);
  assert.equal(parseChecksumDigest('not-a-checksum'), '');
});
