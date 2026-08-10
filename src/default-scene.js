(function exposeDefaultScene(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetDefaultScene = api;
})(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  class DefaultDesktopScene {
    constructor({
      update = () => {},
      draw = () => {},
      publicPose = () => null,
      handleInput = () => false,
      coordinates = null
    } = {}) {
      this.updateDesktop = update;
      this.drawDesktop = draw;
      this.readPublicPose = publicPose;
      this.handleDesktopInput = handleInput;
      this.coordinates = coordinates;
    }

    start() {}

    stop() {}

    update(dt) {
      this.updateDesktop(dt);
    }

    draw(context) {
      this.drawDesktop(context);
    }

    handleInput(input, sceneContext) {
      return this.handleDesktopInput(input, sceneContext);
    }

    publicPose() {
      return this.readPublicPose();
    }

    rules() {
      return { persistent: true, kind: 'desktop' };
    }
  }

  return { DefaultDesktopScene };
});
