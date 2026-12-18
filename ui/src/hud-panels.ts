import { mount, unmount } from 'svelte';
import PanelApp from './PanelApp.svelte';
import type { PanelId } from './lib/panel-client';
import panelCss from './app.css?inline';

interface OpenPanelOptions {
  layer: HTMLElement;
  panel: PanelId;
  onClose: () => void;
  onOpenPanel: (panel: PanelId) => void;
}

let mountedPanel: Record<string, unknown> | null = null;
let mountTarget: HTMLElement | null = null;
let activeLayer: HTMLElement | null = null;

function ensureMountTarget(layer: HTMLElement): HTMLElement {
  activeLayer = layer;
  let shadow = layer.shadowRoot;
  if (!shadow) {
    shadow = layer.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = panelCss;
    shadow.append(style);
  }
  let target = shadow.querySelector<HTMLElement>('.hud-ui-root');
  if (!target) {
    target = document.createElement('div');
    target.className = 'hud-ui-root';
    shadow.append(target);
  }
  return target;
}

function closePanel(): void {
  const panel = mountedPanel;
  mountedPanel = null;
  if (panel) {
    void unmount(panel, { outro: false }).catch((error) => {
      console.error(`HUD_PANEL_CLOSE_FAILED ${error?.message || error}`);
    });
  }
  if (mountTarget) mountTarget.replaceChildren();
  mountTarget = null;
}

export function close(): void {
  closePanel();
  activeLayer = null;
}

export function open(options: OpenPanelOptions): void {
  closePanel();
  if (!options?.layer || typeof options.layer.attachShadow !== 'function') {
    throw new TypeError('HUD panel layer is invalid');
  }
  mountTarget = ensureMountTarget(options.layer);
  mountedPanel = mount(PanelApp, {
    target: mountTarget,
    props: {
      panel: options.panel,
      onClose: options.onClose,
      onOpenPanel: options.onOpenPanel
    }
  }) as Record<string, unknown>;
}

export function activePanelLayer(): HTMLElement | null {
  return activeLayer;
}
