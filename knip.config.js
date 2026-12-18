const { readFileSync } = require('node:fs');
const path = require('node:path');

// The overlay loads classic scripts directly, outside the Vite dependency graph.
const html = readFileSync(path.join(__dirname, 'src/index.html'), 'utf8');
const overlay = Array.from(html.matchAll(/<script\s+src="([^"]+\.js)"/g), match => match[1])
  .filter(file => !file.startsWith('../'))
  .map(file => 'src/' + file);

module.exports = {
  // Scope Node test discovery to this package, excluding nested projects.
  node: false,
  // Tailwind is imported via CSS @import, outside Knip's JS dependency graph.
  ignoreDependencies: ['tailwindcss'],
  entry: [
    'src/preload.js', ...overlay,
    'ui/src/hud-panels.ts', 'ui/src/global.d.ts',
    'test/*.test.js', 'test/*.types.ts'
  ],
  project: [
    'src/**/*.{js,ts}', 'ui/src/**/*.{ts,tsx}',
    'scripts/**/*.{js,mjs}', 'test/**/*.{js,ts}',
    'server/{main-server,room-server}/**/*.js'
  ]
};
