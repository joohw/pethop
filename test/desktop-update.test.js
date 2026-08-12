const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const http = require('node:http');
const test = require('node:test');

const {
  normalizeVersion,
  compareVersions,
  isNewerVersion,
  installerFileName,
  installerDownloadUrl,
  parseChecksumDigest,
  downloadVerifiedInstaller,
} = require('../src/desktop-update');

test('normalizes and compares release versions', () => {
  assert.equal(normalizeVersion(' v2.0.2\n'), '2.0.2');
  assert.equal(compareVersions('v2.0.10', '2.0.2'), 1);
  assert.equal(isNewerVersion('v2.0.2', '2.0.1'), true);
  assert.equal(isNewerVersion('v2.0.1', '2.0.1'), false);
});

test('uses immutable versioned installer URLs for each supported platform', () => {
  assert.equal(installerFileName('win32', '2.0.2'), 'pethop-2.0.2-setup.exe');
  assert.equal(installerFileName('darwin', '2.0.2'), 'pethop-2.0.2-universal.dmg');
  assert.equal(
    installerDownloadUrl('v2.0.2', 'win32'),
    'https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/v2.0.2/pethop-2.0.2-setup.exe',
  );
  assert.throws(() => installerFileName('linux', '2.0.2'), /not supported/);
});

test('accepts sha256 sidecars in standard checksum format only', () => {
  const digest = 'a'.repeat(64);
  assert.equal(parseChecksumDigest(`${digest}  pethop-2.0.2-setup.exe`), digest);
  assert.equal(parseChecksumDigest('not-a-checksum'), '');
});

test('reports download percentage and verification phases', async () => {
  const installer = Buffer.from('verified desktop installer');
  const digest = crypto.createHash('sha256').update(installer).digest('hex');
  const server = http.createServer((request, response) => {
    if (request.url.endsWith('.sha256')) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end(`${digest}  pethop-9.9.9-setup.exe`);
      return;
    }
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(installer.length)
    });
    response.end(installer);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previousRoot = process.env.PETHOP_DESKTOP_DOWNLOAD_ROOT;
  process.env.PETHOP_DESKTOP_DOWNLOAD_ROOT = `http://127.0.0.1:${server.address().port}`;
  const progress = [];
  let installerPath = '';
  try {
    installerPath = await downloadVerifiedInstaller('v9.9.9', 'win32', (event) => {
      progress.push({ ...event });
    });
  } finally {
    if (previousRoot === undefined) delete process.env.PETHOP_DESKTOP_DOWNLOAD_ROOT;
    else process.env.PETHOP_DESKTOP_DOWNLOAD_ROOT = previousRoot;
    if (installerPath) await fsp.rm(installerPath, { force: true });
    await new Promise((resolve) => server.close(resolve));
  }

  assert.equal(progress[0].phase, 'downloading');
  assert.equal(progress[0].percent, 0);
  assert.equal(progress.some((event) => event.phase === 'downloading' && event.percent === 100), true);
  assert.deepEqual(progress.slice(-2).map((event) => event.phase), ['verifying', 'ready']);
});
