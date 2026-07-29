(function exposeSlingshotScene(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetSlingshotScene = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  class SlingshotScene {
    constructor({
      requestExit = () => {},
      enter = () => {},
      update = () => {},
      draw = () => {},
      publicPose = () => null,
      shouldExit = () => false
    } = {}) {
      this.requestExit = requestExit;
      this.enterScene = enter;
      this.updateScene = update;
      this.drawScene = draw;
      this.readPublicPose = publicPose;
      this.shouldExit = shouldExit;
    }

    start() {
      this.enterScene();
    }

    stop() {}

    update(dt) {
      this.updateScene(dt);
      if (this.shouldExit()) this.requestExit('launch-complete');
    }

    draw(context) {
      this.drawScene(context);
    }

    handleInput() {
      return false;
    }

    publicPose() {
      return this.readPublicPose();
    }

    rules() {
      return { kind: 'slingshot', exitAfterLanding: true };
    }
  }

  return { SlingshotScene };
});
