(function universalRemoteCharacterSystem(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetCharacterSystem = api;
})(typeof window !== 'undefined' ? window : globalThis, function createRemoteCharacterSystemApi() {
  'use strict';

  function normalizedRenderDimension(value) {
    const dimension = Number(value);
    return Number.isFinite(dimension) && dimension >= 1 && dimension <= 256
      ? dimension
      : null;
  }

  const INTERPOLATION_DELAY_MS = 100;
  const MAX_EXTRAPOLATION_MS = 100;
  const MOTION_SAMPLE_LIMIT = 8;

  function loadSceneContext() {
    if (typeof globalThis !== 'undefined' && globalThis.PetSceneContext) {
      return globalThis.PetSceneContext;
    }
    if (typeof require === 'function') return require('./engine/scene/context');
    throw new Error('Scene context runtime is unavailable');
  }

  function copySpace(space) {
    return space && typeof space === 'object' ? { ...space } : null;
  }

  function lerp(start, end, ratio) {
    return start + (end - start) * ratio;
  }

  function lerpAngle(start, end, ratio) {
    let delta = end - start;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return start + delta * ratio;
  }

  function interpolateSpace(start, end, ratio) {
    if (!start) return copySpace(end);
    if (!end) return copySpace(start);
    return {
      ...end,
      u: lerp(Number(start.u) || 0, Number(end.u) || 0, ratio),
      v: lerp(Number(start.v) || 0, Number(end.v) || 0, ratio),
      velocityU: lerp(
        Number(start.velocityU) || 0,
        Number(end.velocityU) || 0,
        ratio
      ),
      velocityV: lerp(
        Number(start.velocityV) || 0,
        Number(end.velocityV) || 0,
        ratio
      )
    };
  }

  function extrapolateSpace(space, elapsedMs) {
    if (!space) return null;
    const elapsedSeconds = elapsedMs / 1000;
    return {
      ...space,
      u: (Number(space.u) || 0) + (Number(space.velocityU) || 0) * elapsedSeconds,
      v: (Number(space.v) || 0) + (Number(space.velocityV) || 0) * elapsedSeconds
    };
  }

  function interpolateTransform(start, end, ratio) {
    if (!start) return end ? { ...end } : null;
    if (!end) return { ...start };
    return {
      ...end,
      x: lerp(Number(start.x) || 0, Number(end.x) || 0, ratio),
      y: lerp(Number(start.y) || 0, Number(end.y) || 0, ratio),
      vx: lerp(Number(start.vx) || 0, Number(end.vx) || 0, ratio),
      vy: lerp(Number(start.vy) || 0, Number(end.vy) || 0, ratio),
      rotation: lerpAngle(Number(start.rotation) || 0, Number(end.rotation) || 0, ratio),
      width: lerp(Number(start.width) || 0, Number(end.width) || 0, ratio),
      height: lerp(Number(start.height) || 0, Number(end.height) || 0, ratio),
      scaleX: lerp(Number(start.scaleX) || 1, Number(end.scaleX) || 1, ratio),
      scaleY: lerp(Number(start.scaleY) || 1, Number(end.scaleY) || 1, ratio),
      opacity: lerp(Number(start.opacity) || 0, Number(end.opacity) || 0, ratio)
    };
  }

  function extrapolateTransform(transform, elapsedMs) {
    if (!transform) return null;
    const elapsedSeconds = elapsedMs / 1000;
    return {
      ...transform,
      x: (Number(transform.x) || 0) + (Number(transform.vx) || 0) * elapsedSeconds,
      y: (Number(transform.y) || 0) + (Number(transform.vy) || 0) * elapsedSeconds
    };
  }

  function sampleMotion(samples, renderAt) {
    if (!Array.isArray(samples) || samples.length === 0) return null;
    const first = samples[0];
    if (renderAt <= first.receivedAt) return { ...first };
    for (let index = 1; index < samples.length; index += 1) {
      const next = samples[index];
      if (renderAt > next.receivedAt) continue;
      const previous = samples[index - 1];
      const duration = Math.max(1, next.receivedAt - previous.receivedAt);
      const ratio = Math.max(0, Math.min(1,
        (renderAt - previous.receivedAt) / duration
      ));
      return {
        receivedAt: renderAt,
        space: interpolateSpace(previous.space, next.space, ratio),
        transform: interpolateTransform(previous.transform, next.transform, ratio)
      };
    }
    const latest = samples[samples.length - 1];
    const elapsedMs = Math.min(
      MAX_EXTRAPOLATION_MS,
      Math.max(0, renderAt - latest.receivedAt)
    );
    return {
      ...latest,
      space: extrapolateSpace(latest.space, elapsedMs),
      transform: extrapolateTransform(latest.transform, elapsedMs)
    };
  }

  const SWITCHING_PET_STATUS = '正在切换宠物…';
  const SWITCHING_PET_STATUS_DURATION_MS = 15000;

  function isAssetLoadingStatus(label) {
    return label === SWITCHING_PET_STATUS || String(label || '').startsWith('正在下载');
  }

  function completeRemoteAssetStatus(remote, { changedExistingAsset, skinName, now }) {
    if (changedExistingAsset) {
      remote.statusLabel = `已切换为 ${skinName || '新宠物'}`;
      remote.statusExpiresAt = now + 2800;
      return;
    }
    if (isAssetLoadingStatus(remote.statusLabel)) {
      remote.statusLabel = null;
      remote.statusExpiresAt = null;
    }
  }

  function failRemoteAssetStatus(remote, { changedExistingAsset, now }) {
    if (changedExistingAsset ||
        isAssetLoadingStatus(remote.statusLabel)) {
      remote.statusLabel = '新宠物素材加载失败';
      remote.statusExpiresAt = now + 2800;
    }
  }

  class RemoteCharacterPresentationSystem {
    constructor({
      poseBuffer,
      defaultImage,
      defaultCollider,
      petSize = 88,
      sceneRenderSize = () => null,
      statePlaying,
      basePoseForState,
      targetForRemote,
      applyAsset,
      getActiveScene,
      isSameSceneSession,
      isNetworkSyncedScene,
      replicaStore = null,
      now = () => performance.now()
    }) {
      this.poseBuffer = poseBuffer;
      this.defaultImage = defaultImage;
      this.defaultCollider = defaultCollider;
      this.petSize = petSize;
      this.sceneRenderSize = sceneRenderSize;
      this.statePlaying = statePlaying;
      this.basePoseForState = basePoseForState;
      this.targetForRemote = targetForRemote;
      this.applyAsset = applyAsset;
      this.getActiveScene = getActiveScene;
      this.isSameSceneSession = isSameSceneSession;
      this.isNetworkSyncedScene = isNetworkSyncedScene;
      this.now = now;
      this.characters = new Map();
      this.replicas = replicaStore || new (loadSceneContext().SceneReplicaStore)();
      // Compatibility view for diagnostics and existing callers. The canonical
      // owner-authoritative desktop replica is retained by SceneReplicaStore.
      this.desktopSnapshots = this.replicas.desktop;
    }

    rememberDesktopSnapshot(snapshot) {
      this.replicas.rememberDesktop(snapshot);
    }

    receive(snapshot, options = {}) {
      if (!snapshot || typeof snapshot.petId !== 'string' ||
          (!snapshot.publicPose && !snapshot.space)) return false;
      if (!snapshot.publicPose && !options.skipDesktopCache) {
        this.rememberDesktopSnapshot(snapshot);
      }
      const existing = this.characters.get(snapshot.petId);
      const expectedAssetHash = snapshot.assetHash || snapshot.asset?.hash || null;
      if (existing && expectedAssetHash &&
          expectedAssetHash !== existing.assetHash &&
          expectedAssetHash !== existing.pendingAssetHash &&
          !snapshot.asset) {
        existing.pendingAssetHash = expectedAssetHash;
        existing.statusLabel = SWITCHING_PET_STATUS;
        existing.statusExpiresAt = this.now() + SWITCHING_PET_STATUS_DURATION_MS;
      }
      const activeScene = this.getActiveScene();
      const authorityOwnsPresentation = !snapshot.publicPose && !options.force &&
        activeScene?.sceneId !== 'default' &&
        existing?.authoritySessionId === activeScene?.sessionId &&
        existing?.sceneId === activeScene?.sceneId;
      if (authorityOwnsPresentation) {
        this.applyAsset(existing, snapshot.asset);
        existing.lastSeen = this.now();
        return true;
      }
      const returningToDesktop = Boolean(
        existing?.presentationMode === 'scene' && !snapshot.publicPose
      );
      const previousSequence = Number(existing?.seq);
      if (existing) this.applyAsset(existing, snapshot.asset);
      if (existing && !options.force && Number(snapshot.seq) <= previousSequence) {
        return false;
      }
      const remote = existing || {
        petId: snapshot.petId,
        ownerId: snapshot.ownerId,
        displayName: snapshot.displayName || '远程宠物',
        x: 0,
        y: 0,
        targetX: 0,
        targetY: 0,
        vx: 0,
        vy: 0,
        state: snapshot.state,
        direction: snapshot.direction || 1,
        seq: -1,
        image: this.defaultImage,
        collider: { ...this.defaultCollider },
        assetHash: null,
        pendingAssetHash: null,
        statusLabel: null,
        statusExpiresAt: null,
        space: snapshot.space || null,
        targetDisplayId: snapshot.targetDisplayId,
        hit: 0,
        opacity: 1,
        publicRotation: null,
        animations: new Map(),
        sceneId: null,
        sessionId: null,
        sceneTransform: null,
        sceneCollider: null,
        presentationMode: 'desktop',
        authoritySessionId: null,
        authoritySceneTick: -1,
        stateAgeMs: Number(snapshot.stateAgeMs) || 0,
        stateReceivedAt: this.now(),
        animationKey: null,
        animationElapsedOffset: 0,
        animationStartedAt: this.now(),
        renderWidth: null,
        renderHeight: null,
        motionSamples: [],
        lastSeen: this.now()
      };
      const receivedAt = this.now();
      const nextBasePose = snapshot.publicPose
        ? snapshot.basePose
        : this.basePoseForState(snapshot.state);
      const nextAnimationKey = snapshot.publicPose
        ? `${snapshot.sceneId}:${snapshot.scenePose}:${nextBasePose}`
        : `${snapshot.state}:${nextBasePose}`;
      if (remote.animationKey !== nextAnimationKey) {
        remote.animationKey = nextAnimationKey;
        remote.animationElapsedOffset = snapshot.publicPose
          ? 0
          : (Number(snapshot.stateAgeMs) || 0) / 1000;
        remote.animationStartedAt = receivedAt;
      } else if (!snapshot.publicPose) {
        remote.animationElapsedOffset = (Number(snapshot.stateAgeMs) || 0) / 1000;
        remote.animationStartedAt = receivedAt;
      }
      if (snapshot.publicPose) {
        remote.sceneId = snapshot.sceneId;
        remote.sessionId = snapshot.sessionId;
        remote.sceneTransform = snapshot.transform ? { ...snapshot.transform } : null;
        remote.sceneCollider = snapshot.collider ? { ...snapshot.collider } : null;
      } else {
        remote.sceneId = null;
        remote.sessionId = null;
        remote.sceneTransform = null;
        remote.sceneCollider = null;
        remote.scenePose = null;
        remote.presentationMode = 'desktop';
        remote.authoritySessionId = null;
        remote.authoritySceneTick = -1;
      }
      remote.space = snapshot.space || remote.space;
      remote.targetDisplayId = snapshot.targetDisplayId || remote.targetDisplayId;
      const target = this.targetForRemote(remote);
      if (!existing || options.snapPosition || returningToDesktop) {
        remote.x = target.x;
        remote.y = target.y;
      }
      remote.targetX = target.x;
      remote.targetY = target.y;
      remote.vx = target.vx;
      remote.vy = target.vy;
      remote.state = snapshot.state;
      remote.stateAgeMs = Number(snapshot.stateAgeMs) || 0;
      remote.stateReceivedAt = receivedAt;
      remote.direction = snapshot.direction || 1;
      remote.seq = options.preserveSequence && Number.isFinite(previousSequence)
        ? Math.max(previousSequence, Number(snapshot.seq))
        : Number(snapshot.seq);
      remote.displayName = snapshot.displayName || remote.displayName;
      remote.lastSeen = this.now();
      if (!snapshot.publicPose) {
        remote.opacity = 1;
        remote.publicRotation = null;
        remote.renderWidth = null;
        remote.renderHeight = null;
        remote.basePose = this.basePoseForState(snapshot.state);
      } else {
        const renderSize = this.sceneRenderSize(snapshot.sceneId);
        remote.renderWidth = normalizedRenderDimension(snapshot.transform?.width) ||
          normalizedRenderDimension(renderSize?.width);
        remote.renderHeight = normalizedRenderDimension(snapshot.transform?.height) ||
          normalizedRenderDimension(renderSize?.height);
        remote.basePose = snapshot.basePose;
      }

      this.captureMotionSample(remote, snapshot, receivedAt, {
        reset: Boolean(!existing || options.snapPosition || returningToDesktop)
      });

      if (!existing) this.applyAsset(remote, snapshot.asset);
      this.characters.set(snapshot.petId, remote);
      return true;
    }

    applyScenePose(pose) {
      if (!pose || typeof pose.petId !== 'string' || !pose.transform) return false;
      const direction = Number(pose.transform?.direction) < 0 ? -1 : 1;
      const existing = this.characters.get(pose.petId);
      const enteringScene = !existing ||
        existing.presentationMode !== 'scene' ||
        existing.sceneId !== pose.sceneId ||
        existing.sessionId !== pose.sessionId;
      this.receive({
        ...pose,
        publicPose: true,
        state: this.statePlaying,
        stateAgeMs: 0,
        direction,
        rotation: Number(pose.transform?.rotation) || 0
      }, {
        force: enteringScene,
        snapPosition: enteringScene
      });
      const remote = this.characters.get(pose.petId);
      if (!remote || Number(remote.seq) !== Number(pose.seq)) return false;
      remote.sceneId = pose.sceneId;
      remote.sessionId = pose.sessionId;
      remote.sceneTransform = { ...pose.transform };
      remote.scenePose = pose.scenePose;
      remote.basePose = pose.basePose;
      remote.presentationMode = 'scene';
      remote.opacity = Math.max(0, Math.min(1, Number(pose.transform?.opacity) || 0));
      remote.publicRotation = Number(pose.transform?.rotation) || 0;
      return true;
    }

    applyPlayingPresence(pose) {
      if (!pose || typeof pose.petId !== 'string') return false;
      const desktopSnapshot = this.desktopSnapshots.get(pose.petId);
      if (!desktopSnapshot?.space) return false;
      const direction = Number(pose.transform?.direction) < 0 ? -1 : 1;
      const existing = this.characters.get(pose.petId);
      const returningToDesktop = existing?.presentationMode === 'scene';
      this.receive({
        ...desktopSnapshot,
        ...pose,
        space: desktopSnapshot.space,
        publicPose: true,
        state: this.statePlaying,
        stateAgeMs: 0,
        direction,
        scenePose: 'playing',
        basePose: 'idle',
        // Presence is rendered at the retained desktop replica. Do not let a
        // scene transform enter the desktop motion timeline.
        transform: null
      }, {
        force: Boolean(returningToDesktop || (existing &&
          (existing.sceneId !== pose.sceneId ||
           existing.sessionId !== pose.sessionId ||
           existing.state !== this.statePlaying))),
        snapPosition: returningToDesktop
      });
      const remote = this.characters.get(pose.petId);
      if (!remote || Number(remote.seq) !== Number(pose.seq)) return false;
      remote.sceneId = pose.sceneId;
      remote.sessionId = pose.sessionId;
      // Presence keeps scene identity but never retains a competing position.
      // The authoritative scene replica will provide its own transform.
      remote.sceneTransform = null;
      remote.scenePose = pose.scenePose;
      remote.basePose = 'idle';
      remote.state = this.statePlaying;
      remote.presentationMode = 'desktop';
      remote.opacity = 1;
      remote.publicRotation = null;
      return true;
    }

    receivePose(pose) {
      if (!this.poseBuffer.update(pose)) return false;
      this.replicas.rememberPresence(pose);
      if (this.isSameSceneSession(this.getActiveScene(), pose)) {
        // A synchronized scene becomes visible atomically from its authority
        // timeline. Owner poses advertise presence and animation only; allowing
        // them to write position before the first authority frame creates a
        // second position source and a visible snap during takeover.
        if (this.isNetworkSyncedScene(pose.sceneId)) return true;
        const existing = this.characters.get(pose.petId);
        if (existing?.authoritySessionId === pose.sessionId) return true;
        return this.applyScenePose(pose);
      }
      if (this.isNetworkSyncedScene(pose.sceneId)) {
        return this.applyPlayingPresence(pose);
      }
      return false;
    }

    applyAuthorityFrame(frame) {
      if (!frame || typeof frame !== 'object' ||
          typeof frame.sceneId !== 'string' ||
          typeof frame.sessionId !== 'string' ||
          !Number.isInteger(frame.sceneTick) ||
          !Array.isArray(frame.actors)) return false;
      const activeScene = this.getActiveScene();
      if (!activeScene || activeScene.sceneId !== frame.sceneId ||
          activeScene.sessionId !== frame.sessionId) return false;
      let applied = false;
      for (const actor of frame.actors) {
        const actorPose = actor?.pose;
        if (!actor || actor.petId === frame.localPetId || !actorPose?.transform) continue;
        if (!this.replicas.rememberAuthorityActor(frame, actor)) continue;
        const existing = this.characters.get(actor.petId);
        const sequence = Math.max(
          Number(existing?.seq) || 0,
          Number(actor.seq) || 0
        );
        const pose = {
          petId: actor.petId,
          ownerId: actor.ownerId || existing?.ownerId || actor.petId,
          displayName: actor.displayName || existing?.displayName,
          seq: sequence,
          sentAt: Number(frame.sentAt) || this.now(),
          sceneId: frame.sceneId,
          sessionId: frame.sessionId,
          scenePose: actorPose.scenePose || 'playing',
          basePose: actorPose.basePose || 'idle',
          transform: { ...actorPose.transform },
          ...(actorPose.collider ? { collider: { ...actorPose.collider } } : {}),
          publicPose: true,
          state: this.statePlaying,
          direction: Number(actorPose.transform.direction) < 0 ? -1 : 1,
          space: existing?.space || null,
          targetDisplayId: existing?.targetDisplayId
        };
        const enteringAuthority = existing?.authoritySessionId !== frame.sessionId;
        this.receive(pose, {
          force: true,
          preserveSequence: true,
          snapPosition: enteringAuthority,
          skipDesktopCache: true
        });
        const remote = this.characters.get(actor.petId);
        if (!remote) continue;
        remote.sceneId = frame.sceneId;
        remote.sessionId = frame.sessionId;
        remote.sceneTransform = { ...actorPose.transform };
        remote.sceneCollider = actorPose.collider ? { ...actorPose.collider } : null;
        remote.scenePose = pose.scenePose;
        remote.basePose = pose.basePose;
        remote.presentationMode = 'scene';
        remote.authoritySessionId = frame.sessionId;
        remote.authoritySceneTick = frame.sceneTick;
        remote.opacity = Math.max(0, Math.min(1,
          Number(actorPose.transform.opacity) || 0
        ));
        remote.publicRotation = Number(actorPose.transform.rotation) || 0;
        applied = true;
      }
      return applied;
    }

    restoreDesktop(petId) {
      const snapshot = this.replicas.desktopSnapshot(petId);
      if (!snapshot) {
        this.characters.delete(petId);
        return false;
      }
      return this.receive(snapshot, {
        force: true,
        preserveSequence: true,
        skipDesktopCache: true
      });
    }

    leaveSession(petId, sceneId, sessionId) {
      const pose = this.poseBuffer.get(petId);
      const remote = this.characters.get(petId);
      const isCurrentPose = !pose ||
        (pose.sceneId === sceneId && pose.sessionId === sessionId);
      const isCurrentPresentation = !remote ||
        remote.presentationMode !== 'scene' ||
        (remote.sceneId === sceneId && remote.sessionId === sessionId);
      if (!isCurrentPose || !isCurrentPresentation) return false;
      if (pose) this.poseBuffer.remove(petId);
      this.replicas.removeSceneCharacter(sceneId, sessionId, petId);
      return this.restoreDesktop(petId);
    }

    sync() {
      for (const remote of [...this.characters.values()]) {
        const pose = this.poseBuffer.get(remote.petId);
        if (!pose && remote.sceneId) this.restoreDesktop(remote.petId);
      }
      for (const pose of this.poseBuffer.all()) {
        if (this.isSameSceneSession(this.getActiveScene(), pose)) {
          if (this.isNetworkSyncedScene(pose.sceneId)) continue;
          const existing = this.characters.get(pose.petId);
          if (existing?.authoritySessionId === pose.sessionId) continue;
          this.applyScenePose(pose);
        } else if (this.isNetworkSyncedScene(pose.sceneId)) {
          this.applyPlayingPresence(pose);
        }
      }
    }

    update(dt) {
      const smoothing = Math.min(1, dt * 13);
      const renderAt = this.now() - INTERPOLATION_DELAY_MS;
      for (const remote of this.characters.values()) {
        const motion = remote.presentationMode === 'scene'
          ? remote.motionSamples[remote.motionSamples.length - 1] || null
          : sampleMotion(remote.motionSamples, renderAt);
        if (motion) {
          remote.space = motion.space || remote.space;
          remote.sceneTransform = motion.transform || remote.sceneTransform;
          if (remote.presentationMode === 'scene') {
            remote.publicRotation = Number(remote.sceneTransform?.rotation) || 0;
            remote.opacity = Math.max(0, Math.min(1,
              Number(remote.sceneTransform?.opacity) || 0
            ));
            remote.renderWidth = normalizedRenderDimension(remote.sceneTransform?.width) ||
              remote.renderWidth;
            remote.renderHeight = normalizedRenderDimension(remote.sceneTransform?.height) ||
              remote.renderHeight;
          }
          const target = this.targetForRemote(remote);
          remote.x = target.x;
          remote.y = target.y;
          remote.targetX = target.x;
          remote.targetY = target.y;
          remote.vx = target.vx;
          remote.vy = target.vy;
        } else {
          remote.x += (remote.targetX - remote.x) * smoothing;
          remote.y += (remote.targetY - remote.y) * smoothing;
        }
        remote.hit = Math.max(0, remote.hit - dt * 4.5);
      }
    }

    visibleCharacters(activeScene = this.getActiveScene()) {
      const visible = new Map();
      for (const [petId, remote] of this.characters) {
        const belongsToActiveScene = activeScene?.sceneId === 'default'
          ? remote.presentationMode === 'desktop'
          : remote.presentationMode === 'scene' &&
            this.isSameSceneSession(activeScene, remote);
        if (belongsToActiveScene) visible.set(petId, remote);
      }
      return visible;
    }

    hitTest(x, y, padding = 13, visibleCharacters = this.visibleCharacters()) {
      let best = null;
      let bestDistance = Infinity;
      for (const remote of visibleCharacters.values()) {
        const scenePresentation = remote.presentationMode === 'scene';
        const collider = scenePresentation
          ? remote.sceneCollider || remote.activeCollider || remote.collider || this.defaultCollider
          : remote.activeCollider || remote.collider || this.defaultCollider;
        const renderWidth = remote.presentationMode === 'scene'
          ? remote.renderWidth
          : this.petSize;
        const renderHeight = remote.presentationMode === 'scene'
          ? remote.renderHeight
          : this.petSize;
        if (!renderWidth || !renderHeight) continue;
        if (scenePresentation && collider === remote.sceneCollider &&
            collider.type !== 'polygon') {
          const scaleX = Math.abs(Number(remote.sceneTransform?.scaleX) || 1);
          const scaleY = Math.abs(Number(remote.sceneTransform?.scaleY) || 1);
          const rotation = Number(remote.sceneTransform?.rotation) || 0;
          const cos = Math.cos(rotation);
          const sin = Math.sin(rotation);
          const offsetX = (Number(collider.offsetX) || 0) * scaleX;
          const offsetY = (Number(collider.offsetY) || 0) * scaleY;
          const centerX = remote.x + offsetX * cos - offsetY * sin;
          const centerY = remote.y + offsetX * sin + offsetY * cos;
          const worldX = x - centerX;
          const worldY = y - centerY;
          const localX = worldX * cos + worldY * sin;
          const localY = -worldX * sin + worldY * cos;
          const dx = localX / (collider.radiusX * scaleX + padding);
          const dy = localY / (collider.radiusY * scaleY + padding);
          const distance = Math.hypot(dx, dy);
          if (distance <= 1 && distance < bestDistance) {
            best = remote;
            bestDistance = distance;
          }
          continue;
        }
        const scaleX = renderWidth / this.petSize;
        const scaleY = renderHeight / this.petSize;
        const dx = (x - remote.x - collider.offsetX * scaleX) /
          (collider.radiusX * scaleX + padding);
        const dy = (y - remote.y - collider.offsetY * scaleY) /
          (collider.radiusY * scaleY + padding);
        const distance = Math.hypot(dx, dy);
        if (distance <= 1 && distance < bestDistance) {
          best = remote;
          bestDistance = distance;
        }
      }
      return best;
    }

    retargetAll({ snap = true } = {}) {
      for (const remote of this.characters.values()) {
        if (!remote.space && !remote.sceneTransform) continue;
        const target = this.targetForRemote(remote);
        if (snap) {
          remote.x = target.x;
          remote.y = target.y;
        }
        remote.targetX = target.x;
        remote.targetY = target.y;
        remote.vx = target.vx;
        remote.vy = target.vy;
      }
    }

    clearSession(sceneId, sessionId) {
      this.poseBuffer.clearSession(sceneId, sessionId);
      this.replicas.clearSession(sceneId, sessionId);
      this.sync();
    }

    remove(petId) {
      this.characters.delete(petId);
      this.poseBuffer.remove(petId);
      this.replicas.remove(petId);
    }

    failAsset(petId, assetHash) {
      const remote = this.characters.get(petId);
      if (!remote || remote.pendingAssetHash !== assetHash) return false;
      remote.pendingAssetHash = null;
      failRemoteAssetStatus(remote, {
        changedExistingAsset: Boolean(remote.assetHash),
        now: this.now()
      });
      return true;
    }

    captureMotionSample(remote, snapshot, receivedAt, { reset = false } = {}) {
      if (reset || !Array.isArray(remote.motionSamples)) remote.motionSamples = [];
      const transform = snapshot.transform || {};
      const sample = {
        receivedAt,
        space: copySpace(snapshot.space),
        transform: snapshot.publicPose ? { ...transform } : null
      };
      const previous = remote.motionSamples[remote.motionSamples.length - 1];
      if (previous && receivedAt <= previous.receivedAt) {
        remote.motionSamples[remote.motionSamples.length - 1] = sample;
      } else {
        remote.motionSamples.push(sample);
      }
      if (remote.motionSamples.length > MOTION_SAMPLE_LIMIT) {
        remote.motionSamples.splice(0, remote.motionSamples.length - MOTION_SAMPLE_LIMIT);
      }
    }

    updateAssetProgress(petId, assetHash, progress = {}) {
      const remote = this.characters.get(petId);
      if (!remote || remote.assetHash === assetHash ||
          (remote.pendingAssetHash && remote.pendingAssetHash !== assetHash)) return false;
      remote.pendingAssetHash = assetHash;
      const percent = typeof progress.percent === 'number' ? progress.percent : Number.NaN;
      if (Number.isFinite(percent)) {
        remote.statusLabel = `正在下载 ${Math.max(0, Math.min(100, Math.round(percent)))}%`;
      } else {
        const receivedBytes = Math.max(0, Number(progress.receivedBytes) || 0);
        remote.statusLabel = receivedBytes > 0
          ? `正在下载 ${(receivedBytes / 1024 / 1024).toFixed(1)} MB`
          : '正在下载…';
      }
      remote.statusExpiresAt = null;
      return true;
    }
  }

  return {
    INTERPOLATION_DELAY_MS,
    MAX_EXTRAPOLATION_MS,
    RemoteCharacterPresentationSystem,
    completeRemoteAssetStatus,
    failRemoteAssetStatus,
    sampleMotion
  };
});
