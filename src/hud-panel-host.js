(function exposePetHudPanelHost(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetHudPanelHost = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  class HudPanelHost {
    constructor({
      root,
      model,
      api = typeof window !== 'undefined' ? window.PetHudPanels : null
    } = {}) {
      if (!root) throw new TypeError('HudPanelHost requires a layer root');
      if (!model || typeof model.subscribe !== 'function') {
        throw new TypeError('HudPanelHost requires a HudModel');
      }
      this.root = root;
      this.model = model;
      this.api = api;
      this.currentPanel = null;
      this.opened = false;
      this.revision = 0;
      this.unsubscribe = model.subscribe((view) => this.render(view));
      this.render(model.view);
    }

    render(view) {
      const panel = view.activePanel;
      if (panel === this.currentPanel) return;
      const revision = ++this.revision;
      this.currentPanel = panel;
      if (!panel) {
        this.root.classList.remove('is-open');
        this.root.inert = true;
        // Stop intercepting input immediately, but keep React mounted during the fade.
        const finish = () => {
          if (revision !== this.revision || !this.opened) return;
          this.opened = false;
          this.api?.close?.();
        };
        const fade = this.root.getAnimations?.().find(item => item.transitionProperty === 'opacity');
        if (fade) fade.finished.then(finish, finish);
        else finish();
        this.root.setAttribute('aria-hidden', 'true');
        this.root.removeAttribute('data-panel');
        delete this.root.dataset.panel;
        return;
      }
      if (!this.api || typeof this.api.open !== 'function') {
        this.currentPanel = null;
        console.error('HUD_PANEL_API_MISSING');
        return;
      }
      this.root.inert = false;
      this.root.classList.add('is-open');
      this.root.setAttribute('aria-hidden', 'false');
      this.root.dataset.panel = panel;
      try {
        this.api.open({
          layer: this.root,
          panel,
          onClose: () => this.model.closePanel()
        });
        this.opened = true;
      } catch (error) {
        this.currentPanel = null;
        this.opened = false;
        this.root.classList.remove('is-open');
        this.root.setAttribute('aria-hidden', 'true');
        delete this.root.dataset.panel;
        console.error(`HUD_PANEL_OPEN_FAILED ${error.message}`);
      }
    }

    dispose() {
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
      if (this.opened) this.api?.close?.();
      this.opened = false;
      this.currentPanel = null;
    }
  }

  return { HudPanelHost };
});
