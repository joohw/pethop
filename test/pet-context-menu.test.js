const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
const menuStart = mainSource.indexOf('function petContextMenuItems()');
const menuEnd = mainSource.indexOf("\nlisten(ipcMain, 'pointer-mode'", menuStart);
const petContextMenu = mainSource.slice(menuStart, menuEnd);

test('pet context menu groups package management above networking without import duplication', () => {
  const packageManagement = petContextMenu.indexOf("label: '宠物包管理'");
  const firstSeparator = petContextMenu.indexOf("{ type: 'separator' }");
  const petnet = petContextMenu.indexOf("label: '宠联网'");

  assert.ok(menuStart >= 0 && menuEnd > menuStart);
  assert.ok(packageManagement >= 0);
  assert.ok(packageManagement < firstSeparator);
  assert.ok(firstSeparator < petnet);
  assert.doesNotMatch(petContextMenu, /导入宠物包/);
});
