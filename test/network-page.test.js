const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const networkPage = fs.readFileSync(
  path.join(__dirname, '..', 'ui', 'src', 'routes', 'NetworkPage.tsx'),
  'utf8'
);

test('room dialog cancel buttons never submit their forms', () => {
  for (const action of ['create-room', 'join-room']) {
    const cancelButton = new RegExp(
      `<Dialog\\.Close\\s+asChild>\\s*<Button\\s+variant="secondary"\\s+type="button"\\s+disabled=\\{pendingAction === '${action}'\\}`
    );
    assert.match(networkPage, cancelButton);
  }
});

test('petnet page displays the most recently connected room', () => {
  assert.match(networkPage, /getRecentPetnetRoom\(\)/);
  assert.match(networkPage, /recentRoom && !petnetRoomVisible/);
  assert.match(networkPage, />最近连接</);
  assert.match(networkPage, /再次加入/);
  assert.match(networkPage, /rejoinRecentPetnetRoom\(\)/);
});

test('direct petnet room connection is only displayed in development mode', () => {
  assert.match(networkPage, /const developmentMode = import\.meta\.env\.DEV;/);
  assert.match(
    networkPage,
    /developmentMode \? \(\s*<div className="network-card-section direct-petnet-room">/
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
  assert.match(networkPage, /setLanAddress\(lanResult\.url[\s\S]*?setMode\('lan'/);
  assert.doesNotMatch(networkPage, /onNavigate/);
  assert.doesNotMatch(networkPage, /window\.location\.hash|window\.pethopAdmin/);
});

test('LAN page reports incompatible discovered and manual connections', () => {
  assert.match(networkPage, /局域网'\}连接失败/);
  assert.match(networkPage, /通信协议不兼容（本机 v\$\{status\.identity\.protocolVersion\}，对方 v\$\{peer\.protocolVersion\}）/);
  assert.match(networkPage, /manualLanConnection\.error && !manualLanConnection\.reconnecting/);
});

test('invites switch the active network panel from LAN to room joining', () => {
  assert.match(networkPage, /function openRoomInvite[\s\S]*?setMode\('petnet'[\s\S]*?setJoinDialogOpen\(true/);
  assert.match(networkPage, /const removeRoomInvite = panelClient\.onRoomInvite/);
});

test('leaving a Petnet room is available outside development mode', () => {
  const leave = networkPage.indexOf('onClick={() => void disconnectPetnet()}');
  assert.ok(leave > 0 && leave < networkPage.indexOf('developmentMode ?'));
});
