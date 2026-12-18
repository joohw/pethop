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
      this.unsubscribe = model.subscribe((view) => this.render(view));
      this.render(model.view);
    }

    render(view) {
      const panel = view.activePanel;
      if (panel === this.currentPanel) return;
      this.currentPanel = panel;
      if (!panel) {
        if (this.opened) this.api?.close?.();
        this.opened = false;
        this.root.classList.remove('is-open');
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
      this.root.classList.add('is-open');
      this.root.setAttribute('aria-hidden', 'false');
      this.root.dataset.panel = panel;
      try {
        this.api.open({
          layer: this.root,
          panel,
          onClose: () => this.model.closePanel(),
          onOpenPanel: (nextPanel) => this.model.openPanel(nextPanel)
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
