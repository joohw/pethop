const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const main = read('src', 'main.js');
const renderer = read('src', 'renderer.js');
const preload = read('src', 'preload.js');
const index = read('src', 'index.html');
const styles = read('src', 'styles.css');
const hudModel = read('src', 'hud-model.js');
const hud = read('src', 'hud.js');
const hudPanelHost = read('src', 'hud-panel-host.js');
const panelApp = read('ui', 'src', 'PanelApp.svelte');
const panelClient = read('ui', 'src', 'lib', 'panel-client.ts');

test('the tray is fully removed and HUD is the primary overlay control surface', () => {
  assert.doesNotMatch(main, /\bTray\b|nativeImage|\btray\b|createTray|trayMenuItems|refreshTrayMenu/);
  assert.match(main, /setupClientControl\(\);/);
  assert.match(main, /\/\/ The HUD overlay is the primary client surface/);
  assert.match(main, /overlay\.on\('close'[\s\S]*?event\.preventDefault\(\);[\s\S]*?app\.quit\(\);/);
});

test('the unified client channel is bridged by preload and hosted by the main process', () => {
  assert.match(preload, /exposeInMainWorld\('pethopClient',[\s\S]*?invoke:[\s\S]*?snapshot:[\s\S]*?subscribe:/);
  assert.match(preload, /registerClientProvider/);
  assert.match(preload, /reportClientToolState/);
  assert.match(preload, /client:provider-command/);
  assert.match(preload, /client:provider-result/);
  assert.equal(fs.existsSync(path.join(root, 'src', 'management-preload.js')), false);
  assert.match(preload, /pathForFile: \(file\) => webUtils\.getPathForFile\(file\)/);

  assert.match(main, /new ClientControlCenter\(\{ getSnapshot: clientStateSnapshot \}\)/);
  assert.match(main, /ipcMain\.handle\('client:invoke'/);
  assert.match(main, /ipcMain\.handle\('client:snapshot'/);
  assert.match(main, /ipcMain\.on\('client:tool-state'/);
  assert.match(main, /ipcMain\.on\('client:provider-result'/);
  for (const method of [
    'tools.activate',
    'tools.cycle',
    'pet.activate',
    'pet.remove',
    'pets.list',
    'pets.import',
    'pets.importFile',
    'settings.get',
    'settings.setAvoidSystemBars',
    'display.activate',
    'network.getStatus',
    'network.setLanDiscoveryEnabled',
    'network.setDisplayName',
    'network.connectLanPeer',
    'network.disconnectLanPeer',
    'network.connectLanUrl',
    'network.disconnectLanUrl',
    'network.connectPetnetUrl',
    'network.disconnectPetnet',
    'network.getRecentRoom',
    'network.rejoinRecentRoom',
    'network.createRoom',
    'network.joinRoom',
    'network.removeRoomPassword',
    'network.copyRoomInvite',
    'network.consumeRoomInvite',
    'network.leave',
    'update.install',
    'app.quit'
  ]) {
    assert.match(main, new RegExp(`clientControl\\.register\\('${method.replace('.', '\\.')}'`));
  }
  assert.match(main, /function clientStateSnapshot\(\)[\s\S]*?version: app\.getVersion\(\)[\s\S]*?tools:[\s\S]*?pets:[\s\S]*?displays:[\s\S]*?network:[\s\S]*?update: desktopUpdateStatus\(\)/);
  assert.match(main, /clientControl\.onEvent\(\(event\) =>[\s\S]*?overlay\.webContents\.send\('client:event', event\)/);
  assert.doesNotMatch(main, /managementWindow|management-preload|pethopAdmin/);
});

test('HUD is modeled as a channel-only surface with no Electron or renderer coupling', () => {
  assert.doesNotMatch(hudModel, /window\.desktopPet|window\.pethopClient|ipcRenderer|require\(['"]electron|sceneRuntime|startDefaultSlingshot/);
  assert.doesNotMatch(hud, /window\.desktopPet|window\.pethopClient|ipcRenderer|require\(['"]electron|sceneRuntime/);
  assert.doesNotMatch(hud, /data-hud-action="[^"]+"[\s\S]*?invoke\(/);
  assert.match(hudModel, /class HudModel/);
  assert.match(hudModel, /invoke \/ snapshot \/ subscribe/);
  assert.match(hud, /class PetHudView/);
  assert.match(hud, /PANEL_ACTIONS/);
  assert.match(hud, /data-hud-action="panel\.open"/);
  assert.doesNotMatch(hud, /MANAGEMENT_ACTIONS|management\.open/);
});

test('the overlay includes the HUD surface and loads its modules before the renderer', () => {
  assert.match(index, /<div id="hud-root"><\/div>/);
  assert.match(index, /<div id="hud-panel-layer" aria-hidden="true"><\/div>/);
  const toolsIndex = index.indexOf('src="client-tools.js"');
  const modelIndex = index.indexOf('src="hud-model.js"');
  const viewIndex = index.indexOf('src="hud.js"');
  const hostIndex = index.indexOf('src="hud-panel-host.js"');
  const panelsIndex = index.indexOf('src="../ui-dist/hud-panels.js"');
  const rendererIndex = index.indexOf('src="renderer.js"');
  assert.ok(toolsIndex > 0 && toolsIndex < modelIndex && modelIndex < viewIndex &&
    viewIndex < hostIndex && hostIndex < panelsIndex && panelsIndex < rendererIndex);
});

test('the HUD is a horizontal bottom-centered surface with an upward panel', () => {
  assert.match(styles, /#hud-root \{[\s\S]*?position: fixed;[\s\S]*?left: 50%;[\s\S]*?transform: translate\(-50%, -100%\);/);
  assert.match(styles, /#hud-root\.is-ready/);
  assert.match(styles, /\.hud-bar \{[\s\S]*?display: flex;[\s\S]*?align-items: center;/);
  assert.match(styles, /\.hud-tools \{[\s\S]*?display: flex;/);
  assert.match(styles, /\.hud-tool\.is-active/);
  assert.match(styles, /\.hud-panel \{/);
});

test('renderer binds the HUD and tool provider to the unified channel without owning HUD DOM logic', () => {
  assert.match(renderer, /const desktopInteractionModes = window\.PetClientTools\.CLIENT_TOOLS\.map/);
  assert.match(renderer, /function handleClientProviderCommand[\s\S]*?tools\.activate[\s\S]*?tools\.cycle/);
  assert.match(renderer, /window\.desktopPet\.registerClientProvider\(handleClientProviderCommand\)/);
  assert.match(renderer, /new window\.PetHudModel\.HudModel\(\{ client: clientChannel \}\)/);
  assert.match(renderer, /new window\.PetHud\.PetHudView\(\{ root: hudRoot, model: hudModel \}\)/);
  assert.match(renderer, /new window\.PetHudPanelHost\.HudPanelHost\(\{[\s\S]*?root: hudPanelLayer,[\s\S]*?model: hudModel/);
  assert.match(renderer, /clientChannel\.subscribe\(\(snapshot\) => applyClientSnapshot\(snapshot\)\)/);
  assert.match(renderer, /function positionHud\(\)[\s\S]*?movementBounds\(display\)[\s\S]*?workArea[\s\S]*?hudView\.setAnchor\([\s\S]*?anchorArea\.width - 24/);
});

test('HUD hover participates in click-through arbitration and does not trigger pet input', () => {
  assert.match(renderer, /function hudHitTest\(x, y\)/);
  assert.match(renderer, /function hitTest\(x, y\) \{[\s\S]*?hudHitTest/);
  assert.match(renderer, /window\.addEventListener\('mousemove'[\s\S]*?hudHovered = hudHitTest/);
  assert.match(renderer, /window\.addEventListener\('wheel'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) return;/);
  assert.match(renderer, /window\.addEventListener\('mousedown'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) return;/);
  assert.match(renderer, /window\.addEventListener\('contextmenu'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) \{/);
  assert.match(hud, /this\.root\.addEventListener\('mousedown', this\.handleMouseDown\)/);
});

test('one overlay hosts independent HUD panels and no management window exists', () => {
  assert.match(main, /const HUD_PANELS = Object\.freeze\(\['petnet', 'lan', 'pet', 'pets', 'settings'\]\)/);
  assert.match(main, /function openHudPanel\(panel\)/);
  assert.match(main, /clientControl\?\.publishEvent\('hud\.open-panel', \{ panel \}\)/);
  assert.doesNotMatch(main, /new BrowserWindow\([\s\S]*?management-preload|showManagementWindow/);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'index.html')), false);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'src', 'App.svelte')), false);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'src', 'main.ts')), false);
  assert.match(main, /overlay\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  assert.match(panelApp, /class="hud-panel-shell"/);
  assert.match(panelApp, /class="panel-close"/);
  assert.match(panelApp, /NetworkPage[\s\S]*?PetProfilePage[\s\S]*?PetsPanel[\s\S]*?SettingsPage/);
});

test('HUD panel host mounts the Svelte bundle into an isolated shadow layer', () => {
  const hudPanels = read('ui', 'src', 'hud-panels.ts');
  assert.match(hudPanels, /attachShadow\(\{ mode: 'open' \}\)/);
  assert.match(hudPanels, /import panelCss from '\.\/app\.css\?inline'/);
  assert.match(hudPanels, /createElement\('style'\)/);
  assert.match(hudPanels, /mount\(PanelApp/);
  assert.match(hudPanels, /unmount\(panel, \{ outro: false \}\)/);
  assert.match(hudPanels, /export function open\(options: OpenPanelOptions\)/);
  assert.match(hudPanels, /export function close\(\): void/);
  assert.match(hudPanelHost, /this\.api\.open\(\{[\s\S]*?layer: this\.root,[\s\S]*?panel,/);
  assert.match(panelClient, /invoke\('pets\.list'\)|invoke\(method/);
  assert.match(panelClient, /invoke\('network\.getStatus'\)|invoke\(method/);
  assert.match(panelClient, /pathForFile\(file\)/);
  for (const route of ['SettingsPage', 'PetProfilePage', 'PetsPage', 'PetDetailPage', 'NetworkPage']) {
    const source = read('ui', 'src', 'routes', `${route}.svelte`);
    assert.doesNotMatch(source, /window\.pethopAdmin|window\.location\.hash/);
  }
});

test('dev tooling builds HUD panels in watch mode without a standalone UI server', () => {
  const devScript = read('scripts', 'dev.mjs');
  const manifest = JSON.parse(read('package.json'));
  assert.doesNotMatch(devScript, /PETHOP_UI_DEV_URL|uiUrl|--port/);
  assert.match(devScript, /'build', '--config', 'ui\/vite\.config\.mjs', '--mode', 'development', '--watch'/);
  assert.match(devScript, /watchUiOutput/);
  assert.match(manifest.scripts['dev:ui'], /vite build --config ui\/vite\.config\.mjs --mode development --watch/);
  assert.doesNotMatch(manifest.scripts.check, /management-preload/);
  assert.match(manifest.scripts.check, /node --check src\/hud-panel-host\.js/);
});
