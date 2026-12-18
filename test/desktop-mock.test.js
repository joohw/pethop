const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');
const service = fs.readFileSync(path.join(root, 'src', 'network-service.js'), 'utf8');
const preferences = fs.readFileSync(path.join(root, 'src', 'desktop-preferences.js'), 'utf8');
const machine = fs.readFileSync(path.join(root, 'src', 'pet-state-machine.js'), 'utf8');
const simulation = fs.readFileSync(path.join(root, 'src', 'interaction-controller.js'), 'utf8');
const launcher = fs.readFileSync(path.join(root, 'scripts', 'desktop-mock.mjs'), 'utf8');

test('desktop mock isolates its lock scope before requesting the Electron instance lock', () => {
  const setPathIndex = main.search(/app\.setPath\(\s*'userData'/);
  const lockIndex = main.indexOf('app.requestSingleInstanceLock()');

  assert.ok(setPathIndex >= 0);
  assert.ok(lockIndex > setPathIndex);
  assert.match(main, /pethop-desktop-mock-\$\{desktopMockId\}/);
  assert.match(preferences, /displayName: desktopMock \? `Mock \$\{desktopMockId\}`/);
});

test('desktop mock runs the production renderer hidden without tray, updates, or local server', () => {
  assert.match(main, /if \(!desktopMock\) overlay\.showInactive\(\)/);
  assert.doesNotMatch(main, /\bTray\b|createTray|trayMenuItems|refreshTrayMenu/);
  assert.match(main, /if \(!desktopMock\) updates\.maybeOfferDesktopUpdate\(\)/);
  assert.match(service, /if \(!smokeTest && !desktopMock\) \{[\s\S]*?networkManager\.startServer\(\)/);
  assert.match(service, /else if \(desktopMock\) \{[\s\S]*?networkManager\.connectRemoteServer/);
  assert.match(main, /DESKTOP_MOCK_RENDERER_READY/);
  assert.match(main, /DESKTOP_MOCK_PUBLISHING/);
  assert.match(main, /function showPrimaryInstance\(\) \{\s+if \(desktopMock\) return;/);
  assert.match(main, /additionalArguments: desktopMock \? \['--pethop-desktop-mock'\] : \[\]/);
  assert.match(preload, /isDesktopMock: process\.argv\.includes\('--pethop-desktop-mock'\)/);
  assert.match(renderer, /const desktopMockMode = Boolean\(window\.desktopPet\.isDesktopMock\)/);
  assert.match(renderer, /desktopMockMode\s+\? \(callback\) => setTimeout\(\(\) => callback\(performance\.now\(\)\), 1000 \/ 60\)/);
  assert.match(renderer, /requestFrame: requestRenderFrame/);
  assert.match(main, /contextIsolation: true,[\s\S]*?nodeIntegration: false,[\s\S]*?sandbox: true/);
});

test('desktop mock launcher starts the repository Electron entry with a stable id and target', () => {
  assert.match(launcher, /const electronPath = require\('electron'\)/);
  assert.match(launcher, /'--desktop-mock'/);
  assert.match(launcher, /`--mock-id=\$\{mockId\}`/);
  assert.match(launcher, /`--mock-connect=\$\{connectUrl\}`/);
  assert.match(launcher, /windowsHide: true/);
});

test('remote slingshot state transitions retain the active owner-side gesture', () => {
  assert.match(machine, /reason\.startsWith\('remote-grab'\) \|\|\s+reason\.startsWith\('remote-slingshot'\)/);
  assert.match(machine, /if \(!remoteInteractionTransition\) releaseRemoteGrab\(\)/);
  assert.match(simulation, /releaseRemoteGrab\(\) \{ remoteGrab = null; \}/);
});

test('remote slingshot release preserves launch velocity for the first physics step', () => {
  const start = simulation.indexOf('function finishReceivedRemoteSlingshot');
  const end = simulation.indexOf('function updateRemoteGrab', start);
  const release = simulation.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(release, /pendingRemoteGrabSpace\s*=\s*\{/);
  assert.match(release, /pendingRemoteGrabSpace = null/);
  assert.match(release, /launch\(velocity\.vx, velocity\.vy\)/);
});
