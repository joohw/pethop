const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');
const petCanvasRenderer = fs.readFileSync(
  path.join(root, 'src', 'pet-canvas-renderer.js'),
  'utf8'
);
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
  assert.deepEqual(pngMetadata('pet-punch.png'), { width: 48, height: 48, colorType: 6 });
  assert.deepEqual(pngMetadata('pet-heart.png'), { width: 48, height: 48, colorType: 6 });
  assert.deepEqual(pngMetadata('pet-feed.png'), { width: 48, height: 48, colorType: 6 });
  assert.deepEqual(pngMetadata('pet-slingshot.png'), { width: 48, height: 48, colorType: 6 });
});

test('local pet hover and drag toggle custom grab cursor states', () => {
  assert.match(styles, /assets\/cursors\/pet-grab\.png/);
  assert.match(styles, /assets\/cursors\/pet-grabbing\.png/);
  assert.match(renderer, /'pet-cursor-hover'/);
  assert.match(renderer, /'pet-cursor-grabbing'/);
  assert.match(renderer, /!updatePromptHovered && !pointerMode && \(/);
  assert.match(renderer, /\(petHovered && Boolean\(pointerAction\) && !desktopMode\) \|\|\s*desktopMode\?\.action === 'grab'/);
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

test('remote pet dragging lasts until release instead of a time limit', () => {
  assert.doesNotMatch(renderer, /REMOTE_GRAB_MAX_DURATION_MS/);
  assert.match(renderer, /beginRemoteGrab\(event, remote\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('start'\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('change'\)/);
  assert.match(renderer, /sendRemoteGrabPhase\('stop'\)/);
  assert.match(renderer, /function queueRemoteGrabChange\(\)/);
  assert.match(renderer, /gesture\.changePending = true/);
  assert.match(renderer, /setTimeout\(flushRemoteGrabChange, remaining\)/);
  assert.match(renderer, /function finishRemoteGrabGesture\(\)[\s\S]*?cancelPendingRemoteGrabChange\(\);[\s\S]*?sendRemoteGrabPhase\('stop'\)/);
  assert.match(renderer, /if \(action === 'slingshot'\) \{\s*remoteGrabTimer = setTimeout/);
  assert.doesNotMatch(renderer, /remote-grab-timeout/);
  assert.doesNotMatch(renderer, /function finishRemoteGrabGesture\(\)[\s\S]*?sendRemoteGrabPhase\('change'\);[\s\S]*?sendRemoteGrabPhase\('stop'\)/);
  assert.match(renderer, /function endPointer\(event\)[\s\S]*?updateRemoteGrabPoint\(event\.clientX, event\.clientY\);[\s\S]*?finishRemoteGrabGesture\(\)/);
  assert.match(renderer, /sendInteraction\(gesture\.targetPetId, gesture\.action,[\s\S]*?phase,[\s\S]*?space: gesture\.space/);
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

test('hit reactions preserve local and remote sprite scale', () => {
  assert.match(renderer, /const hitPoseStates = new Set\(\[[\s\S]*?State\.IMPACT[\s\S]*?State\.PUNCHED_LEFT[\s\S]*?State\.PUNCHED_RIGHT/);
  assert.match(renderer, /pet\.squish > 0 && !hitPoseStates\.has\(fsm\.state\)/);
  assert.match(renderer, /pet\.squish = 0;\s*const punchState/);
  assert.match(renderer, /else if \(speed > 150\) \{\s*pet\.squish = 0;\s*fsm\.transition\(State\.IMPACT/);
  assert.doesNotMatch(renderer, /pose\.sx = 1\.15|pose\.sy = 0\.83|pose\.sx = 1\.18|pose\.sy = 0\.8/);
  assert.match(petCanvasRenderer, /rotation: renderedRotation \+ hitReaction \* 0\.12/);
  assert.match(petCanvasRenderer, /scaleX: sceneScaleX,\s*scaleY: sceneScaleY/);
  assert.doesNotMatch(petCanvasRenderer, /scale[XY]: sceneScale[XY] \* \(1 [+-] hitReaction/);
});

test('desktop interactions cycle between grab, punch, heart, and slingshot with the wheel', () => {
  assert.match(renderer, /const desktopInteractionModes = \[[\s\S]*?action: 'grab'[\s\S]*?action: 'punch'[\s\S]*?action: 'heart'[\s\S]*?action: 'slingshot'/);
  assert.match(renderer, /window\.addEventListener\('wheel',[\s\S]*?cycleDesktopInteractionMode/);
  assert.match(renderer, /isDefaultDesktopRemote\(remote\)/);
  assert.match(renderer, /activateDesktopInteraction\(event, remote\)/);
  assert.match(renderer, /sendInteraction\(remote\.petId, mode\.action\)/);
  assert.match(renderer, /applyLocalDesktopInteraction\(mode\.action, event\.clientX, 'local'\)/);
  assert.match(styles, /pet-cursor-punch/);
  assert.match(styles, /pet-cursor-heart/);
  assert.match(styles, /pet-cursor-slingshot/);
  assert.match(styles, /assets\/cursors\/pet-punch\.png/);
  assert.match(styles, /assets\/cursors\/pet-heart\.png/);
  assert.match(styles, /assets\/cursors\/pet-slingshot\.png/);
  assert.match(renderer, /'pet-cursor-slingshot'[\s\S]*?desktopMode\?\.action === 'slingshot'/);
  assert.doesNotMatch(renderer, /showHint\(`互动：\$\{mode\.label\}/);
});

test('local punch keeps its return target long enough to play the hit animation', () => {
  assert.match(renderer, /reason !== 'local-punch'/);
  assert.match(renderer, /applyLocalDesktopInteraction\(mode\.action, event\.clientX, 'local'\)/);
  assert.match(renderer, /fsm\.transition\(punchState, `\$\{source\}-punch`\)/);
  assert.match(renderer, /if \(fsm\.age < PUNCH_KNOCKBACK_DURATION\) return/);
});

test('hit and heart reactions reject hover, input, interactions, and state interruption', () => {
  assert.match(renderer, /function hitReactionActive\(\) \{\s*return Boolean\(punchReturnTarget\) \|\| hitPoseStates\.has\(fsm\.state\)/);
  assert.match(renderer, /function exclusiveReactionActive\(\) \{\s*return hitReactionActive\(\) \|\| fsm\.state === State\.HEART/);
  assert.match(renderer, /function interactionPoseActive\(\) \{[\s\S]*?if \(exclusiveReactionActive\(\)\) return false/);
  assert.match(renderer, /function isDesktopInteractionLocked\(\) \{\s*return slingshotActive \|\| exclusiveReactionActive\(\)/);
  assert.match(renderer, /function applyInteraction\(event\) \{[\s\S]*?if \(event\.targetLocal\) \{\s*if \(exclusiveReactionActive\(\)\) return/);
  assert.match(renderer, /function applyLocalDesktopInteraction\(action, actorX, source = 'local'\) \{\s*if \(exclusiveReactionActive\(\)\) return false/);
  assert.match(renderer, /reason !== 'punch-return-start'\) \{\s*return false/);
  assert.doesNotMatch(renderer, /reason !== 'punch-return-start'\) \{\s*punchReturnTarget = null/);
  assert.match(renderer, /this\.state === State\.HEART[\s\S]*?this\.age <= HEART_REACTION_DURATION[\s\S]*?return false/);
  assert.match(renderer, /heartActiveBeforeUpdate && fsm\.state !== State\.HEART[\s\S]*?resetDesktopInteractionMode\(\)/);
  assert.match(renderer, /function movePunchReturn\(dt\)[\s\S]*?punchReturnTarget = null;[\s\S]*?resetDesktopInteractionMode\(\)/);
  assert.match(styles, /html\.pet-cursor-default[\s\S]*?cursor: default/);
  assert.match(renderer, /root\.classList\.toggle\('pet-cursor-default', exclusiveReaction\)/);
});

test('heart is a one-shot desktop tool that restores grab after use', () => {
  assert.match(renderer, /function activateDesktopInteraction\(event, remote = null\)[\s\S]*?if \(mode\.action === 'heart'\) resetDesktopInteractionMode\(\)/);
});

test('exclusive reactions and slingshot lock desktop tools and restore grab when complete', () => {
  assert.match(renderer, /function isDesktopInteractionLocked\(\) \{\s*return slingshotActive \|\| exclusiveReactionActive\(\)/);
  assert.match(renderer, /if \(exclusiveReactionActive\(\)\) return/);
  assert.match(renderer, /pointerMode \|\|\s*isDesktopInteractionLocked\(\)\) return/);
  assert.match(renderer, /mode\.action === 'slingshot'[\s\S]*?startDefaultSlingshot\(\)/);
  assert.match(renderer, /function resetDesktopInteractionMode\(\)[\s\S]*?desktopInteractionModeIndex = 0/);
  assert.match(renderer, /punch-return-start'\);\s*resetDesktopInteractionMode\(\)/);
  assert.match(renderer, /slingshot-walk-returned'\);\s*resetDesktopInteractionMode\(\)/);
  assert.doesNotMatch(main, /function slingshotMenuItem\(\)/);
});

test('slingshot can grab and launch a remote desktop pet through owner authority', () => {
  assert.match(renderer, /beginRemoteGrab\(event, remote, 'slingshot'\)/);
  assert.match(renderer, /sendInteraction\(gesture\.targetPetId, gesture\.action/);
  assert.match(renderer, /remoteGrab\.action === 'slingshot'[\s\S]*?finishReceivedRemoteSlingshot/);
  assert.match(renderer, /function finishReceivedRemoteSlingshot\(reason\)[\s\S]*?slingshotLaunchVelocity\([\s\S]*?launch\(velocity\.vx, velocity\.vy\)/);
  assert.match(renderer, /advanceSlingshotFlight\([\s\S]*?canvasPhysics/);
  assert.match(renderer, /advanceSlingshotReturn\([\s\S]*?pet,[\s\S]*?anchor/);
  assert.match(renderer, /remoteGrabGesture\.action === 'slingshot'[\s\S]*?distance > MAX_PULL/);
  assert.match(renderer, /startPoint: \{ x: remote\.x, y: remote\.y \}/);
  assert.match(renderer, /function activeRemoteSlingshot\(remote\)[\s\S]*?anchor: gesture\.startPoint/);
  assert.match(renderer, /drawStateSlingshot\(slingshot\.anchor, remote, slingshot\.state/);
  assert.doesNotMatch(renderer, /drawStateSlingshot\(remote, remote, remoteSlingshotState/);
  assert.match(renderer, /const observedRemoteSlingshots = new Map\(\)/);
  assert.match(renderer, /if \(event\.action === 'slingshot'\) observeRemoteSlingshot\(event, target\)/);
  assert.match(renderer, /anchor: observed\.anchor,[\s\S]*?aimingStates\.has\(remote\.state\)/);
  assert.match(renderer, /event\.phase === 'stop'[\s\S]*?observedRemoteSlingshots\.delete\(key\)/);
  assert.match(renderer, /clearObservedRemoteSlingshots\(petId\)/);
  assert.match(renderer, /const REMOTE_SLINGSHOT_MAX_DURATION_MS = 5000/);
  assert.match(renderer, /remoteGrab\.action === 'slingshot'[\s\S]*?REMOTE_SLINGSHOT_MAX_DURATION_MS/);
  assert.match(renderer, /preview\.action === 'slingshot' \|\| \(/);
  assert.match(renderer, /mode: remoteGrabGesture\.mode,\s*action,\s*space: remoteGrabGesture\.space/);
});
