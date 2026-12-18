(function (factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pet-state-model'));
  } else {
    window.PetDesktopPose = factory(window.PetStateModel);
  }
})(function (model) {
  'use strict';

  const { State, groups } = model;
  const {
    airborne: airborneStates,
    slingshotFlight: slingshotFlightStates,
    wallCling: wallClingStates
  } = groups;
  const hitPoseStates = new Set([
    State.IMPACT, State.PUNCHED_LEFT, State.PUNCHED_RIGHT
  ]);

  function poseForState(now, fsm, pet) {
    const t = now / 1000;
    const pose = { rotation: pet.rotation, sx: 1, sy: 1, bob: 0, flip: false };
    if (fsm.state === State.SLING_READY) {
      pose.bob = Math.sin(t * 3.2) * 2;
      pose.sy = 1 + Math.sin(t * 3.2) * 0.018;
    } else if (fsm.state === State.SLING_MOVING) {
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
    } else if (slingshotFlightStates.has(fsm.state)) {
      pose.rotation = Math.atan2(pet.vy, Math.abs(pet.vx || 1)) * 0.24 * pet.direction;
      pose.sx = 1.05;
      pose.sy = 0.96;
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
    } else if (fsm.state === State.PUNCHED_LEFT || fsm.state === State.PUNCHED_RIGHT) {
      const side = fsm.state === State.PUNCHED_LEFT ? -1 : 1;
      pose.rotation = side * (0.28 + Math.sin(t * 36) * 0.09);
    } else if (fsm.state === State.HEART) {
      pose.rotation = Math.sin(t * 8) * 0.045;
      pose.sx = 1.04 + Math.sin(t * 11) * 0.035;
      pose.sy = 1.04 + Math.sin(t * 11) * 0.035;
      pose.bob = -5 - Math.abs(Math.sin(t * 5)) * 3;
    } else if (fsm.state === State.DIZZY) {
      pose.rotation = Math.sin(t * 16) * 0.12;
      pose.bob = Math.sin(t * 8) * 2;
    } else if (fsm.state === State.SLEEP) {
      pose.sy = 0.96 + Math.sin(t * 1.6) * 0.015;
    } else if (fsm.state === State.LANDING) {
      const settle = Math.exp(-fsm.age * 7);
      pose.sx = 1 + settle * 0.16;
      pose.sy = 1 - settle * 0.18;
      pose.bob = -Math.sin(fsm.age * 18) * settle * 4;
    } else if (fsm.state === State.IDLE) {
      pose.sy = 1 + Math.sin(t * 2.3) * 0.02;
      pose.bob = Math.sin(t * 2.3) * 1.2;
    } else if (wallClingStates.has(fsm.state)) {
      pose.bob = Math.sin(t * 3.6) * 1.2;
    }

    if (pet.squish > 0 && !hitPoseStates.has(fsm.state)) {
      pose.sx *= 1 + pet.squish * 0.12;
      pose.sy *= 1 - pet.squish * 0.14;
    }
    return pose;
  }

  function basePoseForState(state) {
    if (state === State.WALK_LEFT || state === State.DRAG_LEFT || state === State.AIM_LEFT) {
      return 'walk';
    }
    if (state === State.WALK_RIGHT || state === State.DRAG_RIGHT || state === State.AIM_RIGHT) {
      return 'walk';
    }
    if (slingshotFlightStates.has(state)) return 'walk';
    if (airborneStates.has(state)) return 'jump';
    if (state === State.DRAG_DOWN) return 'walk';
    if (state === State.DRAG_UP || state === State.AIM_UP) return 'idle';
    if (state === State.IMPACT ||
        state === State.PUNCHED_LEFT || state === State.PUNCHED_RIGHT) return 'hit';
    if (state === State.HEART) return 'interact';
    if (state === State.DIZZY) return 'dizzy';
    if (state === State.SLEEP) return 'sleep';
    if (state === State.LANDING || state === State.SLING_MOVING) {
      return 'walk';
    }
    return 'idle';
  }

  return { poseForState, basePoseForState, hitPoseStates };
});
