const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const networkPage = fs.readFileSync(
  path.join(__dirname, '..', 'ui', 'src', 'routes', 'NetworkPage.svelte'),
  'utf8'
);

test('room dialog cancel buttons never submit their forms', () => {
  for (const action of ['create-room', 'join-room']) {
    const cancelButton = new RegExp(
      `<Dialog\\.Close\\s+class="button"\\s+type="button"\\s+disabled=\\{pendingAction === '${action}'\\}`
    );
    assert.match(networkPage, cancelButton);
  }
});

test('petnet page displays the most recently connected room', () => {
  assert.match(networkPage, /getRecentPetnetRoom\(\)/);
  assert.match(networkPage, /\{#if recentRoom && !petnetRoomVisible\}/);
  assert.match(networkPage, />最近连接</);
  assert.match(networkPage, /再次加入/);
  assert.match(networkPage, /rejoinRecentPetnetRoom\(\)/);
});

test('direct petnet room connection is only displayed in development mode', () => {
  assert.match(networkPage, /const developmentMode = import\.meta\.env\.DEV;/);
  assert.match(
    networkPage,
    /\{#if developmentMode\}\s*<div class="network-card-section direct-petnet-room">/
  );
});
