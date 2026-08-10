const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const networkManager = fs.readFileSync(path.join(root, 'src', 'network-manager.js'), 'utf8');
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
  assert.match(renderer, /!updatePromptHovered && !pointerMode && \(/);
  assert.match(renderer, /\(petHovered && Boolean\(pointerAction\)\) \|\| Boolean\(remoteHovered\)/);
});

test('local pet hover and pointer drag display the happy package pose', () => {
  assert.match(renderer, /function displayBasePoseForState\(state\)/);
  assert.match(renderer, /capabilities\.hoverPose && petHovered && !pointerMode/);
  assert.match(renderer, /capabilities\.dragPose && pointerMode === 'pet'/);
  assert.match(renderer, /interactionPoseActive\(\) \? 'interact' : basePoseForState\(state\)/);
  assert.match(renderer, /if \(!remoteGrab && hoverInteractionPaused\(\)\) \{[\s\S]*?pet\.prevX = pet\.x;[\s\S]*?return;/);
  assert.doesNotMatch(renderer, /fsm\.transition\(State\.HAPPY/);
});

test('hover and pointer input consult state capabilities before changing presentation or motion', () => {
  assert.match(renderer, /PetStateModel\.capabilitiesFor\(fsm\.state\)\.pointerAction/);
  assert.match(renderer, /if \(!pointerAction\) return;/);
  assert.match(renderer, /capabilities\.pauseOnHover && interactionPoseActive\(\)/);
});

test('remote pet dragging uses a bounded grab gesture instead of a menu action', () => {
  assert.match(renderer, /const REMOTE_GRAB_MAX_DURATION_MS = 2000/);
  assert.match(renderer, /beginRemoteGrab\(event, remote\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('start'\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('change'\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('stop'\)/);
  assert.match(renderer, /function queueRemoteGrabChange\(\)/);
  assert.match(renderer, /gesture\.changePending = true/);
  assert.match(renderer, /setTimeout\(flushRemoteGrabChange, remaining\)/);
  assert.match(renderer, /function finishRemoteGrabGesture\(\)[\s\S]*?cancelPendingRemoteGrabChange\(\);[\s\S]*?sendRemoteGrabPhase\('stop'\)/);
  assert.doesNotMatch(renderer, /function finishRemoteGrabGesture\(\)[\s\S]*?sendRemoteGrabPhase\('change'\);[\s\S]*?sendRemoteGrabPhase\('stop'\)/);
  assert.match(renderer, /function endPointer\(event\)[\s\S]*?updateRemoteGrabPoint\(event\.clientX, event\.clientY\);[\s\S]*?finishRemoteGrabGesture\(\)/);
  assert.match(renderer, /sendInteraction\(gesture\.targetPetId, 'grab',[\s\S]*?phase,[\s\S]*?space: gesture\.space/);
  assert.match(renderer, /event\.phase === 'stop'[\s\S]*?remoteGrab\.space = event\.space/);
  assert.match(networkManager, /grabId: payload\?\.grabId,[\s\S]*?phase: payload\?\.phase,[\s\S]*?space: payload\?\.space/);
  assert.match(renderer, /function remoteGrabAnchorSpace[\s\S]*?const collider = remote\.collider \|\| petCollider/);
  assert.match(renderer, /\{ x: anchorX, y: anchorY \}/);
  assert.match(renderer, /startSpace: \{ \.\.\.desktopStartSpace \}/);
  assert.match(renderer, /startPointer: \{ x: event\.clientX, y: event\.clientY \}/);
  assert.match(renderer, /PetScreenSpace\.relativeAfterPointerDelta\(/);
  assert.match(renderer, /x: canvasX - remoteGrabGesture\.startPointer\.x/);
  assert.match(renderer, /y: canvasY - remoteGrabGesture\.startPointer\.y/);
  assert.match(renderer, /Number\(snapshot\.seq\) > preview\.afterSeq/);
  assert.match(renderer, /remote\.motionSamples = remote\.motionSamples\.slice\(-1\)/);
  assert.doesNotMatch(renderer, /releasedRemoteGrabPreview\.expiresAt/);
  assert.match(renderer, /pendingRemoteGrabSpace = \{\s*u: remoteGrab\.space\.u,\s*v: remoteGrab\.space\.v/);
  assert.match(renderer, /const space = pendingRemoteGrabSpace[\s\S]*?u: pendingRemoteGrabSpace\.u,[\s\S]*?v: pendingRemoteGrabSpace\.v/);
  assert.match(renderer, /publishSnapshot\([\s\S]*?pendingRemoteGrabSpace = null/);
  assert.match(renderer, /function finishReceivedRemoteGrab[\s\S]*?movePointToDisplay\(pet, remoteGrab\.space, selectedDisplay\(\)\)[\s\S]*?fsm\.transition\(State\.IDLE, reason\)/);
  assert.match(renderer, /function updateDefaultDesktopTick\(dt\) \{\s*if \(pendingRemoteGrabSpace\)[\s\S]*?movePointToDisplay\(pet, pendingRemoteGrabSpace, selectedDisplay\(\)\)/);
  assert.match(renderer, /worldCanvas\.canvasToWorld\(\{ x, y \}\)/);
  assert.match(renderer, /mode: sceneGrab \? 'scene' : 'desktop'/);
  assert.match(renderer, /gameRuntime\.targetInput\(gesture\.targetPetId,[\s\S]*?control: 'pet-grab'/);
  assert.match(renderer, /remoteGrabGesture\.point = \{\s*x: pointer\.x - dragOffset\.x,\s*y: pointer\.y - dragOffset\.y/);
  assert.match(renderer, /function prepareSceneDraw\(\) \{\s*syncWorldCamera\(\);\s*if \(updateSceneRemoteGrabPoint\(previousPointer\.x, previousPointer\.y\)\)[\s\S]*?queueRemoteGrabChange\(\)/);
  assert.match(renderer, /data: \{\s*grabId: gesture\.grabId,\s*x: gesture\.point\.x,\s*y: gesture\.point\.y/);
  assert.match(renderer, /anchorU: gesture\.anchor\.u,\s*anchorV: gesture\.anchor\.v/);
  assert.match(renderer, /function sceneGrabAnchorGeometry\(remote\)/);
  assert.match(renderer, /sceneCenterFromGrabAnchor\(gesture\)/);
  assert.match(renderer, /releasedRemoteGrabPreview = remoteGrabGesture\.mode === 'scene'/);
  assert.doesNotMatch(renderer, /canvasPoint/);
  assert.match(renderer, /point: \{ \.\.\.remoteGrabGesture\.point \}/);
  assert.match(renderer, /actor\?\.state\?\.sceneGrab\?\.grabId === preview\.grabId/);
  assert.match(renderer, /remote\.motionSamples = remote\.motionSamples\.slice\(-1\)/);
  assert.doesNotMatch(main, /interact\('grab'\)/);
});
