const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('HUD bundles expose the panel API without Node globals', async () => {
  const { build } = await import('vite');
  for (const mode of ['development', 'production']) {
    const result = await build({
      configFile: path.resolve(__dirname, '../ui/vite.config.mjs'),
      mode,
      logLevel: 'error',
      build: { write: false }
    });
    const [bundle] = Array.isArray(result) ? result : [result];
    const entry = bundle.output.find(item => item.isEntry);
    assert.equal(entry.fileName, 'hud-panels.js');
    const context = {};
    context.window = context;
    vm.runInNewContext(entry.code, context, { filename: entry.fileName });
    const api = context.PetHudPanels;
    assert.equal(typeof api.open, 'function');
    api.close();
    assert.equal(api.activePanelLayer(), null);
  }
});
