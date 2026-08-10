const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');

function pngMetadata(filename) {
  const bytes = fs.readFileSync(path.join(root, 'assets', 'cursors', filename));
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25]
  };
}

test('pet cursor assets are compact transparent PNGs', () => {
  assert.deepEqual(pngMetadata('pet-grab.png'), { width: 48, height: 48, colorType: 6 });
  assert.deepEqual(pngMetadata('pet-grabbing.png'), { width: 48, height: 48, colorType: 6 });
});

test('local pet hover and drag toggle custom grab cursor states', () => {
  assert.match(styles, /assets\/cursors\/pet-grab\.png/);
  assert.match(styles, /assets\/cursors\/pet-grabbing\.png/);
  assert.match(renderer, /'pet-cursor-hover'/);
  assert.match(renderer, /'pet-cursor-grabbing'/);
  assert.match(renderer, /!updatePromptHovered && petHovered && !pointerMode/);
});

test('local pet hover and pointer drag display the happy package pose', () => {
  assert.match(renderer, /function displayBasePoseForState\(state\)/);
  assert.match(renderer, /capabilities\.hoverPose && petHovered && !pointerMode/);
  assert.match(renderer, /capabilities\.dragPose && pointerMode === 'pet'/);
  assert.match(renderer, /interactionPoseActive\(\) \? 'interact' : basePoseForState\(state\)/);
  assert.match(renderer, /if \(hoverInteractionPaused\(\)\) \{[\s\S]*?pet\.prevX = pet\.x;[\s\S]*?return;/);
  assert.doesNotMatch(renderer, /fsm\.transition\(State\.HAPPY/);
});

test('hover and pointer input consult state capabilities before changing presentation or motion', () => {
  assert.match(renderer, /PetStateModel\.capabilitiesFor\(fsm\.state\)\.pointerAction/);
  assert.match(renderer, /if \(!pointerAction\) return;/);
  assert.match(renderer, /capabilities\.pauseOnHover && interactionPoseActive\(\)/);
});
