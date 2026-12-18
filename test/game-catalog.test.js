const test = require('node:test');
const assert = require('node:assert/strict');

const {
  NETWORK_GAME_IDS,
  gameLabel,
  isNetworkGame
} = require('../src/game-catalog');

test('game catalog exposes joinable games and their player-facing labels', () => {
  assert.deepEqual(NETWORK_GAME_IDS, ['runner', 'ski-adventure']);
  assert.equal(gameLabel('runner'), '跳跃模式');
  assert.equal(gameLabel('ski-adventure'), '滑雪大冒险');
  assert.equal(isNetworkGame('runner'), true);
  assert.equal(isNetworkGame('slingshot'), false);
  assert.equal(gameLabel('slingshot'), null);
  assert.equal(gameLabel('unknown'), null);
});
