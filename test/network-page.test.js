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

test('LAN page accepts a bare IP address for manual connections', () => {
  assert.match(networkPage, /aria-label="局域网服务器地址"/);
  assert.match(networkPage, /placeholder="192\.168\.43\.135"/);
  assert.match(networkPage, /connectLanUrl\(lanAddress\)/);
  assert.match(networkPage, /disconnectLanUrl\(manualLanConnection\.url\)/);
});

test('petnet direct input routes addresses without a room path to LAN', () => {
  assert.match(networkPage, /if \(!address\.includes\('\/v1\/rooms\/'\)\)/);
  assert.match(networkPage, /const lanResult = await panelClient\.connectLanUrl\(address\)/);
  assert.match(networkPage, /onNavigate\('lan'\)/);
  assert.doesNotMatch(networkPage, /window\.location\.hash|window\.pethopAdmin/);
});

test('LAN page reports incompatible discovered and manual connections', () => {
  assert.match(networkPage, /局域网'\}连接失败/);
  assert.match(networkPage, /通信协议不兼容（本机 v\$\{status\.identity\.protocolVersion\}，对方 v\$\{peer\.protocolVersion\}）/);
  assert.match(networkPage, /manualLanConnection\.error && !manualLanConnection\.reconnecting/);
});
