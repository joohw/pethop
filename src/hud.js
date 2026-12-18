(function exposePetHud(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetHud = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  const HUD_ICONS = Object.freeze({
    move: '<path d="M12 2v20M2 12h20"/><path d="M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
    slingshot: '<path d="M12 21v-9"/><path d="M12 12L5 4M12 12l7-8"/><path d="M4 4h4v4M20 4h-4v4"/><circle cx="12" cy="12" r="1.6"/>',
    punch: '<path d="M13.5 4.5l6 6-3 3-6-6z"/><path d="M10.5 9.5l-7 7a1.8 1.8 0 0 0 2.5 2.5l7-7"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    paw: '<circle cx="7" cy="9" r="2"/><circle cx="12" cy="6" r="2"/><circle cx="17" cy="9" r="2"/><path d="M8 16c0-2 1.8-4 4-4s4 2 4 4-1.7 3-4 3-4-1-4-3z"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h4M12 12h8"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/><circle cx="10" cy="12" r="2"/>',
    download: '<path d="M12 3v12M7 11l5 5 5-5M5 20h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  });

  const PANEL_ACTIONS = Object.freeze([
    { panel: 'pet', label: '宠物', icon: 'paw' },
    { panel: 'network', label: '联机', icon: 'globe' },
    { panel: 'settings', label: '系统设置', icon: 'settings' }
  ]);

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  function icon(name, extraClass = '') {
    const path = HUD_ICONS[name] || HUD_ICONS.paw;
    const className = `hud-icon${extraClass ? ` ${extraClass}` : ''}`;
    return `<svg class="${className}" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${path}</svg>`;
  }

  function updateProgressLabel(status) {
    const version = status.latestVersion ? `v${status.latestVersion}` : '新版本';
    if (!status.installing) return `更新到 ${version}`;
    if (status.phase === 'downloading') {
      return Number.isFinite(status.percent)
        ? `下载 ${version} · ${status.percent}%`
        : `下载 ${version}…`;
    }
    if (status.phase === 'verifying' || status.phase === 'ready') return `校验 ${version}…`;
    if (status.phase === 'launching') return `启动 ${version}…`;
    return `更新 ${version}…`;
  }

  class PetHudView {
    constructor({ root, model }) {
      if (!root || typeof root.addEventListener !== 'function') {
        throw new TypeError('PetHudView requires a DOM root');
      }
      if (!model || typeof model.subscribe !== 'function') {
        throw new TypeError('PetHudView requires a HudModel');
      }
      this.root = root;
      this.model = model;
      this.handleClick = (event) => this.onClick(event);
      this.handleMouseDown = (event) => event.stopPropagation();
      this.handleContextMenu = (event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      this.root.addEventListener('click', this.handleClick);
      this.root.addEventListener('mousedown', this.handleMouseDown);
      this.root.addEventListener('contextmenu', this.handleContextMenu);
      this.unsubscribe = this.model.subscribe((view) => this.render(view));
      this.render(this.model.view);
    }

    setAnchor(centerX, bottomY, maxWidth = null) {
      if (!Number.isFinite(centerX) || !Number.isFinite(bottomY)) return;
      this.root.style.left = `${Math.round(centerX)}px`;
      this.root.style.top = `${Math.round(bottomY)}px`;
      if (Number.isFinite(maxWidth) && maxWidth > 0) {
        this.root.style.maxWidth = `${Math.max(180, Math.floor(maxWidth))}px`;
      }
      this.root.classList.add('is-anchored');
    }

    render(view) {
      const { snapshot } = view;
      this.root.classList.toggle('is-ready', view.ready);
      this.root.classList.toggle('is-locked', snapshot.tools.locked);
      if (!view.ready) {
        this.lastMarkup = '';
        this.root.innerHTML = '';
        return;
      }

      const pending = new Set(view.pending || []);
      const activePet = snapshot.pets.items.find((pet) => pet.selected) ||
        snapshot.pets.items.find((pet) => pet.key === snapshot.pets.activeKey) ||
        null;
      const activePetName = activePet?.name || '桌宠';
      const update = snapshot.update;
      const updateAvailable = update.available || update.installing;
      const updateLabel = updateAvailable ? updateProgressLabel(update) : '';
      const updateDisabled = update.installing || pending.has('update.install');
      const toolDisabled = snapshot.tools.locked || pending.has('tools.activate');

      const tools = snapshot.tools.items.map((tool) => {
        const active = snapshot.tools.activeId === tool.id;
        return `<button type="button" class="hud-tool${active ? ' is-active' : ''}" data-hud-action="tool.activate" data-tool-id="${escapeHtml(tool.id)}" aria-pressed="${active}" title="${escapeHtml(tool.instruction || tool.label)}"${toolDisabled ? ' disabled' : ''}>${icon(tool.icon)}<span>${escapeHtml(tool.label)}</span></button>`;
      }).join('');

      const networkHint = snapshot.network.connected
        ? `已连接房间 · 远端 ${snapshot.network.remotePetCount}`
        : '未连接房间';
      const panelButtons = PANEL_ACTIONS.map(({ panel, label, icon: name }) => {
        const hint = panel === 'pet' ? activePetName : panel === 'network' ? networkHint : '';
        return `<button type="button" class="hud-tool hud-panel-button" data-hud-action="panel.open" data-panel="${panel}" aria-expanded="${view.activePanel === panel}" aria-haspopup="dialog" aria-label="${label}" title="${escapeHtml(hint ? label + ' · ' + hint : label)}">${icon(name)}<span>${label}</span></button>`;
      }).join('');

      const notice = view.notice ? `
        <div class="hud-notice" role="alert">
          ${icon('alert')}
          <span>${escapeHtml(view.notice.text)}</span>
          <button type="button" data-hud-action="hud.dismiss-notice" aria-label="关闭提示">${icon('close')}</button>
        </div>
      ` : '';

      const updatePill = updateAvailable ? `
        <button type="button" class="hud-update-pill${update.installing ? ' is-installing' : ''}" data-hud-action="update.install" title="${escapeHtml(updateLabel)}"${updateDisabled ? ' disabled' : ''}>
          ${icon('download')}
          <span>${escapeHtml(updateLabel)}</span>
        </button>
      ` : '';

      const markup = `
        ${notice}
        <div class="hud-bar" role="toolbar" aria-label="桌宠工具">
          <div class="hud-tools" role="group" aria-label="互动工具">${tools}</div>
          <span class="hud-divider" aria-hidden="true"></span>
          ${panelButtons}
          ${updatePill}
        </div>
      `;
      // Preserve a pressed button across snapshots that only change the revision.
      if (markup === this.lastMarkup) return;
      this.lastMarkup = markup;
      this.root.innerHTML = markup;
    }

    onClick(event) {
      const target = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-hud-action]')
        : null;
      if (!target || !this.root.contains(target) || target.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      const action = target.dataset.hudAction;
      if (action === 'tool.activate') {
        void this.model.activateTool(target.dataset.toolId);
      } else if (action === 'panel.open') {
        this.model.togglePanel(target.dataset.panel);
      } else if (action === 'update.install') {
        void this.model.installUpdate();
      } else if (action === 'hud.dismiss-notice') {
        this.model.clearNotice();
      }
    }

    dispose() {
      this.root.removeEventListener('click', this.handleClick);
      this.root.removeEventListener('mousedown', this.handleMouseDown);
      this.root.removeEventListener('contextmenu', this.handleContextMenu);
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  return { PetHudView, HUD_ICONS, PANEL_ACTIONS, updateProgressLabel };
});
