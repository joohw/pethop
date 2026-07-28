(() => {
  'use strict';

  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d', { alpha: true });
  const hint = document.getElementById('hint');
  const sprite = new Image();
  sprite.src = '../assets/pet.png';
  const launcherImage = new Image();
  let petProfile = {
    version: 1,
    name: '愤怒小橙鸟',
    launcher: { type: 'slingshot' }
  };

  const PET_RADIUS = 40;
  const PET_SIZE = 88;
  const PET_COLLIDER_PADDING = 2;
  const MAX_PULL = 150;
  const GRAVITY = 920;
  const SLING_STORAGE_KEY = 'angry-owl-sling-position-v2';

  const State = Object.freeze({
    SLING_READY: 'sling-ready',
    SLING_MOVING: 'sling-moving',
    AIM_LEFT: 'aim-left',
    AIM_RIGHT: 'aim-right',
    AIM_UP: 'aim-up',
    DRAG_HOLD: 'drag-hold',
    DRAG_LEFT: 'drag-left',
    DRAG_RIGHT: 'drag-right',
    DRAG_UP: 'drag-up',
    DRAG_DOWN: 'drag-down',
    FLY_RISE_LEFT: 'fly-rise-left',
    FLY_RISE_RIGHT: 'fly-rise-right',
    FLY_FALL_LEFT: 'fly-fall-left',
    FLY_FALL_RIGHT: 'fly-fall-right',
    IMPACT: 'impact',
    LANDING: 'landing',
    IDLE: 'idle',
    WALK_LEFT: 'walk-left',
    WALK_RIGHT: 'walk-right',
    PUNCHED_LEFT: 'punched-left',
    PUNCHED_RIGHT: 'punched-right',
    HEART: 'heart'
  });

  const stateLabels = Object.freeze({
    [State.SLING_READY]: '等待发射',
    [State.SLING_MOVING]: '跟随弹弓',
    [State.AIM_LEFT]: '瞄准左侧',
    [State.AIM_RIGHT]: '瞄准右侧',
    [State.AIM_UP]: '向上蓄力',
    [State.DRAG_HOLD]: '被抓住',
    [State.DRAG_LEFT]: '向左拖动',
    [State.DRAG_RIGHT]: '向右拖动',
    [State.DRAG_UP]: '向上拖动',
    [State.DRAG_DOWN]: '向下拖动',
    [State.FLY_RISE_LEFT]: '向左上升',
    [State.FLY_RISE_RIGHT]: '向右上升',
    [State.FLY_FALL_LEFT]: '向左下落',
    [State.FLY_FALL_RIGHT]: '向右下落',
    [State.IMPACT]: '碰撞反弹',
    [State.LANDING]: '落地缓冲',
    [State.IDLE]: '原地待机',
    [State.WALK_LEFT]: '向左爬行',
    [State.WALK_RIGHT]: '向右爬行',
    [State.PUNCHED_LEFT]: '被锤向左',
    [State.PUNCHED_RIGHT]: '被锤向右',
    [State.HEART]: '爱心反应'
  });

  const airborneStates = new Set([
    State.FLY_RISE_LEFT,
    State.FLY_RISE_RIGHT,
    State.FLY_FALL_LEFT,
    State.FLY_FALL_RIGHT,
    State.IMPACT,
    State.PUNCHED_LEFT,
    State.PUNCHED_RIGHT
  ]);

  const aimingStates = new Set([State.AIM_LEFT, State.AIM_RIGHT, State.AIM_UP]);
  const draggingStates = new Set([
    State.DRAG_HOLD,
    State.DRAG_LEFT,
    State.DRAG_RIGHT,
    State.DRAG_UP,
    State.DRAG_DOWN
  ]);

  const skills = [
    { id: 'rocket' },
    { id: 'bounce' },
    { id: 'float' },
    { id: 'chaos' }
  ];

  let desktop = {
    x: 0,
    y: 0,
    width: window.innerWidth,
    height: window.innerHeight,
    selectedDisplayId: null,
    primary: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
    displays: [{
      index: 0,
      role: 'primary',
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
      scaleFactor: 1
    }]
  };
  let dpr = Math.max(1, window.devicePixelRatio || 1);
  let lastTime = performance.now();
  let interactive = false;
  let pointerMode = null;
  let dragOffset = { x: 0, y: 0 };
  let previousPointer = { x: 0, y: 0 };
  let settleTime = 0;
  let slingLoaded = false;
  let slingHovered = false;
  let petHovered = false;
  let remoteHovered = null;
  let networkSequence = 0;
  let receivedDesktopBounds = false;
  let lastNetworkPublish = 0;

  const remotePets = new Map();
  const interactionParticles = [];
  const petCollider = {
    radiusX: PET_RADIUS,
    radiusY: PET_RADIUS,
    offsetX: 0,
    offsetY: 0
  };

  const sling = { x: 94, y: 500 };
  const pet = {
    x: 94,
    y: 423,
    prevX: 94,
    prevY: 423,
    vx: 0,
    vy: 0,
    rotation: 0,
    skill: null,
    flightAge: 0,
    squish: 0,
    direction: 1,
    idleCountdown: 4,
    walkCountdown: 0,
    reactionAirborne: false
  };

  class PetStateMachine {
    constructor() {
      this.state = State.SLING_READY;
      this.previous = null;
      this.age = 0;
      this.reason = 'startup';
      this.transitionCount = 0;
    }

    transition(next, reason = '') {
      if (!stateLabels[next]) throw new Error(`Unknown pet state: ${next}`);
      if (next === this.state) return;
      this.previous = this.state;
      this.state = next;
      this.age = 0;
      this.reason = reason;
      this.transitionCount += 1;

      if (next === State.IDLE) {
        pet.idleCountdown = 2.2 + Math.random() * 5.5;
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
      } else if (next === State.WALK_LEFT || next === State.WALK_RIGHT) {
        pet.direction = next === State.WALK_LEFT ? -1 : 1;
        pet.walkCountdown = 2.2 + Math.random() * 5.5;
        pet.vx = 0;
        pet.vy = 0;
      } else if (next === State.LANDING) {
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
        pet.squish = 1;
      } else if (next === State.SLING_READY) {
        pet.direction = 1;
        pet.rotation = 0;
      }
    }

    tick(dt) {
      this.age += dt;
    }

    setDragDirection(dx, dy) {
      const threshold = 1.4;
      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) {
        this.transition(State.DRAG_HOLD, 'pointer-hold');
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        pet.direction = dx < 0 ? -1 : 1;
        this.transition(dx < 0 ? State.DRAG_LEFT : State.DRAG_RIGHT, 'pointer-horizontal');
      } else {
        this.transition(dy < 0 ? State.DRAG_UP : State.DRAG_DOWN, 'pointer-vertical');
      }
    }

    syncAirborne() {
      pet.direction = pet.vx < 0 ? -1 : 1;
      if (pet.vy < -35) {
        this.transition(pet.vx < 0 ? State.FLY_RISE_LEFT : State.FLY_RISE_RIGHT, 'velocity-rising');
      } else {
        this.transition(pet.vx < 0 ? State.FLY_FALL_LEFT : State.FLY_FALL_RIGHT, 'velocity-falling');
      }
    }
  }

  const fsm = new PetStateMachine();

  function runFsmSelfTest() {
    const results = [];
    fsm.transition(State.DRAG_HOLD, 'self-test');
    fsm.setDragDirection(-8, 0);
    results.push(fsm.state === State.DRAG_LEFT);
    fsm.setDragDirection(8, 0);
    results.push(fsm.state === State.DRAG_RIGHT);
    fsm.setDragDirection(0, -8);
    results.push(fsm.state === State.DRAG_UP);
    fsm.setDragDirection(0, 8);
    results.push(fsm.state === State.DRAG_DOWN);
    pet.vx = -100;
    pet.vy = -100;
    fsm.syncAirborne();
    results.push(fsm.state === State.FLY_RISE_LEFT);
    pet.vy = 100;
    fsm.syncAirborne();
    results.push(fsm.state === State.FLY_FALL_LEFT);
    fsm.transition(State.PUNCHED_LEFT, 'self-test');
    results.push(fsm.state === State.PUNCHED_LEFT);
    fsm.transition(State.PUNCHED_RIGHT, 'self-test');
    results.push(fsm.state === State.PUNCHED_RIGHT);
    fsm.transition(State.HEART, 'self-test');
    results.push(fsm.state === State.HEART);
    results.push(Object.values(State).every((state) => Boolean(stateLabels[state])));
    pet.vx = 0;
    pet.vy = 0;
    fsm.transition(State.SLING_READY, 'self-test-complete');
    return results.every(Boolean);
  }

  const fsmSelfTestPassed = runFsmSelfTest();
  window.__petDebug = {
    frames: 0,
    spriteLoaded: false,
    stateMachine: true,
    selfTestPassed: fsmSelfTestPassed,
    stateCount: Object.values(State).length,
    slingMovable: true,
    state: fsm.state,
    transitionCount: 0,
    sling: { x: sling.x, y: sling.y }
  };

  function displays() {
    return Array.isArray(desktop.displays) && desktop.displays.length
      ? desktop.displays
      : [{
          index: 0,
          role: 'primary',
          x: desktop.primary.x,
          y: desktop.primary.y,
          width: desktop.primary.width,
          height: desktop.primary.height,
          scaleFactor: 1
        }];
  }

  function displayAtPoint(x, y) {
    return displays().find((display) =>
      x >= display.x && x < display.x + display.width &&
      y >= display.y && y < display.y + display.height
    ) || displays()[0];
  }

  function selectedDisplay() {
    return displays().find((display) =>
      String(display.id) === String(desktop.selectedDisplayId)
    ) || displays().find((display) => display.role === 'primary') || displays()[0];
  }

  function updatePetColliderFromSprite() {
    if (!sprite.complete || sprite.naturalWidth <= 0 || sprite.naturalHeight <= 0) return;
    const outlineCanvas = document.createElement('canvas');
    outlineCanvas.width = sprite.naturalWidth;
    outlineCanvas.height = sprite.naturalHeight;
    const outlineContext = outlineCanvas.getContext('2d', { willReadFrequently: true });
    outlineContext.drawImage(sprite, 0, 0);
    const pixels = outlineContext.getImageData(
      0,
      0,
      outlineCanvas.width,
      outlineCanvas.height
    ).data;
    let left = outlineCanvas.width;
    let top = outlineCanvas.height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < outlineCanvas.height; y += 1) {
      for (let x = 0; x < outlineCanvas.width; x += 1) {
        if (pixels[(y * outlineCanvas.width + x) * 4 + 3] <= 8) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < left || bottom < top) return;

    const scaleX = PET_SIZE / outlineCanvas.width;
    const scaleY = PET_SIZE / outlineCanvas.height;
    petCollider.radiusX = Math.min(
      PET_SIZE / 2,
      (right - left + 1) * scaleX / 2 + PET_COLLIDER_PADDING
    );
    petCollider.radiusY = Math.min(
      PET_SIZE / 2,
      (bottom - top + 1) * scaleY / 2 + PET_COLLIDER_PADDING
    );
    petCollider.offsetX = ((left + right + 1) / 2 - outlineCanvas.width / 2) * scaleX;
    petCollider.offsetY = ((top + bottom + 1) / 2 - outlineCanvas.height / 2) * scaleY;
  }

  function currentPetCollisionShape(now = performance.now()) {
    const pose = poseForState(now);
    const rotation = pose.rotation;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const scaleX = Math.abs(pose.sx);
    const scaleY = Math.abs(pose.sy);
    const localOffsetX = petCollider.offsetX * scaleX * (pose.flip ? -1 : 1);
    const localOffsetY = petCollider.offsetY * scaleY;
    return {
      x: pet.x + localOffsetX * cos - localOffsetY * sin,
      y: pet.y + pose.bob + localOffsetX * sin + localOffsetY * cos,
      radiusX: Math.hypot(petCollider.radiusX * scaleX * cos, petCollider.radiusY * scaleY * sin),
      radiusY: Math.hypot(petCollider.radiusX * scaleX * sin, petCollider.radiusY * scaleY * cos)
    };
  }

  function clampPetToSelectedDisplay() {
    const display = selectedDisplay();
    const shape = currentPetCollisionShape();
    const minX = display.x + shape.radiusX;
    const maxX = display.x + display.width - shape.radiusX;
    const minY = display.y + shape.radiusY;
    const maxY = display.y + display.height - shape.radiusY;
    const targetX = Math.max(minX, Math.min(maxX, shape.x));
    const targetY = Math.max(minY, Math.min(maxY, shape.y));
    pet.x += targetX - shape.x;
    pet.y += targetY - shape.y;
  }

  function pointToNetworkSpace(x, y, vx, vy) {
    const display = displayAtPoint(x, y);
    return {
      displayIndex: display.index,
      displayRole: display.role,
      u: Math.max(0, Math.min(1, (x - display.x) / display.width)),
      v: Math.max(0, Math.min(1, (y - display.y) / display.height)),
      velocityU: vx / display.width,
      velocityV: vy / display.height
    };
  }

  function networkSpaceToPoint(space, targetDisplayId = null) {
    const available = displays();
    let display = targetDisplayId === null
      ? null
      : available.find((candidate) => candidate.id === targetDisplayId);
    if (!display) {
      display = available.find((candidate) =>
        candidate.role === space.displayRole && candidate.index === space.displayIndex
      );
    }
    if (!display && space.displayRole === 'primary') {
      display = available.find((candidate) => candidate.role === 'primary');
    }
    if (!display) {
      const secondary = available.filter((candidate) => candidate.role === 'secondary');
      display = secondary[Math.min(Number(space.displayIndex) || 0, secondary.length - 1)] ||
        available.find((candidate) => candidate.role === 'primary') ||
        available[0];
    }
    const u = Math.max(0, Math.min(1, Number(space.u) || 0));
    const v = Math.max(0, Math.min(1, Number(space.v) || 0));
    const usableWidth = Math.max(1, display.width - petCollider.radiusX * 2);
    const usableHeight = Math.max(1, display.height - petCollider.radiusY * 2);
    return {
      x: display.x + petCollider.radiusX + u * usableWidth,
      y: display.y + petCollider.radiusY + v * usableHeight,
      vx: (Number(space.velocityU) || 0) * display.width,
      vy: (Number(space.velocityV) || 0) * display.height
    };
  }

  function receiveRemotePet(snapshot) {
    if (!snapshot || typeof snapshot.petId !== 'string' || !snapshot.space) return;
    const existing = remotePets.get(snapshot.petId);
    if (existing && Number(snapshot.seq) <= Number(existing.seq)) return;
    const target = networkSpaceToPoint(snapshot.space, snapshot.targetDisplayId);
    const remote = existing || {
      petId: snapshot.petId,
      ownerId: snapshot.ownerId,
      displayName: snapshot.displayName || '远程宠物',
      x: target.x,
      y: target.y,
      targetX: target.x,
      targetY: target.y,
      vx: target.vx,
      vy: target.vy,
      state: snapshot.state,
      direction: snapshot.direction || 1,
      seq: -1,
      image: sprite,
      assetHash: null,
      space: snapshot.space,
      targetDisplayId: snapshot.targetDisplayId,
      hit: 0,
      lastSeen: performance.now()
    };
    remote.targetX = target.x;
    remote.targetY = target.y;
    remote.vx = target.vx;
    remote.vy = target.vy;
    remote.state = snapshot.state;
    remote.direction = snapshot.direction || 1;
    remote.seq = Number(snapshot.seq);
    remote.displayName = snapshot.displayName || remote.displayName;
    remote.space = snapshot.space;
    remote.targetDisplayId = snapshot.targetDisplayId;
    remote.lastSeen = performance.now();

    if (snapshot.asset?.dataUrl && snapshot.asset.hash !== remote.assetHash) {
      const remoteImage = new Image();
      remoteImage.src = snapshot.asset.dataUrl;
      remote.image = remoteImage;
      remote.assetHash = snapshot.asset.hash;
    }
    remotePets.set(snapshot.petId, remote);
  }

  function applyPetProfile(profile) {
    if (!profile?.pet?.dataUrl) return;
    petProfile = profile;
    sprite.src = profile.pet.dataUrl;
    const customAsset = profile.launcher?.type === 'custom' && profile.launcher.asset;
    if (customAsset?.dataUrl) launcherImage.src = customAsset.dataUrl;
    resetPet(false);
  }

  function remotePetAt(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const remote of remotePets.values()) {
      const dx = (x - remote.x) / (petCollider.radiusX + 13);
      const dy = (y - remote.y) / (petCollider.radiusY + 13);
      const distance = Math.hypot(dx, dy);
      if (distance <= 1 && distance < bestDistance) {
        best = remote;
        bestDistance = distance;
      }
    }
    return best;
  }

  function publishNetworkSnapshot(now) {
    if (now - lastNetworkPublish < 100) return;
    lastNetworkPublish = now;
    window.desktopPet.publishSnapshot({
      petId: 'local',
      ownerId: 'local',
      seq: ++networkSequence,
      sentAt: Date.now(),
      state: fsm.state,
      stateAgeMs: Math.round(fsm.age * 1000),
      direction: pet.direction,
      rotation: pet.rotation,
      space: pointToNetworkSpace(pet.x, pet.y, pet.vx, pet.vy),
      topology: {
        virtualWidth: desktop.width,
        virtualHeight: desktop.height,
        displays: displays().map((display) => ({
          index: display.index,
          role: display.role,
          width: display.width,
          height: display.height,
          scaleFactor: display.scaleFactor
        }))
      }
    });
  }

  function spawnHearts(x, y) {
    for (let index = 0; index < 7; index += 1) {
      interactionParticles.push({
        kind: 'heart',
        x: x + (Math.random() - 0.5) * 42,
        y: y - 15 + Math.random() * 18,
        vx: (Math.random() - 0.5) * 26,
        vy: -35 - Math.random() * 42,
        age: 0,
        life: 0.9 + Math.random() * 0.55,
        size: 12 + Math.random() * 8
      });
    }
  }

  function applyInteraction(event) {
    if (!event) return;
    if (event.targetLocal) {
      if (event.action === 'heart') {
        spawnHearts(pet.x, pet.y);
        pet.reactionAirborne = airborneStates.has(fsm.state);
        fsm.transition(State.HEART, 'remote-heart');
      } else if (event.action === 'punch') {
        const actor = remotePets.get(event.actorPetId);
        const punchedLeft = actor && actor.x > pet.x;
        pet.skill = null;
        pet.flightAge = 0;
        pet.vx = punchedLeft ? -520 : 520;
        pet.vy = -430;
        settleTime = 0;
        pet.squish = 1;
        fsm.transition(
          punchedLeft ? State.PUNCHED_LEFT : State.PUNCHED_RIGHT,
          'remote-punch'
        );
      }
      return;
    }
    const target = remotePets.get(event.targetPetId);
    if (!target) return;
    if (event.action === 'heart') spawnHearts(target.x, target.y);
    if (event.action === 'punch') target.hit = 1;
  }

  function defaultSlingPoint() {
    const display = selectedDisplay();
    return {
      x: display.x + 94,
      y: display.y + display.height - 70
    };
  }

  function slingAnchor() {
    return { x: sling.x, y: sling.y - 66 };
  }

  function clampSling() {
    const display = selectedDisplay();
    sling.x = Math.max(display.x + 55, Math.min(display.x + display.width - 55, sling.x));
    sling.y = Math.max(display.y + 115, Math.min(display.y + display.height - 35, sling.y));
  }

  function loadSlingPosition() {
    if (slingLoaded) return;
    slingLoaded = true;
    try {
      const stored = JSON.parse(localStorage.getItem(SLING_STORAGE_KEY));
      if (Number.isFinite(stored?.x) && Number.isFinite(stored?.y)) {
        sling.x = stored.x;
        sling.y = stored.y;
      } else {
        Object.assign(sling, defaultSlingPoint());
      }
    } catch {
      Object.assign(sling, defaultSlingPoint());
    }
    clampSling();
  }

  function saveSlingPosition() {
    localStorage.setItem(SLING_STORAGE_KEY, JSON.stringify({ x: sling.x, y: sling.y }));
  }

  function resize() {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resetPet(showHelp = true) {
    const anchor = slingAnchor();
    pet.x = anchor.x;
    pet.y = anchor.y;
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.vx = 0;
    pet.vy = 0;
    pet.rotation = 0;
    pet.skill = null;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.transition(State.SLING_READY, 'reset');
    if (showHelp) {
      hint.classList.add('show');
      setTimeout(() => hint.classList.remove('show'), 5200);
    }
  }

  function selectSkill() {
    pet.skill = skills[Math.floor(Math.random() * skills.length)];
    pet.flightAge = 0;
  }

  function launch(vx, vy) {
    selectSkill();
    pet.vx = vx;
    pet.vy = vy;
    pet.flightAge = 0;
    settleTime = 0;
    fsm.syncAirborne();
  }

  function randomLaunch() {
    resetPet(false);
    const speed = 760 + Math.random() * 430;
    const angle = -(0.35 + Math.random() * 0.65);
    launch(Math.cos(angle) * speed, Math.sin(angle) * speed);
  }

  function petHitTest(x, y) {
    const shape = currentPetCollisionShape();
    return Math.hypot(
      (x - shape.x) / (shape.radiusX + 13),
      (y - shape.y) / (shape.radiusY + 13)
    ) <= 1;
  }

  function slingHandleHitTest(x, y) {
    if (petProfile.launcher?.type === 'none') return false;
    return x >= sling.x - 46 && x <= sling.x + 46 &&
      y >= sling.y - 22 && y <= sling.y + 38;
  }

  function slingVisualHitTest(x, y) {
    if (petProfile.launcher?.type === 'none') return false;
    if (petProfile.launcher?.type === 'custom') {
      const width = petProfile.launcher.width || 96;
      const height = petProfile.launcher.height || 128;
      return x >= sling.x - width / 2 && x <= sling.x + width / 2 &&
        y >= sling.y - height && y <= sling.y + height * 0.2;
    }
    return x >= sling.x - 48 && x <= sling.x + 48 &&
      y >= sling.y - 112 && y <= sling.y + 40;
  }

  function hitTest(x, y) {
    return petHitTest(x, y) || slingVisualHitTest(x, y) || Boolean(remotePetAt(x, y));
  }

  function setInteractive(value) {
    if (interactive === value) return;
    interactive = value;
    window.desktopPet.setInteractive(value);
  }

  function beginPointer(event) {
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (slingHandleHitTest(event.clientX, event.clientY)) {
      pointerMode = 'sling';
      dragOffset.x = event.clientX - sling.x;
      dragOffset.y = event.clientY - sling.y;
      if (fsm.state === State.SLING_READY) {
        fsm.transition(State.SLING_MOVING, 'sling-drag-start');
      }
      return;
    }

    if (!petHitTest(event.clientX, event.clientY)) return;
    dragOffset.x = event.clientX - pet.x;
    dragOffset.y = event.clientY - pet.y;
    if (fsm.state === State.SLING_READY) {
      pointerMode = 'aim';
      fsm.transition(State.AIM_UP, 'aim-start');
    } else {
      pointerMode = 'pet';
      pet.vx = 0;
      pet.vy = 0;
      fsm.transition(State.DRAG_HOLD, 'free-drag-start');
    }
  }

  function updatePointer(event) {
    const dxPointer = event.clientX - previousPointer.x;
    const dyPointer = event.clientY - previousPointer.y;
    previousPointer.x = event.clientX;
    previousPointer.y = event.clientY;

    if (pointerMode === 'sling') {
      sling.x = event.clientX - dragOffset.x;
      sling.y = event.clientY - dragOffset.y;
      clampSling();
      if (fsm.state === State.SLING_MOVING) {
        const anchor = slingAnchor();
        pet.x = anchor.x;
        pet.y = anchor.y;
      }
      return;
    }

    if (pointerMode === 'aim') {
      const anchor = slingAnchor();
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
    }
  }

  function endPointer(event) {
    if (pointerMode === 'sling') {
      saveSlingPosition();
      if (fsm.state === State.SLING_MOVING) fsm.transition(State.SLING_READY, 'sling-drag-end');
    } else if (pointerMode === 'aim') {
      const anchor = slingAnchor();
      const dx = anchor.x - pet.x;
      const dy = anchor.y - pet.y;
      if (Math.hypot(dx, dy) > 12) launch(dx * 7.2, dy * 7.2);
      else resetPet(false);
    } else if (pointerMode === 'pet') {
      const anchor = slingAnchor();
      if (Math.hypot(pet.x - anchor.x, pet.y - anchor.y) < 98) {
        resetPet(false);
      } else {
        fsm.transition(State.LANDING, 'free-drag-release');
      }
    }
    pointerMode = null;
    setInteractive(hitTest(event.clientX, event.clientY));
  }

  window.addEventListener('mousemove', (event) => {
    petHovered = petHitTest(event.clientX, event.clientY);
    slingHovered = slingVisualHitTest(event.clientX, event.clientY);
    remoteHovered = remotePetAt(event.clientX, event.clientY)?.petId || null;
    if (pointerMode) updatePointer(event);
    else setInteractive(petHovered || slingHovered || Boolean(remoteHovered));
  });

  window.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !hitTest(event.clientX, event.clientY)) return;
    beginPointer(event);
  });

  window.addEventListener('mouseup', (event) => {
    if (!pointerMode) return;
    endPointer(event);
  });

  window.addEventListener('contextmenu', (event) => {
    if (!hitTest(event.clientX, event.clientY)) return;
    event.preventDefault();
    const remote = remotePetAt(event.clientX, event.clientY);
    if (remote) window.desktopPet.showRemoteMenu(remote.petId);
    else window.desktopPet.showMenu();
  });

  function noteImpact(speed) {
    pet.squish = Math.min(1, Math.max(pet.squish, speed / 900));
    if (speed > 150) fsm.transition(State.IMPACT, 'collision');
  }

  function bounce(nx, ny, restitution) {
    const dot = pet.vx * nx + pet.vy * ny;
    if (dot >= 0) return false;
    const impactSpeed = Math.abs(dot);
    pet.vx -= (1 + restitution) * dot * nx;
    pet.vy -= (1 + restitution) * dot * ny;
    noteImpact(impactSpeed);
    return true;
  }

  function collideDesktop() {
    const restitution = pet.skill?.id === 'bounce' ? 0.93 : 0.68;
    const display = selectedDisplay();
    const left = display.x;
    const top = display.y;
    const right = display.x + display.width;
    const bottom = display.y + display.height;
    let shape = currentPetCollisionShape();
    if (shape.x - shape.radiusX < left) {
      pet.x += left - (shape.x - shape.radiusX);
      bounce(1, 0, restitution);
    } else if (shape.x + shape.radiusX > right) {
      pet.x -= shape.x + shape.radiusX - right;
      bounce(-1, 0, restitution);
    }
    shape = currentPetCollisionShape();
    if (shape.y - shape.radiusY < top) {
      pet.y += top - (shape.y - shape.radiusY);
      bounce(0, 1, restitution);
    } else if (shape.y + shape.radiusY > bottom) {
      pet.y -= shape.y + shape.radiusY - bottom;
      bounce(0, -1, restitution);
      pet.vx *= 0.88;
    }
  }

  class PetCollisionEngine {
    constructor(radiusX, radiusY, onImpact = () => {}) {
      this.radiusX = radiusX;
      this.radiusY = radiusY;
      this.onImpact = onImpact;
      this.activeContacts = new Set();
      this.collisionCount = 0;
    }

    setRadii(radiusX, radiusY) {
      this.radiusX = radiusX;
      this.radiusY = radiusY;
    }

    resolve(localPet, remotes, velocityOverride = null) {
      const nextContacts = new Set();
      const contacts = [];
      const minimumDistanceX = this.radiusX * 2;
      const minimumDistanceY = this.radiusY * 2;

      for (const remote of remotes.values()) {
        let dx = localPet.x - remote.x;
        let dy = localPet.y - remote.y;
        let normalizedDistance = Math.hypot(
          dx / minimumDistanceX,
          dy / minimumDistanceY
        );
        if (normalizedDistance >= 1) continue;

        if (normalizedDistance < 0.001) {
          dx = localPet.direction < 0 ? -1 : 1;
          dy = 0;
          normalizedDistance = Math.abs(dx / minimumDistanceX);
        }

        const distance = Math.hypot(dx, dy);
        const directionX = dx / distance;
        const directionY = dy / distance;
        const contactDistance = 1 / Math.hypot(
          directionX / minimumDistanceX,
          directionY / minimumDistanceY
        );
        const overlap = contactDistance - distance;
        let nx = dx / (minimumDistanceX * minimumDistanceX);
        let ny = dy / (minimumDistanceY * minimumDistanceY);
        const normalLength = Math.hypot(nx, ny);
        nx /= normalLength;
        ny /= normalLength;
        const correction = Math.max(0, overlap - 0.4) * 0.92 + Math.min(overlap, 0.4);
        localPet.x += nx * correction;
        localPet.y += ny * correction;

        const localVx = velocityOverride?.vx ?? localPet.vx;
        const localVy = velocityOverride?.vy ?? localPet.vy;
        const relativeVx = localVx - (remote.vx || 0);
        const relativeVy = localVy - (remote.vy || 0);
        const normalSpeed = relativeVx * nx + relativeVy * ny;
        const impactSpeed = Math.max(0, -normalSpeed);

        if (normalSpeed < 0) {
          const restitution = impactSpeed > 500 ? 0.78 : impactSpeed > 120 ? 0.58 : 0.34;
          const normalImpulse = -(1 + restitution) * normalSpeed / 2;
          localPet.vx = localVx + normalImpulse * nx;
          localPet.vy = localVy + normalImpulse * ny;

          const tx = -ny;
          const ty = nx;
          const tangentSpeed = relativeVx * tx + relativeVy * ty;
          const rawFrictionImpulse = -tangentSpeed / 2;
          const frictionLimit = normalImpulse * 0.18;
          const frictionImpulse = Math.max(
            -frictionLimit,
            Math.min(frictionLimit, rawFrictionImpulse)
          );
          localPet.vx += frictionImpulse * tx;
          localPet.vy += frictionImpulse * ty;
        }

        const contactStarted = !this.activeContacts.has(remote.petId);
        nextContacts.add(remote.petId);
        remote.hit = Math.max(remote.hit, Math.min(1, impactSpeed / 420 + 0.28));
        if (contactStarted) {
          this.collisionCount += 1;
          if (impactSpeed > 90) this.onImpact(impactSpeed);
        }
        contacts.push({ remote, nx, ny, impactSpeed, contactStarted });
      }

      this.activeContacts = nextContacts;
      return contacts;
    }
  }

  function runCollisionEngineSelfTest() {
    const engine = new PetCollisionEngine(40, 46);
    const local = { x: 0, y: 0, vx: 160, vy: 0, direction: 1 };
    const remote = new Map([['remote', {
      petId: 'remote',
      x: 70,
      y: 0,
      vx: -160,
      vy: 0,
      hit: 0
    }]]);
    const contacts = engine.resolve(local, remote);
    return contacts.length === 1 &&
      local.x < 0 &&
      local.vx < 160 &&
      engine.collisionCount === 1;
  }

  const collisionEngineSelfTestPassed = runCollisionEngineSelfTest();
  const petCollisionEngine = new PetCollisionEngine(
    petCollider.radiusX,
    petCollider.radiusY,
    noteImpact
  );
  sprite.addEventListener('load', () => {
    updatePetColliderFromSprite();
    petCollisionEngine.setRadii(petCollider.radiusX, petCollider.radiusY);
    clampPetToSelectedDisplay();
  });
  if (sprite.complete && sprite.naturalWidth > 0) {
    updatePetColliderFromSprite();
    petCollisionEngine.setRadii(petCollider.radiusX, petCollider.radiusY);
  }

  function updateAirborne(dt) {
    pet.prevX = pet.x;
    pet.prevY = pet.y;
    pet.flightAge += dt;
    let gravity = GRAVITY;
    if (pet.skill?.id === 'float') gravity *= 0.28;
    if (pet.skill?.id === 'rocket' && pet.flightAge < 1.45) {
      const speed = Math.max(1, Math.hypot(pet.vx, pet.vy));
      pet.vx += (pet.vx / speed) * 520 * dt;
      pet.vy += (pet.vy / speed) * 520 * dt;
    }
    if (pet.skill?.id === 'chaos') {
      const turn = Math.sin(pet.flightAge * 13) * 2.2 * dt;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const vx = pet.vx * cos - pet.vy * sin;
      pet.vy = pet.vx * sin + pet.vy * cos;
      pet.vx = vx;
    }
    pet.vy += gravity * dt;
    pet.vx *= Math.pow(0.997, dt * 60);
    pet.x += pet.vx * dt;
    pet.y += pet.vy * dt;
    collideDesktop();

    if (fsm.state === State.HEART) {
      if (fsm.age > 1.15) fsm.syncAirborne();
    } else if (fsm.state === State.IMPACT) {
      if (fsm.age > 0.13) fsm.syncAirborne();
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      if (fsm.age > 0.34) fsm.syncAirborne();
    } else {
      const expected = pet.vy < -35
        ? (pet.vx < 0 ? State.FLY_RISE_LEFT : State.FLY_RISE_RIGHT)
        : (pet.vx < 0 ? State.FLY_FALL_LEFT : State.FLY_FALL_RIGHT);
      if (fsm.state !== expected) fsm.transition(expected, 'air-direction-change');
    }

    const speed = Math.hypot(pet.vx, pet.vy);
    if (speed < 70) settleTime += dt;
    else settleTime = 0;
    if (settleTime > 1.15 || pet.flightAge > 18) {
      fsm.transition(State.LANDING, 'flight-settled');
    }
  }

  function updateGrounded(dt) {
    if (fsm.state === State.LANDING && fsm.age > 0.42) {
      if (Math.random() < 0.52) fsm.transition(State.IDLE, 'landing-complete');
      else fsm.transition(Math.random() < 0.5 ? State.WALK_LEFT : State.WALK_RIGHT, 'landing-walk');
    } else if (fsm.state === State.IDLE) {
      pet.idleCountdown -= dt;
      if (pet.idleCountdown <= 0) {
        fsm.transition(Math.random() < 0.5 ? State.WALK_LEFT : State.WALK_RIGHT, 'idle-wander');
      }
    } else if (fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT) {
      const display = selectedDisplay();
      const shape = currentPetCollisionShape();
      const left = display.x + shape.radiusX - (shape.x - pet.x);
      const right = display.x + display.width - shape.radiusX - (shape.x - pet.x);
      pet.walkCountdown -= dt;
      pet.x += pet.direction * 36 * dt;
      if (pet.x <= left || pet.x >= right) {
        pet.x = Math.max(left, Math.min(right, pet.x));
        fsm.transition(
          pet.direction < 0 ? State.WALK_RIGHT : State.WALK_LEFT,
          'walk-screen-edge'
        );
      } else if (pet.walkCountdown <= 0) {
        if (Math.random() < 0.48) fsm.transition(State.IDLE, 'walk-rest');
        else fsm.transition(pet.direction < 0 ? State.WALK_RIGHT : State.WALK_LEFT, 'walk-turn');
      }
    }
  }

  function update(dt) {
    for (const remote of remotePets.values()) {
      const smoothing = Math.min(1, dt * 13);
      remote.x += (remote.targetX - remote.x) * smoothing;
      remote.y += (remote.targetY - remote.y) * smoothing;
      remote.hit = Math.max(0, remote.hit - dt * 4.5);
    }

    for (let index = interactionParticles.length - 1; index >= 0; index -= 1) {
      const particle = interactionParticles[index];
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 18 * dt;
      if (particle.age >= particle.life) interactionParticles.splice(index, 1);
    }

    const walkingBeforeUpdate = fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT;
    const walkingDirection = pet.direction;
    fsm.tick(dt);
    pet.squish = Math.max(0, pet.squish - dt * 4.7);
    if (fsm.state === State.HEART) {
      if (pet.reactionAirborne) updateAirborne(dt);
      else if (fsm.age > 1.15) fsm.transition(State.IDLE, 'heart-complete');
    } else if (airborneStates.has(fsm.state)) updateAirborne(dt);
    else if (!aimingStates.has(fsm.state) && !draggingStates.has(fsm.state) &&
      fsm.state !== State.SLING_READY && fsm.state !== State.SLING_MOVING) {
      updateGrounded(dt);
    }

    const contacts = petCollisionEngine.resolve(
      pet,
      remotePets,
      walkingBeforeUpdate ? { vx: walkingDirection * 36, vy: 0 } : null
    );
    if (walkingBeforeUpdate && contacts.length > 0 &&
        fsm.state !== State.IMPACT &&
        fsm.state !== State.PUNCHED_LEFT &&
        fsm.state !== State.PUNCHED_RIGHT) {
      const strongestContact = contacts.reduce((best, contact) =>
        contact.impactSpeed > best.impactSpeed ? contact : best
      );
      const moveAway = strongestContact.nx < 0 ? -1 : 1;
      fsm.transition(moveAway < 0 ? State.WALK_LEFT : State.WALK_RIGHT, 'pet-collision');
    }
    collideDesktop();
  }

  function roundRect(x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  }

  function positionHintAboveSling() {
    const hintWidth = Math.max(120, hint.offsetWidth);
    const hintHeight = Math.max(32, hint.offsetHeight);
    const halfWidth = Math.min(hintWidth / 2, desktop.width / 2 - 12);
    const x = Math.max(halfWidth + 12, Math.min(desktop.width - halfWidth - 12, sling.x));
    const y = Math.max(10, sling.y - 120 - hintHeight);
    hint.style.left = `${x}px`;
    hint.style.top = `${y}px`;
  }

  function drawSling() {
    const anchor = slingAnchor();
    positionHintAboveSling();
    if (petProfile.launcher?.type === 'none') {
      if (fsm.state === State.SLING_READY) {
        pet.x = anchor.x;
        pet.y = anchor.y;
      }
      return;
    }
    if (petProfile.launcher?.type === 'custom') {
      const config = petProfile.launcher;
      const width = config.width || 96;
      const height = config.height || 128;
      if (launcherImage.complete && launcherImage.naturalWidth > 0) {
        ctx.save();
        ctx.globalAlpha = slingHovered || pointerMode === 'sling' ? 1 : 0.9;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(launcherImage, sling.x - width / 2, sling.y - height, width, height);
        ctx.restore();
      }
      if (pointerMode === 'aim') {
        const configuredAnchorX = Number(config.anchorX);
        const configuredAnchorY = Number(config.anchorY);
        const attachX = sling.x + width * (Number.isFinite(configuredAnchorX) ? configuredAnchorX : 0);
        const attachY = sling.y + height *
          (Number.isFinite(configuredAnchorY) ? configuredAnchorY : -0.52);
        ctx.save();
        ctx.strokeStyle = 'rgba(79, 43, 28, 0.85)';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(attachX, attachY);
        ctx.lineTo(pet.x, pet.y);
        ctx.stroke();
        ctx.restore();
      }
      if (fsm.state === State.SLING_READY) {
        pet.x = anchor.x;
        pet.y = anchor.y;
      }
      return;
    }
    ctx.save();
    ctx.lineCap = 'round';

    if (pointerMode === 'aim') {
      ctx.strokeStyle = '#4f2b1c';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(sling.x - 25, sling.y - 76);
      ctx.lineTo(pet.x, pet.y + 4);
      ctx.lineTo(sling.x + 25, sling.y - 76);
      ctx.stroke();
    }

    ctx.strokeStyle = '#6b321c';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(sling.x, sling.y + 17);
    ctx.lineTo(sling.x, sling.y - 47);
    ctx.moveTo(sling.x, sling.y - 40);
    ctx.lineTo(sling.x - 28, sling.y - 82);
    ctx.moveTo(sling.x, sling.y - 40);
    ctx.lineTo(sling.x + 28, sling.y - 82);
    ctx.stroke();

    ctx.strokeStyle = '#c56c32';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(sling.x - 4, sling.y + 18);
    ctx.lineTo(sling.x - 4, sling.y - 42);
    ctx.moveTo(sling.x - 5, sling.y - 43);
    ctx.lineTo(sling.x - 29, sling.y - 82);
    ctx.moveTo(sling.x + 4, sling.y - 43);
    ctx.lineTo(sling.x + 29, sling.y - 82);
    ctx.stroke();

    ctx.fillStyle = 'rgba(28, 13, 4, 0.28)';
    ctx.beginPath();
    ctx.ellipse(sling.x, sling.y + 28, 48, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    const handleActive = slingHovered || pointerMode === 'sling';
    ctx.globalAlpha = handleActive ? 1 : 0.72;
    ctx.fillStyle = handleActive ? 'rgba(255, 183, 64, 0.96)' : 'rgba(63, 38, 18, 0.86)';
    roundRect(sling.x - 30, sling.y - 12, 60, 34, 13);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 240, 196, 0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = handleActive ? '#3b210f' : '#fff2cf';
    ctx.font = 'bold 19px "Segoe UI Symbol", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('↔', sling.x, sling.y + 5);

    if (handleActive && pointerMode !== 'aim') {
      ctx.globalAlpha = 0.96;
      ctx.fillStyle = 'rgba(38, 23, 10, 0.9)';
      roundRect(sling.x - 42, sling.y + 33, 84, 24, 12);
      ctx.fill();
      ctx.fillStyle = '#fff3d1';
      ctx.font = '12px "Microsoft YaHei UI", sans-serif';
      ctx.fillText('拖动弹弓', sling.x, sling.y + 45);
    }
    ctx.restore();

    if (fsm.state === State.SLING_READY) {
      pet.x = anchor.x;
      pet.y = anchor.y;
    }
  }

  function drawAimGuide() {
    if (pointerMode !== 'aim') return;
    const anchor = slingAnchor();
    const vx = (anchor.x - pet.x) * 7.2;
    const vy = (anchor.y - pet.y) * 7.2;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 245, 205, 0.72)';
    for (let i = 1; i <= 9; i += 1) {
      const t = i * 0.105;
      ctx.globalAlpha = 1 - i / 11;
      ctx.beginPath();
      ctx.arc(
        anchor.x + vx * t,
        anchor.y + vy * t + 0.5 * GRAVITY * t * t,
        Math.max(2, 5 - i * 0.3),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.restore();
  }

  function poseForState(now) {
    const t = now / 1000;
    const pose = { rotation: pet.rotation, sx: 1, sy: 1, bob: 0, flip: pet.direction < 0 };
    if (fsm.state === State.SLING_READY) {
      pose.bob = Math.sin(t * 3.2) * 2;
      pose.sy = 1 + Math.sin(t * 3.2) * 0.018;
    } else if (fsm.state === State.SLING_MOVING) {
      pose.rotation = Math.sin(t * 12) * 0.08;
      pose.sx = 0.96;
      pose.sy = 1.04;
    } else if (fsm.state === State.AIM_LEFT || fsm.state === State.AIM_RIGHT || fsm.state === State.AIM_UP) {
      pose.rotation = fsm.state === State.AIM_LEFT ? -0.14 : fsm.state === State.AIM_RIGHT ? 0.14 : 0;
      pose.sx = 1.08;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_LEFT) {
      pose.rotation = -0.2;
      pose.sx = 1.07;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_RIGHT) {
      pose.rotation = 0.2;
      pose.sx = 1.07;
      pose.sy = 0.94;
    } else if (fsm.state === State.DRAG_UP) {
      pose.rotation = Math.sin(t * 14) * 0.045;
      pose.sx = 0.94;
      pose.sy = 1.1;
    } else if (fsm.state === State.DRAG_DOWN) {
      pose.sx = 1.1;
      pose.sy = 0.9;
    } else if (fsm.state === State.DRAG_HOLD) {
      pose.rotation = Math.sin(t * 9) * 0.035;
      pose.sy = 1.03;
    } else if (fsm.state === State.FLY_RISE_LEFT || fsm.state === State.FLY_RISE_RIGHT) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.36 * pet.direction;
      pose.sx = 1.08;
      pose.sy = 0.94;
    } else if (fsm.state === State.FLY_FALL_LEFT || fsm.state === State.FLY_FALL_RIGHT) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.28 * pet.direction;
      pose.sx = 0.96;
      pose.sy = 1.06;
    } else if (fsm.state === State.IMPACT) {
      pose.rotation = Math.sin(t * 42) * 0.16;
      pose.sx = 1.15;
      pose.sy = 0.83;
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      const side = fsm.state === State.PUNCHED_LEFT ? -1 : 1;
      pose.rotation = side * (0.28 + Math.sin(t * 36) * 0.09);
      pose.sx = 1.18;
      pose.sy = 0.8;
      pose.flip = side < 0;
    } else if (fsm.state === State.HEART) {
      pose.rotation = Math.sin(t * 8) * 0.045;
      pose.sx = 1.04 + Math.sin(t * 11) * 0.035;
      pose.sy = 1.04 + Math.sin(t * 11) * 0.035;
      pose.bob = -5 - Math.abs(Math.sin(t * 5)) * 3;
    } else if (fsm.state === State.LANDING) {
      const settle = Math.exp(-fsm.age * 7);
      pose.sx = 1 + settle * 0.16;
      pose.sy = 1 - settle * 0.18;
      pose.bob = -Math.sin(fsm.age * 18) * settle * 4;
    } else if (fsm.state === State.IDLE) {
      pose.sy = 1 + Math.sin(t * 2.3) * 0.02;
      pose.bob = Math.sin(t * 2.3) * 1.2;
    } else if (fsm.state === State.WALK_LEFT || fsm.state === State.WALK_RIGHT) {
      pose.rotation = Math.sin(t * 10) * 0.06 * pet.direction;
      pose.bob = -Math.abs(Math.sin(t * 10)) * 3;
      pose.sx = 1.03;
      pose.sy = 0.97;
    }

    if (pet.squish > 0) {
      pose.sx *= 1 + pet.squish * 0.12;
      pose.sy *= 1 - pet.squish * 0.14;
    }
    return pose;
  }

  function drawPet(now) {
    if (!sprite.complete || sprite.naturalWidth === 0) return;
    const pose = poseForState(now);
    ctx.save();
    ctx.translate(pet.x, pet.y + pose.bob);
    ctx.rotate(pose.rotation);
    ctx.scale(pose.flip ? -pose.sx : pose.sx, pose.sy);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 5;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sprite, -PET_SIZE / 2, -PET_SIZE / 2, PET_SIZE, PET_SIZE);
    ctx.restore();
  }

  function drawRemotePets(now) {
    const t = now / 1000;
    for (const remote of remotePets.values()) {
      const image = remote.image;
      if (!image?.complete || image.naturalWidth === 0) continue;
      const walking = remote.state === State.WALK_LEFT || remote.state === State.WALK_RIGHT;
      const airborne = airborneStates.has(remote.state);
      const punched = remote.state === State.PUNCHED_LEFT || remote.state === State.PUNCHED_RIGHT;
      const loved = remote.state === State.HEART;
      const stateHit = punched ? 0.9 : 0;
      const hitScale = Math.max(stateHit, remote.hit > 0 ? Math.sin(remote.hit * Math.PI) : 0);
      const bob = loved
        ? -5 - Math.abs(Math.sin(t * 5)) * 3
        : walking ? -Math.abs(Math.sin(t * 10)) * 3 : Math.sin(t * 2.3) * 1.2;
      const rotation = punched
        ? (remote.state === State.PUNCHED_LEFT ? -1 : 1) * (0.28 + Math.sin(t * 36) * 0.09)
        : airborne
        ? Math.atan2(remote.vy, Math.abs(remote.vx || 1)) * 0.25 * remote.direction
        : walking ? Math.sin(t * 10) * 0.06 * remote.direction : 0;

      ctx.save();
      ctx.translate(remote.x, remote.y + bob);
      ctx.rotate(rotation + hitScale * 0.12);
      ctx.scale(
        (remote.direction < 0 ? -1 : 1) * (1 + hitScale * 0.14),
        1 - hitScale * 0.16
      );
      ctx.globalAlpha = 0.9;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 5;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, -PET_SIZE / 2, -PET_SIZE / 2, PET_SIZE, PET_SIZE);
      ctx.restore();

      if (loved && Math.floor(t * 4) % 2 === 0) {
        ctx.save();
        ctx.globalAlpha = 0.82;
        ctx.fillStyle = '#ff4f86';
        ctx.font = 'bold 20px "Segoe UI Symbol", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('♥', remote.x - 28, remote.y - 52);
        ctx.fillText('♥', remote.x + 30, remote.y - 62);
        ctx.restore();
      }
    }
  }

  function drawInteractionParticles() {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const particle of interactionParticles) {
      const remaining = Math.max(0, 1 - particle.age / particle.life);
      ctx.globalAlpha = remaining;
      ctx.fillStyle = '#ff4f86';
      ctx.font = `bold ${particle.size}px "Segoe UI Symbol", sans-serif`;
      ctx.fillText('♥', particle.x, particle.y);
    }
    ctx.restore();
  }

  function frame(now) {
    const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    ctx.clearRect(0, 0, desktop.width, desktop.height);
    drawAimGuide();
    drawSling();
    drawRemotePets(now);
    drawPet(now);
    drawInteractionParticles();
    publishNetworkSnapshot(now);

    window.__petDebug.frames += 1;
    window.__petDebug.spriteLoaded = sprite.complete && sprite.naturalWidth > 0;
    window.__petDebug.state = fsm.state;
    window.__petDebug.transitionCount = fsm.transitionCount;
    window.__petDebug.sling = { x: sling.x, y: sling.y };
    window.__petDebug.remotePetCount = remotePets.size;
    window.__petDebug.petCollisionEngine = true;
    window.__petDebug.collisionEngineSelfTestPassed = collisionEngineSelfTestPassed;
    window.__petDebug.petCollisionCount = petCollisionEngine.collisionCount;
    requestAnimationFrame(frame);
  }

  window.desktopPet.onDesktopBounds((value) => {
    const wasMounted = fsm.state === State.SLING_READY || fsm.state === State.SLING_MOVING;
    const displayChanged = receivedDesktopBounds &&
      String(desktop.selectedDisplayId) !== String(value.selectedDisplayId);
    desktop = value;
    receivedDesktopBounds = true;
    resize();
    loadSlingPosition();
    if (displayChanged) Object.assign(sling, defaultSlingPoint());
    clampSling();
    if (displayChanged) saveSlingPosition();
    if (wasMounted || displayChanged) resetPet(false);
    clampPetToSelectedDisplay();
    for (const remote of remotePets.values()) {
      if (!remote.space) continue;
      const target = networkSpaceToPoint(remote.space, remote.targetDisplayId);
      remote.x = target.x;
      remote.y = target.y;
      remote.targetX = target.x;
      remote.targetY = target.y;
    }
  });

  window.desktopPet.onPetProfile(applyPetProfile);
  window.desktopPet.onCommand((command) => {
    if (command === 'reset') resetPet(true);
    if (command === 'launch') randomLaunch();
  });

  window.desktopPet.onRemotePet(receiveRemotePet);
  window.desktopPet.onRemotePetRemoved((petId) => {
    remotePets.delete(petId);
  });
  window.desktopPet.onPetInteraction(applyInteraction);
  window.desktopPet.onRemoteInteractionCommand(({ targetPetId, action }) => {
    window.desktopPet.sendInteraction(targetPetId, action);
  });

  window.addEventListener('resize', resize);
  resize();
  loadSlingPosition();
  resetPet(true);
  requestAnimationFrame(frame);
})();
