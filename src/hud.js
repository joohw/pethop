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
    sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    download: '<path d="M12 3v12M7 11l5 5 5-5M5 20h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevronDown: '<path d="M6 9l6 6 6-6"/>',
    chevronUp: '<path d="M6 15l6-6 6 6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    wifi: '<path d="M3 9a15 15 0 0 1 18 0M6 13a10 10 0 0 1 12 0M9 17a5 5 0 0 1 6 0"/><circle cx="12" cy="20" r="1"/>',
    package: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    power: '<path d="M12 3v9"/><path d="M7.5 6.5a7 7 0 1 0 9 0"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    roomExit: '<path d="M10 5H5v14h5M14 8l4 4-4 4M18 12H9"/>'
  });

  const MANAGEMENT_ACTIONS = Object.freeze([
    { route: '/petnet', label: '宠联网', icon: 'globe', hint: '创建或加入宠联网房间' },
    { route: '/lan', label: '局域网', icon: 'wifi', hint: '连接附近的局域网设备' },
    { route: '/pets', label: '宠物包', icon: 'package', hint: '导入、启用或删除宠物包' },
    { route: '/pet', label: '宠物属性', icon: 'paw', hint: '修改显示名称等属性' },
    { route: '/settings', label: '设置', icon: 'settings', hint: '打开应用设置' }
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
      this.handleKeyDown = (event) => {
        if (event.key === 'Escape' && this.model.view.panelOpen) {
          this.model.setPanelOpen(false);
        }
      };
      this.root.addEventListener('click', this.handleClick);
      this.root.addEventListener('mousedown', this.handleMouseDown);
      this.root.addEventListener('contextmenu', this.handleContextMenu);
      window.addEventListener('keydown', this.handleKeyDown);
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
      this.root.classList.toggle('is-panel-open', view.panelOpen);
      this.root.classList.toggle('is-locked', snapshot.tools.locked);
      if (!view.ready) {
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

      const petChips = snapshot.pets.items.map((pet) => {
        const active = pet.selected === true || pet.key === snapshot.pets.activeKey;
        const disabled = pet.kind === 'external' || pending.has('pet.activate');
        return `<button type="button" class="hud-chip hud-pet-chip${active ? ' is-active' : ''}" data-hud-action="pet.activate" data-pet-kind="${escapeHtml(pet.kind)}" data-pet-id="${escapeHtml(pet.id)}" aria-pressed="${active}" title="${escapeHtml(pet.name)}"${disabled ? ' disabled' : ''}><span class="hud-chip-mark" aria-hidden="true">${escapeHtml(String(pet.name || '?').slice(0, 1))}</span><span>${escapeHtml(pet.name)}</span></button>`;
      }).join('');

      const displayChips = snapshot.displays.items.length > 1
        ? snapshot.displays.items.map((display) => {
          const active = String(display.id) === String(snapshot.displays.activeId);
          const disabled = pending.has('display.activate');
          return `<button type="button" class="hud-chip${active ? ' is-active' : ''}" data-hud-action="display.activate" data-display-id="${escapeHtml(display.id)}" aria-pressed="${active}" title="${escapeHtml(display.label)}"${disabled ? ' disabled' : ''}>${icon('monitor')}<span>${escapeHtml(display.label)}</span></button>`;
        }).join('')
        : '';

      const managementButtons = MANAGEMENT_ACTIONS.map((action) =>
        `<button type="button" class="hud-app-action" data-hud-action="management.open" data-route="${escapeHtml(action.route)}" title="${escapeHtml(action.hint)}"${pending.has('management.open') ? ' disabled' : ''}>${icon(action.icon)}<span>${escapeHtml(action.label)}</span></button>`
      ).join('');

      const networkText = snapshot.network.remotePetCount > 0
        ? `房间在线 · 远端 ${snapshot.network.remotePetCount}`
        : '已连接房间';
      const networkFooter = snapshot.network.connected
        ? `<span class="hud-network-state">${icon('globe')}<span>${escapeHtml(networkText)}</span></span><button type="button" class="hud-footer-action" data-hud-action="network.leave"${pending.has('network.leave') ? ' disabled' : ''}>${icon('roomExit')}<span>退出房间</span></button>`
        : `<span class="hud-network-state is-offline">${icon('globe')}<span>未连接房间</span></span>`;
      const panel = view.panelOpen ? `
        <section class="hud-panel" aria-label="桌宠控制中心">
          <header class="hud-panel-header">
            <div>
              <strong>控制中心</strong>
              <span>pethop v${escapeHtml(snapshot.version || '…')}</span>
            </div>
            <button type="button" class="hud-panel-close" data-hud-action="hud.close-panel" aria-label="收起控制中心">${icon('close')}</button>
          </header>
          <div class="hud-panel-scroll">
            <div class="hud-section">
              <div class="hud-section-title"><span>宠物</span><small>${snapshot.pets.items.length} 个</small></div>
              <div class="hud-chips">${petChips || '<span class="hud-empty">暂无可用宠物</span>'}</div>
            </div>
            ${displayChips ? `<div class="hud-section"><div class="hud-section-title"><span>显示器</span><small>HUD 与桌宠的活动屏幕</small></div><div class="hud-chips">${displayChips}</div></div>` : ''}
            <div class="hud-section">
              <div class="hud-section-title"><span>应用</span><small>管理中心快捷入口</small></div>
              <div class="hud-app-grid">${managementButtons}</div>
            </div>
          </div>
          <footer class="hud-panel-footer">
            <div class="hud-network">${networkFooter}</div>
            <div class="hud-footer-actions">
              <button type="button" class="hud-footer-action is-danger" data-hud-action="app.quit"${pending.has('app.quit') ? ' disabled' : ''}>${icon('power')}<span>退出</span></button>
            </div>
          </footer>
        </section>
      ` : '';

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

      this.root.innerHTML = `
        ${panel}
        ${notice}
        <div class="hud-bar" role="toolbar" aria-label="桌宠工具">
          <div class="hud-tools" role="group" aria-label="互动工具">${tools}</div>
          <span class="hud-divider" aria-hidden="true"></span>
          <button type="button" class="hud-pet-button" data-hud-action="hud.toggle-panel" aria-expanded="${view.panelOpen}" title="宠物与应用">
            ${icon('paw')}
            <span class="hud-pet-name">${escapeHtml(activePetName)}</span>
            <span class="hud-network-dot${snapshot.network.connected ? ' is-online' : ''}" aria-hidden="true"></span>
          </button>
          ${updatePill}
          <button type="button" class="hud-icon-button" data-hud-action="management.open" data-route="/settings" title="设置" aria-label="设置"${pending.has('management.open') ? ' disabled' : ''}>${icon('settings')}</button>
          <button type="button" class="hud-icon-button hud-panel-toggle${view.panelOpen ? ' is-open' : ''}" data-hud-action="hud.toggle-panel" title="${view.panelOpen ? '收起控制中心' : '展开控制中心'}" aria-label="控制中心" aria-expanded="${view.panelOpen}">${icon(view.panelOpen ? 'chevronDown' : 'sliders')}</button>
        </div>
      `;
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
      } else if (action === 'pet.activate') {
        void this.model.selectPet(target.dataset.petKind, target.dataset.petId);
      } else if (action === 'display.activate') {
        void this.model.selectDisplay(target.dataset.displayId);
      } else if (action === 'management.open') {
        void this.model.openManagement(target.dataset.route);
      } else if (action === 'network.leave') {
        void this.model.leaveRoom();
      } else if (action === 'update.install') {
        void this.model.installUpdate();
      } else if (action === 'app.quit') {
        void this.model.quit();
      } else if (action === 'hud.toggle-panel') {
        this.model.togglePanel();
      } else if (action === 'hud.close-panel') {
        this.model.setPanelOpen(false);
      } else if (action === 'hud.dismiss-notice') {
        this.model.clearNotice();
      }
    }

    dispose() {
      this.root.removeEventListener('click', this.handleClick);
      this.root.removeEventListener('mousedown', this.handleMouseDown);
      this.root.removeEventListener('contextmenu', this.handleContextMenu);
      window.removeEventListener('keydown', this.handleKeyDown);
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  return { PetHudView, HUD_ICONS, MANAGEMENT_ACTIONS, updateProgressLabel };
});
