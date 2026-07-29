(function universalRenderEngine(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetRenderEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function createRenderEngineApi() {
  'use strict';

  class DesktopPetEngine {
    constructor({
      context,
      runtime,
      getBounds,
      updateGlobal = () => {},
      beforeDraw = () => {},
      afterFrame = () => {},
      requestFrame = (callback) => requestAnimationFrame(callback)
    }) {
      if (!context || !runtime || typeof getBounds !== 'function') {
        throw new TypeError('DesktopPetEngine requires context, runtime and getBounds');
      }
      this.context = context;
      this.runtime = runtime;
      this.getBounds = getBounds;
      this.updateGlobal = updateGlobal;
      this.beforeDraw = beforeDraw;
      this.afterFrame = afterFrame;
      this.requestFrame = requestFrame;
      this.branches = [];
      this.lastTime = null;
      this.running = false;
      this.boundFrame = (now) => this.frame(now);
    }

    registerBranch({ id, matches, afterDraw }) {
      if (typeof id !== 'string' || !id ||
          typeof matches !== 'function' ||
          typeof afterDraw !== 'function') {
        throw new TypeError('Render branches require id, matches and afterDraw');
      }
      this.branches.push({ id, matches, afterDraw });
      return this;
    }

    resolveBranch(activeScene) {
      return this.branches.find((branch) => branch.matches(activeScene)) || null;
    }

    frame(now) {
      const previous = this.lastTime === null ? now : this.lastTime;
      const dt = Math.min(0.032, Math.max(0.001, (now - previous) / 1000));
      this.lastTime = now;
      this.updateGlobal(dt, now);
      this.runtime.update(dt);
      this.beforeDraw(dt, now);
      const bounds = this.getBounds();
      this.context.clearRect(0, 0, bounds.width, bounds.height);
      this.runtime.draw(this.context);
      const activeScene = this.runtime.active || null;
      const branch = this.resolveBranch(activeScene);
      if (!branch) throw new Error(`No render branch for scene: ${activeScene?.gameId || 'none'}`);
      branch.afterDraw({ activeScene, dt, now });
      this.afterFrame({ activeScene, branchId: branch.id, dt, now });
      if (this.running) this.requestFrame(this.boundFrame);
      return branch.id;
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.requestFrame(this.boundFrame);
    }

    stop() {
      this.running = false;
    }
  }

  return { DesktopPetEngine };
});
