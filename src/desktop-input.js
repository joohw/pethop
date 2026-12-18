'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.bindDesktopInput = factory;
})(typeof window !== 'undefined' ? window : globalThis, function bindDesktopInput({
  window, pet, petCollider, motion, coordinates, sceneRuntime, canvasPhysics, remoteCharacters,
  remoteCharacterAt, presentation, hudRoot, hudPanelLayer, getHudModel, desktopMockMode,
  showHint, traceRemoteGrab, PET_SIZE, REMOTE_SLINGSHOT_MAX_DURATION_MS
}) {
  const listeners = new AbortController();
  const { signal } = listeners;
  let interactive = false;
  let petPackageDragActive = false;
  let petPackageInstallPending = false;
  let pointerMode = null;
  let dragOffset = { x: 0, y: 0 };
  let previousPointer = { x: 0, y: 0 };
  let petHovered = false;
  let petHoverStartedAt = 0;
  let updatePromptHovered = false;
  let hudHovered = false;
  let remoteHovered = null;
  const desktopInteractionModes = window.PetClientTools.CLIENT_TOOLS.map((tool) => ({ ...tool }));
  let desktopInteractionModeIndex = 0;
  let lastReportedClientToolState = '';
  let interactionWheelDelta = 0;
  let interactionWheelResetTimer = null;

  const { document } = window;
  const { State } = window.PetStateModel;
  const { fsm, slingshot, interactions } = motion;
  const { exclusiveReactionActive, applyLocalDesktopInteraction } = interactions;
  const { launch, launchAnchor, resetSlingshot, cancelSlingshot, startDefaultSlingshot } = slingshot;
  const { displayForRemote, relativePositionInDisplay, targetForRemote,
    clampPetToSelectedDisplay } = coordinates;
  const SLINGSHOT_CONFIG = window.PetCanvasPhysics.SLINGSHOT_CONFIG;
  const MAX_PULL = SLINGSHOT_CONFIG.maxPull;
  const remoteGrab = window.createRemoteGrabGesture({
    remoteCharacters, petCollider, previousPointer, displayForRemote,
    relativePositionInDisplay, targetForRemote, traceRemoteGrab,
    PET_SIZE, MAX_PULL, REMOTE_SLINGSHOT_MAX_DURATION_MS,
    screenSpace: window.PetScreenSpace,
    isDesktop: () => sceneRuntime.active?.sceneId === 'default',
    sendInteraction: window.desktopPet.sendInteraction,
    newId: () => window.crypto.randomUUID(),
    onStart() {
      pointerMode = 'remote-pet';
      syncPetCursor();
    },
    onFinish(action) {
      if (pointerMode === 'remote-pet') pointerMode = null;
      if (action === 'slingshot') resetDesktopInteractionMode();
      syncPetCursor();
      setInteractive(hitTest(previousPointer.x, previousPointer.y));
    }
  });
  const { beginRemoteGrab, updateRemoteGrabPoint, queueRemoteGrabChange,
    finishRemoteGrabGesture } = remoteGrab;

  function petHitTest(x, y) {
    const shape = canvasPhysics.shapeFor(pet);
    return Math.hypot(
      (x - shape.x) / (shape.radiusX + 13),
      (y - shape.y) / (shape.radiusY + 13)
    ) <= 1;
  }

  function fileDrag(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
  }

  function setPetPackageDragActive(active) {
    const next = Boolean(active);
    if (petPackageDragActive === next) return;
    petPackageDragActive = next;
    if (next) showHint('松开以安装并替换当前宠物');
  }

  async function replacePetFromDrop(event) {
    event.preventDefault();
    setPetPackageDragActive(false);
    if (petPackageInstallPending) return;
    if (!petHitTest(event.clientX, event.clientY)) {
      showHint('请把 .pethop 拖到本机宠物身上');
      return;
    }
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.pethop')) {
      showHint('一次只能替换一个 .pethop 宠物包');
      return;
    }
    petPackageInstallPending = true;
    showHint('正在安装并替换宠物…', 10_000);
    try {
      const result = await window.desktopPet.replacePetFromFile(files[0]);
      showHint(result.ok
        ? `已替换为“${result.name || '新宠物'}”`
        : result.error || '宠物替换失败');
    } catch (error) {
      showHint(error?.message || '宠物替换失败');
    } finally {
      petPackageInstallPending = false;
    }
  }

  function hitTest(x, y) {
    return updatePromptHitTest(x, y) || hudHitTest(x, y) ||
      petHitTest(x, y) || Boolean(remoteCharacterAt(x, y));
  }

  function hudHitTest(x, y) {
    if (!hudRoot || desktopMockMode) return false;
    const within = (element) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 &&
        x >= rect.left && x <= rect.right &&
        y >= rect.top && y <= rect.bottom;
    };
    if (within(hudRoot)) return true;
    return Boolean(hudPanelLayer?.classList.contains('is-open') &&
      within(hudPanelLayer));
  }

  function updatePromptHitTest(x, y) {
    const bounds = presentation.updatePromptBounds;
    return Boolean(!presentation.desktopUpdateStatus.installing && bounds &&
      x >= bounds.x && x <= bounds.x + bounds.width &&
      y >= bounds.y && y <= bounds.y + bounds.height);
  }

  function setInteractive(value) {
    if (interactive === value) return;
    interactive = value;
    window.desktopPet.setInteractive(value);
  }

  function setPetHovered(value) {
    const next = Boolean(value);
    if (next && !petHovered) petHoverStartedAt = performance.now();
    petHovered = next;
  }

  function syncPetCursor() {
    const root = document.documentElement;
    const exclusiveReaction = exclusiveReactionActive();
    const cursorEnabled = !exclusiveReaction;
    const pointerAction = window.PetStateModel.capabilitiesFor(fsm.state).pointerAction;
    const hoveredRemote = remoteHovered ? remoteCharacters.get(remoteHovered) : null;
    const desktopTargetHovered = !isDesktopInteractionLocked() && (
      isDefaultDesktopRemote(hoveredRemote) ||
        (sceneRuntime.active?.sceneId === 'default' && petHovered)
    );
    const desktopMode = desktopTargetHovered
      ? desktopInteractionModes[desktopInteractionModeIndex]
      : null;
    root.classList.toggle(
      'pet-cursor-hover',
      cursorEnabled && !updatePromptHovered && !pointerMode && (
        (petHovered && Boolean(pointerAction) && !desktopMode) ||
          desktopMode?.action === 'grab' ||
          (Boolean(remoteHovered) && !desktopMode && !isDesktopInteractionLocked())
      )
    );
    root.classList.toggle(
      'pet-cursor-grabbing',
      cursorEnabled && Boolean(pointerMode)
    );
    root.classList.toggle(
      'pet-cursor-punch',
      cursorEnabled && !pointerMode && desktopMode?.action === 'punch'
    );
    root.classList.toggle(
      'pet-cursor-heart',
      cursorEnabled && !pointerMode && desktopMode?.action === 'heart'
    );
    root.classList.toggle(
      'pet-cursor-slingshot',
      cursorEnabled && !pointerMode && desktopMode?.action === 'slingshot'
    );
    root.classList.toggle('pet-cursor-default', exclusiveReaction);
    reportClientToolState();
  }

  function activeDesktopTool() {
    return desktopInteractionModes[desktopInteractionModeIndex] || desktopInteractionModes[0];
  }

  function reportClientToolState(force = false) {
    if (typeof window.desktopPet?.reportClientToolState !== 'function') return;
    const tool = activeDesktopTool();
    const locked = isDesktopInteractionLocked();
    const signature = `${tool.id}:${locked ? 1 : 0}`;
    if (!force && signature === lastReportedClientToolState) return;
    lastReportedClientToolState = signature;
    window.desktopPet.reportClientToolState({ activeId: tool.id, locked });
  }

  function setDesktopInteractionModeById(toolId) {
    const index = desktopInteractionModes.findIndex((tool) => tool.id === toolId);
    if (index < 0) return false;
    if (desktopInteractionModeIndex === index) return true;
    desktopInteractionModeIndex = index;
    interactionWheelDelta = 0;
    if (interactionWheelResetTimer) clearTimeout(interactionWheelResetTimer);
    interactionWheelResetTimer = null;
    syncPetCursor();
    return true;
  }

  function isDefaultDesktopRemote(remote) {
    return sceneRuntime.active?.sceneId === 'default' &&
      remote?.presentationMode === 'desktop';
  }

  function isDesktopInteractionLocked() {
    return slingshot.active || exclusiveReactionActive();
  }

  function resetDesktopInteractionMode() {
    desktopInteractionModeIndex = 0;
    interactionWheelDelta = 0;
    if (interactionWheelResetTimer) clearTimeout(interactionWheelResetTimer);
    interactionWheelResetTimer = null;
    syncPetCursor();
    reportClientToolState();
  }

  function cycleDesktopInteractionMode(direction) {
    const count = desktopInteractionModes.length;
    desktopInteractionModeIndex =
      (desktopInteractionModeIndex + direction + count) % count;
    syncPetCursor();
    reportClientToolState();
  }

  function activateDesktopInteraction(event, remote = null) {
    if (remote ? !isDefaultDesktopRemote(remote) :
      sceneRuntime.active?.sceneId !== 'default' ||
        !petHitTest(event.clientX, event.clientY)) return false;
    const mode = desktopInteractionModes[desktopInteractionModeIndex];
    if (mode.action === 'grab') {
      return remote ? beginRemoteGrab(event, remote) : false;
    }
    if (mode.action === 'slingshot') {
      if (remote) return beginRemoteGrab(event, remote, 'slingshot');
      startDefaultSlingshot();
      return false;
    }
    if (remote) window.desktopPet.sendInteraction(remote.petId, mode.action);
    else applyLocalDesktopInteraction(mode.action, event.clientX, 'local');
    if (mode.action === 'heart') resetDesktopInteractionMode();
    return true;
  }

  function handleClientProviderCommand(method, payload = {}) {
    if (method === 'tools.activate') {
      const toolId = typeof payload?.toolId === 'string' ? payload.toolId : '';
      if (!window.PetClientTools.isClientToolId(toolId)) {
        throw new Error('未知的桌面工具');
      }
      if (isDesktopInteractionLocked()) {
        throw new Error('当前互动尚未结束，暂时无法切换工具');
      }
      setDesktopInteractionModeById(toolId);
      return {
        activeId: activeDesktopTool().id,
        locked: isDesktopInteractionLocked()
      };
    }
    if (method === 'tools.cycle') {
      if (isDesktopInteractionLocked()) {
        throw new Error('当前互动尚未结束，暂时无法切换工具');
      }
      const direction = Number(payload?.direction) < 0 ? -1 : 1;
      cycleDesktopInteractionMode(direction);
      return {
        activeId: activeDesktopTool().id,
        locked: isDesktopInteractionLocked()
      };
    }
    throw new Error(`不支持的桌面交互能力：${method}`);
  }

  function beginPointer(event) {
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (exclusiveReactionActive()) return;

    const remote = remoteCharacterAt(event.clientX, event.clientY);
    if (slingshot.active && remote) return;
    if (!slingshot.active && remote && activateDesktopInteraction(event, remote)) return;
    if (!slingshot.active && remote && beginRemoteGrab(event, remote)) return;

    if (!petHitTest(event.clientX, event.clientY)) return;
    if (!slingshot.active && activateDesktopInteraction(event)) return;
    const pointerAction = window.PetStateModel.capabilitiesFor(fsm.state).pointerAction;
    if (!pointerAction) return;
    dragOffset.x = event.clientX - pet.x;
    dragOffset.y = event.clientY - pet.y;
    if (pointerAction === 'aim') {
      pointerMode = 'aim';
      fsm.transition(State.AIM_UP, 'aim-start');
    } else {
      pointerMode = 'pet';
      pet.vx = 0;
      pet.vy = 0;
      fsm.transition(State.DRAG_HOLD, 'free-drag-start');
    }
    syncPetCursor();
  }

  function updatePointer(event) {
    const dxPointer = event.clientX - previousPointer.x;
    const dyPointer = event.clientY - previousPointer.y;
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (pointerMode === 'aim') {
      const anchor = launchAnchor();
      let x = event.clientX - dragOffset.x;
      let y = event.clientY - dragOffset.y;
      const dx = x - anchor.x;
      const dy = y - anchor.y;
      const distance = Math.hypot(dx, dy);
      if (distance > MAX_PULL) {
        x = anchor.x + (dx / distance) * MAX_PULL;
        y = anchor.y + (dy / distance) * MAX_PULL;
      }
      pet.x = x;
      pet.y = y;
      clampPetToSelectedDisplay();
      const intendedX = anchor.x - pet.x;
      if (Math.abs(intendedX) < 18) {
        fsm.transition(State.AIM_UP, 'aim-vertical');
      } else {
        pet.direction = intendedX < 0 ? -1 : 1;
        fsm.transition(intendedX < 0 ? State.AIM_LEFT : State.AIM_RIGHT, 'aim-horizontal');
      }
      return;
    }

    if (pointerMode === 'pet') {
      pet.x = event.clientX - dragOffset.x;
      pet.y = event.clientY - dragOffset.y;
      clampPetToSelectedDisplay();
      fsm.setDragDirection(dxPointer, dyPointer);
      return;
    }

    const remoteGrabGesture = remoteGrab.current;
    if (pointerMode === 'remote-pet' && remoteGrabGesture) {
      const remote = remoteCharacters.get(remoteGrabGesture.targetPetId);
      if (!remote) {
        finishRemoteGrabGesture();
        return;
      }
      updateRemoteGrabPoint(event.clientX, event.clientY);
      queueRemoteGrabChange();
    }
  }

  function endPointer(event) {
    if (pointerMode === 'remote-pet') {
      updateRemoteGrabPoint(event.clientX, event.clientY);
      finishRemoteGrabGesture();
    } else if (pointerMode === 'aim') {
      const anchor = launchAnchor();
      const velocity = window.PetCanvasPhysics.slingshotLaunchVelocity(anchor, pet);
      if (velocity.distance > SLINGSHOT_CONFIG.minimumPull) {
        launch(velocity.vx, velocity.vy);
      }
      else resetSlingshot(false);
    } else if (pointerMode === 'pet') {
      const anchor = launchAnchor();
      if (slingshot.active &&
          Math.hypot(pet.x - anchor.x, pet.y - anchor.y) < 98) {
        resetSlingshot(false);
      } else {
        fsm.transition(State.LANDING, 'free-drag-release');
      }
    }
    pointerMode = null;
    setPetHovered(!hudHitTest(event.clientX, event.clientY) &&
      petHitTest(event.clientX, event.clientY));
    if (petHovered) petHoverStartedAt = performance.now();
    syncPetCursor();
    setInteractive(hitTest(event.clientX, event.clientY));
  }

  window.addEventListener('mousemove', (event) => {
    hudHovered = hudHitTest(event.clientX, event.clientY);
    updatePromptHovered = !hudHovered &&
      updatePromptHitTest(event.clientX, event.clientY);
    setPetHovered(!hudHovered && petHitTest(event.clientX, event.clientY));
    remoteHovered = hudHovered
      ? null
      : (remoteCharacterAt(event.clientX, event.clientY)?.petId || null);
    if (pointerMode) updatePointer(event);
    else setInteractive(
      updatePromptHovered || hudHovered || petHovered || Boolean(remoteHovered)
    );
    syncPetCursor();
  }, { signal });

  window.addEventListener('wheel', (event) => {
    if (hudHitTest(event.clientX, event.clientY)) return;
    const remote = remoteCharacterAt(event.clientX, event.clientY);
    const local = sceneRuntime.active?.sceneId === 'default' &&
      petHitTest(event.clientX, event.clientY);
    if ((!isDefaultDesktopRemote(remote) && !local) || pointerMode ||
        isDesktopInteractionLocked()) return;
    const rawDelta = event.deltaY || event.deltaX;
    if (!rawDelta) return;
    event.preventDefault();
    const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1;
    interactionWheelDelta += rawDelta * scale;
    if (interactionWheelResetTimer) clearTimeout(interactionWheelResetTimer);
    interactionWheelResetTimer = setTimeout(() => {
      interactionWheelDelta = 0;
      interactionWheelResetTimer = null;
    }, 240);
    if (Math.abs(interactionWheelDelta) < 40) return;
    cycleDesktopInteractionMode(interactionWheelDelta > 0 ? 1 : -1);
    interactionWheelDelta = 0;
  }, { passive: false, signal });

  window.addEventListener('dragover', (event) => {
    if (hudHitTest(event.clientX, event.clientY)) return;
    if (!fileDrag(event)) return;
    event.preventDefault();
    const overPet = petHitTest(event.clientX, event.clientY);
    if (event.dataTransfer) event.dataTransfer.dropEffect = overPet ? 'copy' : 'none';
    setPetPackageDragActive(overPet);
    if (overPet) setInteractive(true);
  }, { signal });

  window.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) setPetPackageDragActive(false);
  }, { signal });

  window.addEventListener('drop', (event) => {
    if (hudHitTest(event.clientX, event.clientY)) return;
    if (!fileDrag(event)) return;
    void replacePetFromDrop(event);
  }, { signal });

  window.addEventListener('mousedown', (event) => {
    if (hudHitTest(event.clientX, event.clientY)) return;
    if (event.button === 0 && updatePromptHitTest(event.clientX, event.clientY)) {
      void getHudModel()?.installUpdate();
      return;
    }
    if (event.button !== 0 || !hitTest(event.clientX, event.clientY)) return;
    beginPointer(event);
  }, { signal });

  window.addEventListener('mouseup', (event) => {
    if (!pointerMode) return;
    endPointer(event);
  }, { signal });

  window.addEventListener('contextmenu', (event) => {
    if (hudHitTest(event.clientX, event.clientY)) {
      const origin = typeof event.composedPath === 'function'
        ? event.composedPath()[0]
        : null;
      if (origin?.matches?.('input, textarea, [contenteditable="true"]')) return;
      event.preventDefault();
      return;
    }
    if (!hitTest(event.clientX, event.clientY)) return;
    event.preventDefault();
    const remote = remoteCharacterAt(event.clientX, event.clientY);
    if (remote) {
      window.desktopPet.showRemoteMenu({
        targetPetId: remote.petId
      });
    }
    else window.desktopPet.showMenu();
  }, { signal });

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && !event.defaultPrevented &&
        getHudModel()?.view.activePanel) {
      event.preventDefault();
      getHudModel().closePanel();
      return;
    }
    if (event.code === 'Escape' && slingshot.active) {
      event.preventDefault();
      cancelSlingshot();
    }
  }, { signal });

  return {
    activeDesktopTool, isDesktopInteractionLocked, reportClientToolState,
    resetDesktopInteractionMode, setDesktopInteractionModeById, handleClientProviderCommand,
    syncPetCursor, remoteGrab,
    dispose() {
      listeners.abort();
      clearTimeout(interactionWheelResetTimer);
      remoteGrab.dispose();
    },
    cancelPointer() { pointerMode = null; },
    get pointerMode() { return pointerMode; },
    get petHovered() { return petHovered; },
    get petHoverStartedAt() { return petHoverStartedAt; }
  };
});
