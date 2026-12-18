(function exposeHudModel(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetHudModel = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  function normalizeSnapshot(snapshot) {
    const input = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const tools = input.tools && typeof input.tools === 'object' ? input.tools : {};
    const pets = input.pets && typeof input.pets === 'object' ? input.pets : {};
    const displays = input.displays && typeof input.displays === 'object' ? input.displays : {};
    const network = input.network && typeof input.network === 'object' ? input.network : {};
    const update = input.update && typeof input.update === 'object' ? input.update : {};
    return {
      revision: Number.isInteger(input.revision) ? input.revision : 0,
      version: typeof input.version === 'string' ? input.version : '',
      tools: {
        items: Array.isArray(tools.items) ? tools.items.map((item) => ({ ...item })) : [],
        activeId: typeof tools.activeId === 'string' ? tools.activeId : '',
        locked: tools.locked === true
      },
      pets: {
        items: Array.isArray(pets.items) ? pets.items.map((item) => ({ ...item })) : [],
        activeKey: typeof pets.activeKey === 'string' ? pets.activeKey : ''
      },
      displays: {
        items: Array.isArray(displays.items) ? displays.items.map((item) => ({ ...item })) : [],
        activeId: displays.activeId ?? null
      },
      network: {
        connected: network.connected === true,
        petnetConnected: network.petnetConnected === true,
        remotePetCount: Number.isFinite(Number(network.remotePetCount))
          ? Math.max(0, Number(network.remotePetCount))
          : 0
      },
      update: {
        available: update.available === true,
        latestVersion: update.latestVersion ?? null,
        installing: update.installing === true,
        phase: update.phase ?? null,
        percent: Number.isFinite(update.percent) ? update.percent : null
      }
    };
  }

  function normalizeResult(result) {
    if (result && typeof result === 'object' && typeof result.ok === 'boolean') {
      return result;
    }
    return { ok: false, error: '客户端返回了无效结果' };
  }

  const PANEL_IDS = Object.freeze(['petnet', 'lan', 'pet', 'pets', 'settings']);

  function isPanelId(value) {
    return typeof value === 'string' && PANEL_IDS.includes(value);
  }

  /**
   * Surface model for the HUD. It knows only the client channel contract
   * (invoke / snapshot / subscribe) and its own transient view state.
   */
  class HudModel {
    constructor({ client } = {}) {
      if (!client || typeof client.invoke !== 'function' ||
          typeof client.snapshot !== 'function' ||
          typeof client.subscribe !== 'function') {
        throw new TypeError('HudModel requires a client channel');
      }
      this.client = client;
      this.snapshot = normalizeSnapshot(null);
      this.ready = false;
      this.panelOpen = false;
      this.activePanel = null;
      this.pending = new Set();
      this.notice = null;
      this.listeners = new Set();
      this.unsubscribe = null;
      this.unsubscribeOpenPanel = null;
      this.started = false;
      this.disposed = false;
    }

    get view() {
      return {
        ready: this.ready,
        snapshot: this.snapshot,
        panelOpen: this.panelOpen,
        activePanel: this.activePanel,
        pending: [...this.pending],
        busy: this.pending.size > 0,
        notice: this.notice
      };
    }

    subscribe(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('HudModel subscriber must be a function');
      }
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    emit() {
      const view = this.view;
      for (const listener of [...this.listeners]) {
        try {
          listener(view);
        } catch (error) {
          console.error(`HUD_VIEW_FAILED ${error.message}`);
        }
      }
    }

    async start() {
      if (this.started || this.disposed) return this;
      this.started = true;
      const unsubscribe = this.client.subscribe((snapshot) => {
        this.applySnapshot(snapshot);
      });
      this.unsubscribe = typeof unsubscribe === 'function' ? unsubscribe : null;
      if (typeof this.client.on === 'function') {
        const unsubscribeOpenPanel = this.client.on('hud.open-panel', (payload) => {
          if (isPanelId(payload?.panel)) this.openPanel(payload.panel);
        });
        this.unsubscribeOpenPanel = typeof unsubscribeOpenPanel === 'function'
          ? unsubscribeOpenPanel
          : null;
      }
      const snapshot = await this.client.snapshot();
      this.applySnapshot(snapshot);
      return this;
    }

    applySnapshot(snapshot) {
      if (this.disposed) return;
      const next = normalizeSnapshot(snapshot);
      if (this.ready && next.revision < this.snapshot.revision) return;
      this.snapshot = next;
      this.ready = true;
      this.emit();
    }

    setPanelOpen(open) {
      const next = Boolean(open);
      if (this.panelOpen === next && (!next || !this.activePanel)) return;
      if (next) this.activePanel = null;
      this.panelOpen = next;
      this.emit();
    }

    togglePanel() {
      this.setPanelOpen(!this.panelOpen);
    }

    openPanel(panelId) {
      if (!isPanelId(panelId) || this.disposed) return false;
      const changed = this.activePanel !== panelId || this.panelOpen;
      this.activePanel = panelId;
      this.panelOpen = false;
      this.notice = null;
      if (changed) this.emit();
      return true;
    }

    closePanel() {
      if (!this.activePanel) return;
      this.activePanel = null;
      this.emit();
    }

    clearNotice() {
      if (!this.notice) return;
      this.notice = null;
      this.emit();
    }

    async run(method, payload = {}, { key = method } = {}) {
      if (this.disposed) return { ok: false, error: 'HUD 已关闭' };
      const pendingKey = String(key || method);
      if (this.pending.has(pendingKey)) {
        return { ok: false, error: '操作正在进行中' };
      }
      this.pending.add(pendingKey);
      this.notice = null;
      this.emit();
      let result;
      try {
        result = normalizeResult(await this.client.invoke(method, payload));
      } catch (error) {
        result = {
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
      this.pending.delete(pendingKey);
      if (!result.ok) {
        this.notice = { tone: 'error', text: result.error || '操作失败' };
      }
      this.emit();
      return result;
    }

    async activateTool(toolId) {
      return this.run('tools.activate', { toolId }, { key: 'tools.activate' });
    }

    async selectPet(kind, id) {
      const result = await this.run('pet.activate', { kind, id }, { key: 'pet.activate' });
      if (result.ok && this.panelOpen) this.setPanelOpen(false);
      return result;
    }

    async selectDisplay(id) {
      const result = await this.run('display.activate', { id }, { key: 'display.activate' });
      if (result.ok && this.panelOpen) this.setPanelOpen(false);
      return result;
    }

    async leaveRoom() {
      return this.run('network.leave', {}, { key: 'network.leave' });
    }

    async installUpdate() {
      return this.run('update.install', {}, { key: 'update.install' });
    }

    async quit() {
      return this.run('app.quit', {}, { key: 'app.quit' });
    }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
      if (this.unsubscribeOpenPanel) this.unsubscribeOpenPanel();
      this.unsubscribeOpenPanel = null;
      this.listeners.clear();
      this.pending.clear();
    }
  }

  return { HudModel, normalizeSnapshot, PANEL_IDS, isPanelId };
});
