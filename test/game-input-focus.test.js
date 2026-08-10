const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('game mode focuses the overlay for keyboard input and releases focus on exit', () => {
  const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');

  assert.match(preload, /setGameInputMode:.*game-input-mode/);
  assert.match(main, /ipcMain\.on\('game-input-mode'/);
  assert.match(main, /if \(Boolean\(active\)\) overlay\.focus\(\)/);
  assert.match(main, /else overlay\.blur\(\)/);
  assert.match(renderer, /startGameMode[\s\S]*setGameInputMode\(true\)/);
  assert.match(renderer, /restoreDefaultScene[\s\S]*setGameInputMode\(false\)/);
  assert.match(renderer, /rotate-backward/);
  assert.match(renderer, /rotate-forward/);
});

test('development runner adds a local-only jumping simulation player', () => {
  const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');

  assert.match(renderer,
    /desktop\.developmentMode !== true[\s\S]*ensureLocalSimulationActor\('development-runner-bot'/);
  assert.match(renderer, /displayName: '模拟玩家'/);
  assert.match(renderer, /obstacleCollisions: false/);
  assert.match(renderer,
    /handleInput\?\.\(\{ control: 'jump', phase: 'trigger' \}/);
  assert.match(renderer, /bot\.nextJumpAt = now \+ 1200/);
});
