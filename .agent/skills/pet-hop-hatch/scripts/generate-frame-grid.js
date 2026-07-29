#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const rows = [
  'idle',
  'move-right',
  'move-left',
  'move-up',
  'move-down',
  'hit',
  'dizzy',
  'sleep',
  'interact'
];
const cellWidth = 192;
const cellHeight = 208;
const columns = 8;
const width = cellWidth * columns;
const height = cellHeight * rows.length;

function outputPath(args) {
  const index = args.indexOf('--output');
  if (index >= 0 && args[index + 1]) return path.resolve(args[index + 1]);
  return path.resolve(__dirname, '..', 'assets', 'pethop-frame-grid.svg');
}

function svg() {
  const lines = [];
  for (let column = 0; column <= columns; column += 1) {
    const x = column * cellWidth;
    lines.push(`<path d="M${x} 0V${height}" class="grid"/>`);
  }
  for (let row = 0; row <= rows.length; row += 1) {
    const y = row * cellHeight;
    lines.push(`<path d="M0 ${y}H${width}" class="grid"/>`);
  }

  const labels = rows.flatMap((name, row) => {
    const y = row * cellHeight;
    return [
      `<text x="10" y="${y + 24}" class="row">${row} · ${name}</text>`,
      ...Array.from({ length: columns }, (_, column) =>
        `<text x="${column * cellWidth + cellWidth - 14}" y="${y + cellHeight - 12}" class="cell">${column}</text>`
      )
    ];
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#ff00ff" fill-opacity="0.08"/>
  <style>
    .grid { stroke: #ff2bd6; stroke-width: 2; fill: none; }
    .row { fill: #ffffff; stroke: #111827; stroke-width: 4; paint-order: stroke; font: 700 18px sans-serif; }
    .cell { fill: #ffffff; stroke: #111827; stroke-width: 3; paint-order: stroke; text-anchor: end; font: 700 15px monospace; }
  </style>
  ${lines.join('\n  ')}
  ${labels.join('\n  ')}
</svg>
`;
}

const destination = outputPath(process.argv.slice(2));
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, svg(), 'utf8');
console.log(destination);
