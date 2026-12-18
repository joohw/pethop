'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createDesktopSprites = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createDesktopSprites({
  window, pet, petCollider, getMotion, getInput, targetForRemote, clampPetToSelectedDisplay, basePoseForState,
  PET_SIZE, PET_RENDER_WIDTH, PET_RENDER_HEIGHT, PET_COLLIDER_PADDING
}) {
  const sprite = new Image();
  sprite.src = '../assets/pet.png';
  const remoteFallbackSprite = createRemotePlaceholder();
  let localAnimations = new Map();
  let localPetStates = {};
  let localSpriteGrid = {
    width: 192,
    height: 208,
    anchor: { x: 0.5, y: 198 / 208 }
  };
  let localPetActor2D = null;
  let localPetCollisionShape2D = null;
  let localProfileLoadToken = 0;
  const localPoseColliders = new Map();
  const { buildAnimationSet, loadAnimationSet } = window.PetAnimation;

  function createRemotePlaceholder() {
    const placeholder = document.createElement('canvas');
    placeholder.width = 192;
    placeholder.height = 208;
    const placeholderContext = placeholder.getContext('2d', { alpha: true });
    const fill = placeholderContext.createLinearGradient(58, 38, 132, 178);
    fill.addColorStop(0, '#ffb13b');
    fill.addColorStop(0.48, '#ff8a24');
    fill.addColorStop(1, '#ed6416');
    placeholderContext.fillStyle = fill;
    placeholderContext.beginPath();
    placeholderContext.moveTo(96, 28);
    placeholderContext.bezierCurveTo(65, 28, 45, 65, 40, 112);
    placeholderContext.bezierCurveTo(35, 160, 57, 184, 96, 184);
    placeholderContext.bezierCurveTo(135, 184, 157, 160, 152, 112);
    placeholderContext.bezierCurveTo(147, 65, 127, 28, 96, 28);
    placeholderContext.closePath();
    placeholderContext.fill();
    const shine = placeholderContext.createLinearGradient(66, 48, 92, 104);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    placeholderContext.fillStyle = shine;
    placeholderContext.beginPath();
    placeholderContext.ellipse(73, 76, 13, 28, 0.45, 0, Math.PI * 2);
    placeholderContext.fill();
    return placeholder;
  }

  function frameFromAnimation(
    animations,
    name,
    elapsed = 0,
    direction = 1,
    fallbackImage = null
  ) {
    return window.PetAnimation.frameFromAnimation(
      animations,
      name,
      elapsed,
      direction,
      fallbackImage || localAnimations.get('idle-right')?.frames[0] ||
        localAnimations.get('idle')?.frames[0] || sprite
    );
  }

  function resolveLocalPose(
    sceneAnimation,
    baseAnimation,
    elapsed = performance.now() / 1000,
    direction = pet.direction
  ) {
    const animation = window.PetStateProfile.resolvePetPoseAnimation(
      localPetStates,
      localAnimations,
      sceneAnimation,
      baseAnimation,
      'idle'
    );
    return frameFromAnimation(localAnimations, animation, elapsed, direction);
  }

  function loadImageSource(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.addEventListener('load', () => resolve(image), { once: true });
      image.addEventListener('error', () => reject(new Error('宠物帧解码失败')), { once: true });
      image.src = source;
    });
  }
  function measureImageCollider(image) {
    if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
    const outlineCanvas = document.createElement('canvas');
    outlineCanvas.width = image.naturalWidth;
    outlineCanvas.height = image.naturalHeight;
    const outlineContext = outlineCanvas.getContext('2d', { willReadFrequently: true });
    outlineContext.drawImage(image, 0, 0);
    const pixels = outlineContext.getImageData(
      0,
      0,
      outlineCanvas.width,
      outlineCanvas.height
    ).data;
    return window.PetSpriteCollider.measureAlphaBounds(
      pixels, outlineCanvas.width, outlineCanvas.height,
      PET_RENDER_WIDTH, PET_RENDER_HEIGHT, PET_COLLIDER_PADDING
    );
  }

  function updateLocalPoseCollider(pose, image) {
    const measured = measureImageCollider(image);
    if (!measured) return;
    localPoseColliders.set(pose, measured);
    rebuildPetCollider();
  }

  function rebuildPetCollider() {
    const merged = window.PetScreenSpace.mergeColliders(
      [...localPoseColliders.values()],
      petCollider
    );
    if (!merged) return;
    Object.assign(petCollider, merged);
    localPetCollisionShape2D?.setShape(petCollider);
    clampPetToSelectedDisplay();
  }

  function ensureLocalPetActor2D() {
    if (localPetActor2D && localPetCollisionShape2D) return localPetActor2D;
    const { Actor2D, CollisionShape2D } = window.PetSceneGraph;
    localPetActor2D = new Actor2D({ name: 'local-pet', body: pet });
    localPetCollisionShape2D = localPetActor2D.add(new CollisionShape2D({
      name: 'collision',
      shape: petCollider
    }));
    return localPetActor2D;
  }

  function localPhysicsShapeFor(body) {
    const actor = ensureLocalPetActor2D();
    const pose = poseForState(performance.now());
    actor.bindBody(body).syncBodyPosition({ yOffset: pose.bob });
    actor.rotation = pose.rotation;
    actor.scaleX = pose.flip ? -pose.sx : pose.sx;
    actor.scaleY = pose.sy;
    return localPetCollisionShape2D.worldShape();
  }

  function syncActivePetCollider() {
    if (!getMotion()) return;
    ensureLocalPetActor2D();
    const profileState = displayBasePoseForState(getMotion().fsm.state);
    const animationName = window.PetStateProfile.animationForPetState(
      localPetStates,
      profileState,
      profileState || 'idle',
      pet.direction
    );
    const collisionState = window.PetAnimation.collisionStateFromAnimation(
      localAnimations,
      animationName,
      displayPoseAge(),
      pet.direction,
      localPetStates?.[profileState]?.collider || window.PetStateProfile.DEFAULT_COLLIDER
    );
    localPetCollisionShape2D.enabled = collisionState.enabled;
    if (collisionState.shape) localPetCollisionShape2D.setShape(window.PetStateProfile.scalePetCollider(
      collisionState.shape,
      PET_RENDER_WIDTH,
      PET_RENDER_HEIGHT
    ));
  }

  function syncRemoteActiveCollider(remote) {
    if (!remote) return;
    const basePose = remote.basePose || basePoseForState(remote.state);
    const scenePose = remote.presentationMode === 'scene'
      ? remote.scenePose
      : null;
    // Resolve the exact same scene-first pose contract as the local player.
    // The resolved name drives both the sprite and its active collision shape.
    remote.animationName = window.PetStateProfile.resolvePetPoseAnimation(
      remote.profileStates,
      remote.animations,
      scenePose,
      basePose,
      'idle'
    );
    const colliderState = remote.profileStates?.[scenePose] ||
      remote.profileStates?.[basePose] ||
      remote.profileStates?.idle;
    const animationElapsed = remote.animationElapsedOffset +
      (performance.now() - remote.animationStartedAt) / 1000;
    const collisionState = window.PetAnimation.collisionStateFromAnimation(
      remote.animations,
      remote.animationName,
      animationElapsed,
      remote.direction,
      colliderState?.collider || window.PetStateProfile.DEFAULT_COLLIDER
    );
    remote.activeCollider = collisionState.shape
      ? window.PetStateProfile.scalePetCollider(
        collisionState.shape,
        PET_RENDER_WIDTH,
        PET_RENDER_HEIGHT
      )
      : null;
  }

  function spriteGridForRuntimeProfile(runtimePet) {
    const profileSprite = runtimePet?.sprite || {};
    const anchorX = Number(profileSprite.anchor?.x);
    const anchorY = Number(profileSprite.anchor?.y);
    return {
      width: Math.max(1, Number(profileSprite.cellWidth) || 192),
      height: Math.max(1, Number(profileSprite.cellHeight) || 208),
      anchor: {
        x: Math.max(0, Math.min(1, Number.isFinite(anchorX) ? anchorX : 0.5)),
        y: Math.max(0, Math.min(1, Number.isFinite(anchorY) ? anchorY : 198 / 208))
      }
    };
  }

  function applyRemoteAsset(remote, asset) {
    if (!asset?.dataUrl || asset.hash === remote.assetHash) return false;
    const assetHash = asset.hash;
    const changedExistingAsset = Boolean(remote.assetHash);
    remote.pendingAssetHash = assetHash;
    if (changedExistingAsset) {
      remote.statusLabel = '正在切换宠物…';
      remote.statusExpiresAt = performance.now() + 15000;
    }
    const runtimeProfile = window.PetStateProfile.canonicalRuntimeProfile(asset.profile);
    const loadAnimations = asset.mimeType === 'application/zip'
      ? loadAnimationSet(runtimeProfile, loadImageSource)
      : loadImageSource(asset.dataUrl).then((image) => {
        remote.image = image;
        return buildAnimationSet(image, runtimeProfile);
      });
    loadAnimations.then((animations) => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.assetHash = assetHash;
      remote.pendingAssetHash = null;
      remote.animations = animations;
      remote.profileStates = runtimeProfile?.states || {};
      remote.spriteGrid = spriteGridForRuntimeProfile(runtimeProfile);
      const colliders = [...remote.animations.values()]
        .flatMap((animation) => animation.frames)
        .map((frame) => measureImageCollider(frame))
        .filter(Boolean);
      remote.collider = window.PetScreenSpace.mergeColliders(colliders) || {
        radiusX: PET_SIZE / 2,
        radiusY: PET_SIZE / 2,
        offsetX: 0,
        offsetY: 0
      };
      syncRemoteActiveCollider(remote);
      const corrected = targetForRemote(remote);
      remote.x = corrected.x;
      remote.y = corrected.y;
      remote.targetX = corrected.x;
      remote.targetY = corrected.y;
      remote.vx = corrected.vx;
      remote.vy = corrected.vy;
      window.PetCharacterSystem.completeRemoteAssetStatus(remote, {
        changedExistingAsset,
        skinName: asset.profile?.name,
        now: performance.now()
      });
    }).catch(() => {
      if (remote.pendingAssetHash !== assetHash) return;
      remote.pendingAssetHash = null;
      window.PetCharacterSystem.failRemoteAssetStatus(remote, {
        changedExistingAsset,
        now: performance.now()
      });
    });
    return true;
  }

  function applyPetProfile(profile) {
    if (!profile?.pet?.dataUrl) return;
    const loadToken = ++localProfileLoadToken;
    localPoseColliders.clear();
    const runtimePet = window.PetStateProfile.canonicalRuntimeProfile(profile.pet);
    localPetStates = runtimePet.states || {};
    localSpriteGrid = spriteGridForRuntimeProfile(runtimePet);
    syncActivePetCollider();
    if (profile.formatVersion === 4 || profile.formatVersion === 5) {
      loadAnimationSet(runtimePet, loadImageSource).then((animations) => {
        if (loadToken !== localProfileLoadToken) return;
        localAnimations = animations;
        for (const [name, animation] of localAnimations) {
          for (const [index, frame] of animation.frames.entries()) {
            updateLocalPoseCollider(`${name}:${index}`, frame);
          }
        }
        window.__petDebug.spriteLoaded = true;
      }).catch(() => {
        if (loadToken === localProfileLoadToken) window.__petDebug.spriteLoaded = false;
      });
      return;
    }
    sprite.addEventListener('load', () => {
      if (loadToken !== localProfileLoadToken) return;
      localAnimations = buildAnimationSet(sprite, runtimePet);
      for (const [name, animation] of localAnimations) {
        for (const [index, frame] of animation.frames.entries()) {
          updateLocalPoseCollider(`${name}:${index}`, frame);
        }
      }
    }, { once: true });
    sprite.src = profile.pet.dataUrl;
  }

  function poseForState(now) {
    return window.PetDesktopPose.poseForState(now, getMotion().fsm, pet);
  }

  function desktopPoseForState(state) {
    const profileState = displayBasePoseForState(state);
    return window.PetStateProfile.animationForPetState(
      localPetStates,
      profileState,
      'idle',
      pet.direction
    );
  }

  function interactionPoseActive() {
    if (!localPetStates?.interact) return false;
    if (getMotion().interactions.exclusiveReactionActive()) return false;
    const capabilities = window.PetStateModel.capabilitiesFor(getMotion().fsm.state);
    const { pointerMode, petHovered } = getInput();
    return (capabilities.hoverPose && petHovered && !pointerMode) ||
      (capabilities.dragPose && pointerMode === 'pet');
  }

  function hoverInteractionPaused() {
    const capabilities = window.PetStateModel.capabilitiesFor(getMotion().fsm.state);
    return capabilities.pauseOnHover && interactionPoseActive() && !getInput().pointerMode;
  }

  function displayBasePoseForState(state) {
    return interactionPoseActive() ? 'interact' : basePoseForState(state);
  }

  function displayPoseAge() {
    return interactionPoseActive()
      ? Math.max(0, (performance.now() - getInput().petHoverStartedAt) / 1000)
      : getMotion().fsm.age;
  }

  return {
    sprite, remoteFallbackSprite, frameFromAnimation, resolveLocalPose, applyPetProfile,
    applyRemoteAsset, syncActivePetCollider, syncRemoteActiveCollider, localPhysicsShapeFor,
    displayBasePoseForState, displayPoseAge, desktopPoseForState, poseForState, hoverInteractionPaused,
    get states() { return localPetStates; },
    get grid() { return localSpriteGrid; },
    get shape() { return localPetCollisionShape2D?.shape; }
  };
});
