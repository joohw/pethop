const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const main = read('src', 'main.js');
const renderer = read('src', 'renderer.js');
const preload = read('src', 'preload.js');
const managementPreload = read('src', 'management-preload.js');
const index = read('src', 'index.html');
const styles = read('src', 'styles.css');
const hudModel = read('src', 'hud-model.js');
const hud = read('src', 'hud.js');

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
  assert.match(managementPreload, /exposeInMainWorld\('pethopClient'/);

  assert.match(main, /new ClientControlCenter\(\{ getSnapshot: clientStateSnapshot \}\)/);
  assert.match(main, /ipcMain\.handle\('client:invoke'/);
  assert.match(main, /ipcMain\.handle\('client:snapshot'/);
  assert.match(main, /ipcMain\.on\('client:tool-state'/);
  assert.match(main, /ipcMain\.on\('client:provider-result'/);
  for (const method of [
    'tools.activate',
    'tools.cycle',
    'pet.activate',
    'display.activate',
    'management.open',
    'network.leave',
    'update.install',
    'app.quit'
  ]) {
    assert.match(main, new RegExp(`clientControl\\.register\\('${method.replace('.', '\\.')}'`));
  }
  assert.match(main, /function clientStateSnapshot\(\)[\s\S]*?version: app\.getVersion\(\)[\s\S]*?tools:[\s\S]*?pets:[\s\S]*?displays:[\s\S]*?network:[\s\S]*?update: desktopUpdateStatus\(\)/);
});

test('HUD is modeled as a channel-only surface with no Electron or renderer coupling', () => {
  assert.doesNotMatch(hudModel, /window\.desktopPet|window\.pethopClient|ipcRenderer|require\(['"]electron|sceneRuntime|startDefaultSlingshot/);
  assert.doesNotMatch(hud, /window\.desktopPet|window\.pethopClient|ipcRenderer|require\(['"]electron|sceneRuntime/);
  assert.doesNotMatch(hud, /data-hud-action="[^"]+"[\s\S]*?invoke\(/);
  assert.match(hudModel, /class HudModel/);
  assert.match(hudModel, /invoke \/ snapshot \/ subscribe/);
  assert.match(hud, /class PetHudView/);
  assert.match(hud, /MANAGEMENT_ACTIONS/);
});

test('the overlay includes the HUD surface and loads its modules before the renderer', () => {
  assert.match(index, /<div id="hud-root"><\/div>/);
  const toolsIndex = index.indexOf('src="client-tools.js"');
  const modelIndex = index.indexOf('src="hud-model.js"');
  const viewIndex = index.indexOf('src="hud.js"');
  const rendererIndex = index.indexOf('src="renderer.js"');
  assert.ok(toolsIndex > 0 && toolsIndex < modelIndex && modelIndex < viewIndex && viewIndex < rendererIndex);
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
  assert.match(renderer, /new window\.PetHud\.PetHudView\(\{ root: hudRoot, model \}\)/);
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
