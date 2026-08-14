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
  assert.match(renderer, /function isSkiAdventureActive/);
  assert.match(renderer, /phase: skiActive \? 'start' : 'trigger'/);
  assert.match(renderer, /if \(skiActive\) \{\s*gameRuntime\.input\(\{ control: 'jump', phase: 'stop' \}\);/);
  assert.doesNotMatch(renderer, /rotate-backward/);
  assert.doesNotMatch(renderer, /rotate-forward/);
});

test('games add local-only simulation players only behind the environment flag', () => {
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');

  assert.match(main,
    /simulatedPlayersEnabled: process\.env\.PETHOP_ENABLE_SIMULATED_PLAYERS === '1'/);
  assert.match(renderer,
    /desktop\.simulatedPlayersEnabled !== true[\s\S]*gameId !== 'runner'[\s\S]*gameId !== 'ski-adventure'/);
  assert.match(renderer,
    /ensureLocalSimulationActor\(petId,[\s\S]*displayName: '模拟玩家'/);
  assert.match(renderer, /obstacleCollisions: false/);
  assert.match(renderer,
    /handleInput\?\.\(\{ control: 'jump', phase: 'trigger' \}/);
  assert.match(renderer, /rotate-backward/);
  assert.match(renderer, /rotate-forward/);
  assert.match(renderer, /bot\.rotateStopAt = now \+ 260/);
  assert.match(renderer, /bot\.gameId === 'runner' \? 1200 : 1600/);
});
