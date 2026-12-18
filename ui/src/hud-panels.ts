import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import PanelApp from './PanelApp';
import type { PanelId } from './lib/panel-client';
import panelCss from './app.css?inline';

interface OpenPanelOptions {
  layer: HTMLElement;
  panel: PanelId;
  onClose: () => void;
}

let mountedPanel: Root | null = null;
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
  panel?.unmount();
}

export function close(): void {
  closePanel();
  activeLayer = null;
}

export function open(options: OpenPanelOptions): void {
  if (!options?.layer || typeof options.layer.attachShadow !== 'function') {
    throw new TypeError('HUD panel layer is invalid');
  }
  // Keep the shell mounted so switching pages does not replay its entrance.
  if (!mountedPanel || activeLayer !== options.layer) {
    closePanel();
    const mountTarget = ensureMountTarget(options.layer);
    mountedPanel = createRoot(mountTarget);
  }
  mountedPanel.render(
    createElement(PanelApp, {
      panel: options.panel,
      onClose: options.onClose
    })
  );
}

export function activePanelLayer(): HTMLElement | null {
  return activeLayer;
}
