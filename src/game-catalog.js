(function exposeGameCatalog(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetGameCatalog = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const GAME_DEFINITIONS = Object.freeze({
    runner: Object.freeze({
      id: 'runner',
      label: '跳跃模式',
      networked: true
    }),
    'ski-adventure': Object.freeze({
      id: 'ski-adventure',
      label: '滑雪大冒险',
      networked: true
    }),
    slingshot: Object.freeze({
      id: 'slingshot',
      label: '弹弓',
      networked: false
    })
  });

  const NETWORK_GAME_IDS = Object.freeze(
    Object.values(GAME_DEFINITIONS)
      .filter((definition) => definition.networked)
      .map((definition) => definition.id)
  );

  function gameDefinition(gameId) {
    return GAME_DEFINITIONS[gameId] || null;
  }

  function gameLabel(gameId) {
    return gameDefinition(gameId)?.label || null;
  }

  function isNetworkGame(gameId) {
    return Boolean(gameDefinition(gameId)?.networked);
  }

  return {
    GAME_DEFINITIONS,
    NETWORK_GAME_IDS,
    gameDefinition,
    gameLabel,
    isNetworkGame
  };
});
