const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const networkPage = fs.readFileSync(
  path.join(__dirname, '..', 'ui', 'src', 'routes', 'NetworkPage.svelte'),
  'utf8'
);

test('room dialog cancel buttons never submit their forms', () => {
  for (const action of ['create-room', 'join-room']) {
    const cancelButton = new RegExp(
      `<Dialog\\.Close\\s+class="button"\\s+type="button"\\s+disabled=\\{pendingAction === '${action}'\\}`
    );
    assert.match(networkPage, cancelButton);
  }
});
