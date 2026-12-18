'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createPetStateMachine = factory;
})(typeof window !== 'undefined' ? window : globalThis, function createPetStateMachine({
  pet, stateModel, basePoseForState, canTransitionPetState, getProfileStates,
  isRecovering, isFlying, releaseRemoteGrab, syncActivePetCollider, HEART_REACTION_DURATION
}) {
  const { State, stateLabels, groups: { wallCling: wallClingStates } } = stateModel;
  class PetStateMachine {
    constructor() {
      this.state = State.IDLE;
      this.previous = null;
      this.age = 0;
      this.reason = 'startup';
      this.transitionCount = 0;
    }

    transition(next, reason = '') {
      if (!stateLabels[next]) throw new Error(`Unknown pet state: ${next}`);
      if (next === this.state) return;
      const fromProfileState = basePoseForState(this.state);
      const toProfileState = basePoseForState(next);
      if (!canTransitionPetState(
        getProfileStates(),
        fromProfileState,
        toProfileState
      )) return false;
      if (isRecovering() &&
          reason !== 'local-punch' &&
          reason !== 'remote-punch' &&
          reason !== 'punch-return-start') {
        return false;
      }
      if (this.state === State.HEART &&
          this.age <= HEART_REACTION_DURATION &&
          reason !== 'self-test' && reason !== 'self-test-complete') {
        return false;
      }
      const remoteInteractionTransition = reason.startsWith('remote-grab') ||
        reason.startsWith('remote-slingshot');
      if (!remoteInteractionTransition) releaseRemoteGrab();
      this.previous = this.state;
      this.state = next;
      this.age = 0;
      this.reason = reason;
      this.transitionCount += 1;
      syncActivePetCollider();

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
      } else if (next === State.DIZZY || next === State.SLEEP) {
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
      } else if (wallClingStates.has(next)) {
        pet.direction = next === State.WALL_CLING_LEFT ? -1 : 1;
        pet.wallClingCountdown = 1.4 + Math.random() * 1.8;
        pet.vx = 0;
        pet.vy = 0;
        pet.rotation = 0;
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
      if (isFlying()) {
        if (pet.vx !== 0) pet.direction = pet.vx < 0 ? -1 : 1;
        this.transition(
          pet.direction < 0 ? State.FLY_LEFT : State.FLY_RIGHT,
          'slingshot-horizontal-direction'
        );
        return;
      }
      pet.direction = pet.vx < 0 ? -1 : 1;
      if (pet.vy < -35) {
        this.transition(pet.vx < 0 ? State.FLY_RISE_LEFT : State.FLY_RISE_RIGHT, 'velocity-rising');
      } else {
        this.transition(pet.vx < 0 ? State.FLY_FALL_LEFT : State.FLY_FALL_RIGHT, 'velocity-falling');
      }
    }
  }

  const fsm = new PetStateMachine();

  return {
    fsm
  };
});
