const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const main = read('src', 'main.js');
const input = read('src', 'desktop-input.js');
const bridge = read('src', 'overlay-client-bridge.js');
const renderer = read('src', 'renderer.js');
const preload = read('src', 'preload.js');
const index = read('src', 'index.html');
const styles = read('src', 'styles.css');
const hudModel = read('src', 'hud-model.js');
const hud = read('src', 'hud.js');
const hudPanelHost = read('src', 'hud-panel-host.js');
const panelApp = read('ui', 'src', 'PanelApp.tsx');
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
  assert.match(bridge, /ipcMain\.handle\('client:invoke'/);
  assert.match(bridge, /ipcMain\.handle\('client:snapshot'/);
  assert.match(bridge, /ipcMain\.on\('client:tool-state'/);
  assert.match(bridge, /ipcMain\.on\('client:provider-result'/);
  assert.match(main, /for \(const service of \[pets, network, updates\]\) service\.register\(clientControl\)/);
  assert.match(main, /bindOverlayClient\(\{ clientControl, ipcMain/);
  assert.match(main, /function clientStateSnapshot\(\)[\s\S]*?version: app\.getVersion\(\)[\s\S]*?tools:[\s\S]*?pets:[\s\S]*?displays:[\s\S]*?network:[\s\S]*?update: updates\.desktopUpdateStatus\(\)/);
  assert.match(bridge, /clientControl\.onEvent\(\(event\) =>[\s\S]*?overlay\.webContents\.send\('client:event', event\)/);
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

test('the HUD is a horizontal bottom-centered surface with direct panel buttons', () => {
  assert.match(styles, /#hud-root \{[\s\S]*?position: fixed;[\s\S]*?left: 50%;[\s\S]*?transform: translate\(-50%, -100%\);/);
  assert.match(styles, /#hud-root\.is-ready/);
  assert.match(styles, /\.hud-bar \{[\s\S]*?display: flex;[\s\S]*?align-items: center;/);
  assert.match(styles, /\.hud-tools \{[\s\S]*?display: flex;/);
  assert.match(styles, /\.hud-tool\.is-active/);
  assert.match(styles, /\.hud-panel-button\[aria-expanded="true"\]/);
  assert.doesNotMatch(hud, /hud\.toggle-panel|控制中心|hud-network-dot/);
});

test('unchanged snapshots preserve the HUD button between pointer down and click', () => {
  const { PetHudView } = require('../src/hud');
  const { HudModel } = require('../src/hud-model');
  let writes = 0;
  const root = {
    classList: { toggle() {} },
    addEventListener() {},
    removeEventListener() {},
    set innerHTML(value) { writes++; }
  };
  const model = new HudModel({ client: { invoke() {}, snapshot() {}, subscribe() {} } });
  const view = new PetHudView({ root, model });
  model.applySnapshot({ revision: 1 });
  const initial = writes;
  model.applySnapshot({ revision: 2 });
  assert.equal(writes, initial);
  model.openPanel('network');
  assert.equal(writes, initial + 1);
  view.dispose();
});

test('renderer binds the HUD and tool provider to the unified channel without owning HUD DOM logic', () => {
  assert.match(input, /const desktopInteractionModes = window\.PetClientTools\.CLIENT_TOOLS\.map/);
  assert.match(input, /function handleClientProviderCommand[\s\S]*?tools\.activate[\s\S]*?tools\.cycle/);
  assert.match(renderer, /window\.desktopPet\.registerClientProvider\(handleClientProviderCommand\)/);
  assert.match(renderer, /new window\.PetHudModel\.HudModel\(\{ client: clientChannel \}\)/);
  assert.match(renderer, /new window\.PetHud\.PetHudView\(\{ root: hudRoot, model: hudModel \}\)/);
  assert.match(renderer, /new window\.PetHudPanelHost\.HudPanelHost\(\{[\s\S]*?root: hudPanelLayer,[\s\S]*?model: hudModel/);
  assert.match(renderer, /clientChannel\.subscribe\(\(snapshot\) => applyClientSnapshot\(snapshot\)\)/);
  assert.match(renderer, /function positionHud\(\)[\s\S]*?movementBounds\(display\)[\s\S]*?workArea[\s\S]*?hudView\.setAnchor\([\s\S]*?anchorArea\.width - 24/);
});

test('HUD hover participates in click-through arbitration and does not trigger pet input', () => {
  assert.match(input, /function hudHitTest\(x, y\)/);
  assert.match(input, /function hitTest\(x, y\) \{[\s\S]*?hudHitTest/);
  assert.match(input, /window\.addEventListener\('mousemove'[\s\S]*?hudHovered = hudHitTest/);
  assert.match(input, /window\.addEventListener\('wheel'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) return;/);
  assert.match(input, /window\.addEventListener\('mousedown'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) return;/);
  assert.match(input, /window\.addEventListener\('contextmenu'[\s\S]*?if \(hudHitTest\(event\.clientX, event\.clientY\)\) \{/);
  assert.match(hud, /this\.root\.addEventListener\('mousedown', this\.handleMouseDown\)/);
});

test('one overlay hosts independent HUD panels and no management window exists', () => {
  assert.match(main, /const HUD_PANELS = Object\.freeze\(\['pet', 'network', 'settings'\]\)/);
  assert.match(main, /function openHudPanel\(panel\)/);
  assert.match(main, /clientControl\?\.publishEvent\('hud\.open-panel', \{ panel \}\)/);
  assert.doesNotMatch(main, /new BrowserWindow\([\s\S]*?management-preload|showManagementWindow/);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'index.html')), false);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'src', 'App.tsx')), false);
  assert.equal(fs.existsSync(path.join(root, 'ui', 'src', 'main.ts')), false);
  assert.match(main, /overlay\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  assert.match(panelApp, /className="hud-panel-shell"/);
  assert.doesNotMatch(panelApp, /panel-close|XIcon/);
  assert.match(panelApp, /if \(event.target === event.currentTarget\) onClose\(\)/);
  assert.match(panelApp, /panel === 'pet'[\s\S]*?<PetsPanel/);
  assert.match(panelApp, /panel === 'network'[\s\S]*?<NetworkPage/);
  assert.match(panelApp, /panel === 'settings'[\s\S]*?<SettingsPage/);
  assert.doesNotMatch(panelApp, /onOpenPanel|panel === '(pets|petnet|lan)'/);
  assert.match(main, /if \(pendingRoomInvite\) openHudPanel\('network'\)/);
  const pets = read('ui', 'src', 'routes', 'PetsPanel.tsx');
  assert.match(pets, /<PetsPage/);
  assert.doesNotMatch(pets, /PetProfilePage|panel-sections/);
  const carousel = read('ui', 'src', 'routes', 'PetsPage.tsx');
  assert.equal(carousel.match(/<PetPreview /g)?.length, 1);
  assert.match(carousel, /browse\(-1\)/);
  assert.match(carousel, /browse\(1\)/);
  assert.match(carousel, /disabled=\{pet.selected \|\| !!pendingKey\}/);
  assert.match(panelClient, /invoke\('display\.activate'/);
  assert.match(panelClient, /invoke\('app\.quit'/);
});

test('HUD panel host mounts the React bundle into an isolated shadow layer', () => {
  const hudPanels = read('ui', 'src', 'hud-panels.ts');
  assert.match(hudPanels, /attachShadow\(\{ mode: 'open' \}\)/);
  assert.match(hudPanels, /import panelCss from '\.\/app\.css\?inline'/);
  assert.match(hudPanels, /createElement\('style'\)/);
  assert.match(hudPanels, /if \(!mountedPanel \|\| activeLayer !== options\.layer\) \{\s*closePanel\(\);[\s\S]*?createRoot\(mountTarget\);\s*\}\s*mountedPanel\.render/);
  assert.doesNotMatch(panelApp, /key=\{panel\}/);
  assert.match(hudPanels, /panel\?\.unmount\(\)/);
  assert.match(hudPanels, /export function open\(options: OpenPanelOptions\)/);
  assert.match(hudPanels, /export function close\(\): void/);
  assert.match(hudPanelHost, /this\.api\.open\(\{[\s\S]*?layer: this\.root,[\s\S]*?panel,/);
  assert.match(panelClient, /invoke\('pets\.list'\)|invoke\(method/);
  assert.match(panelClient, /invoke\('network\.getStatus'\)|invoke\(method/);
  assert.match(panelClient, /pathForFile\(file\)/);
  for (const route of ['SettingsPage', 'PetProfilePage', 'PetsPage', 'PetDetailPage', 'NetworkPage']) {
    const source = read('ui', 'src', 'routes', `${route}.tsx`);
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
