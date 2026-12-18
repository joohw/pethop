import { Button } from './components/ui/button';
import { useState, useLayoutEffect, useRef } from 'react';
import { PackageIcon } from '@phosphor-icons/react/dist/csr/Package';

import { PawPrintIcon } from '@phosphor-icons/react/dist/csr/PawPrint';
import { PlanetIcon } from '@phosphor-icons/react/dist/csr/Planet';
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix';

import ToastHost from './components/ToastHost';
import NetworkPage from './routes/NetworkPage';
import PetsPanel from './routes/PetsPanel';
import SettingsPage from './routes/SettingsPage';
import { usePetImport } from './lib/use-pet-import';
import type { PanelId } from './lib/panel-client';

export default function PanelApp({ panel, onClose }: { panel: PanelId; onClose: () => void }) {
  const titles: Record<PanelId, string> = {
    pet: '宠物',
    network: '联机',
    settings: '系统设置'
  };
  const pageTitle = titles[panel];
  const Emblem = { pet: PawPrintIcon, network: PlanetIcon, settings: GearSixIcon }[panel];

  const [dialogPortalTarget, setDialogPortalTarget] = useState<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scrollbarVisible, setScrollbarVisible] = useState(false);
  const [scrollbarThumbHeight, setScrollbarThumbHeight] = useState(0);
  const [scrollbarThumbOffset, setScrollbarThumbOffset] = useState(0);
  const [scrollbarValue, setScrollbarValue] = useState(0);

  function syncPageScrollbar() {
    const pageBody = bodyRef.current;
    if (!pageBody) return;
    const viewportHeight = pageBody.clientHeight;
    const contentHeight = pageBody.scrollHeight;
    const scrollRange = Math.max(0, contentHeight - viewportHeight);
    const scrollbarVisible = scrollRange > 1;
    const scrollbarThumbHeight = scrollbarVisible
      ? Math.max(36, (viewportHeight * viewportHeight) / contentHeight)
      : viewportHeight;
    const thumbRange = Math.max(0, viewportHeight - scrollbarThumbHeight);
    const scrollbarThumbOffset =
      scrollRange > 0 ? (pageBody.scrollTop / scrollRange) * thumbRange : 0;
    const scrollbarValue =
      scrollRange > 0 ? Math.round((pageBody.scrollTop / scrollRange) * 100) : 0;
    setScrollbarVisible(scrollbarVisible);
    setScrollbarThumbHeight(scrollbarThumbHeight);
    setScrollbarThumbOffset(scrollbarThumbOffset);
    setScrollbarValue(scrollbarValue);
  }

  useLayoutEffect(() => {
    bodyRef.current!.scrollTop = 0;
    const resizeObserver = new ResizeObserver(syncPageScrollbar);
    resizeObserver.observe(bodyRef.current!);
    resizeObserver.observe(contentRef.current!);
    syncPageScrollbar();
    return () => {
      resizeObserver.disconnect();
    };
  }, [panel]);

  function startScrollbarDrag(event: React.PointerEvent) {
    const pageBody = bodyRef.current;
    if (!pageBody) return;
    event.preventDefault();
    event.stopPropagation();
    const thumb = event.currentTarget as HTMLElement;
    const startY = event.clientY;
    const startScrollTop = pageBody.scrollTop;
    const scrollRange = Math.max(0, pageBody.scrollHeight - pageBody.clientHeight);
    const thumbRange = Math.max(1, pageBody.clientHeight - scrollbarThumbHeight);
    thumb.setPointerCapture(event.pointerId);

    const move = (moveEvent: PointerEvent) => {
      pageBody.scrollTop =
        startScrollTop + ((moveEvent.clientY - startY) / thumbRange) * scrollRange;
      syncPageScrollbar();
    };
    const stop = () => {
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', stop);
      thumb.removeEventListener('pointercancel', stop);
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', stop);
    thumb.addEventListener('pointercancel', stop);
  }

  function scrollFromTrack(event: React.MouseEvent) {
    const pageBody = bodyRef.current;
    if (!pageBody) return;
    if ((event.target as HTMLElement).closest('.page-scrollbar-thumb')) return;
    const track = event.currentTarget as HTMLElement;
    const bounds = track.getBoundingClientRect();
    const scrollRange = Math.max(0, pageBody.scrollHeight - pageBody.clientHeight);
    const thumbRange = Math.max(1, pageBody.clientHeight - scrollbarThumbHeight);
    const targetOffset = Math.max(
      0,
      Math.min(thumbRange, event.clientY - bounds.top - scrollbarThumbHeight / 2)
    );
    pageBody.scrollTo({
      top: (targetOffset / thumbRange) * scrollRange,
      behavior: 'smooth'
    });
  }

  function handleScrollbarKey(event: React.KeyboardEvent) {
    const pageBody = bodyRef.current;
    if (!pageBody) return;
    const pageStep = pageBody.clientHeight * 0.85;
    const steps: Partial<Record<string, number>> = {
      ArrowUp: -40,
      ArrowDown: 40,
      PageUp: -pageStep,
      PageDown: pageStep
    };
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      pageBody.scrollTo({
        top: event.key === 'Home' ? 0 : pageBody.scrollHeight,
        behavior: 'smooth'
      });
      return;
    }
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    pageBody.scrollBy({ top: step, behavior: 'smooth' });
  }

  const { importing, importPet, fileOver, dropHandlers } = usePetImport(panel === 'pet');

  return (
    <div
      className="hud-panel-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="hud-panel-shell"
        data-file-over={fileOver || undefined}
        {...dropHandlers}
        data-panel={panel}
        role="dialog"
        aria-modal="true"
        aria-label={pageTitle}
      >
        <header className="page-header">
          <h1>
            <span className="panel-emblem" aria-hidden="true">
              <Emblem size={23} weight="duotone" />
            </span>
            {pageTitle}
          </h1>
          <span className="panel-rule" aria-hidden="true" />
          <div className="panel-header-actions">
            {panel === 'pet' ? (
              <Button variant="default" disabled={importing} onClick={() => void importPet()}>
                <PackageIcon size={17} weight="bold" aria-hidden="true" />
                {importing ? '导入中…' : '导入宠物包'}
              </Button>
            ) : null}
          </div>
        </header>

        <div
          id="page-scroll-region"
          className="page-body"
          ref={bodyRef}
          onScroll={syncPageScrollbar}
        >
          <div className="page-body-content" ref={contentRef}>
            {panel === 'pet' ? (
              <PetsPanel />
            ) : panel === 'network' ? (
              <NetworkPage dialogPortalTarget={dialogPortalTarget} />
            ) : panel === 'settings' ? (
              <SettingsPage dialogPortalTarget={dialogPortalTarget} />
            ) : null}
          </div>
        </div>

        {scrollbarVisible ? (
          <div
            className="page-scrollbar"
            role="scrollbar"
            aria-label="面板滚动"
            aria-controls="page-scroll-region"
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={scrollbarValue}
            tabIndex={0}
            onClick={scrollFromTrack}
            onPointerDown={(event) => {
              if ((event.target as HTMLElement).closest('.page-scrollbar-thumb')) {
                startScrollbarDrag(event);
              }
            }}
            onKeyDown={handleScrollbarKey}
          >
            <div
              className="page-scrollbar-thumb"
              aria-hidden="true"
              style={{
                height: `${scrollbarThumbHeight}px`,
                transform: `translateY(${scrollbarThumbOffset}px)`
              }}
            ></div>
          </div>
        ) : null}
        <div className="hud-dialog-portal" ref={setDialogPortalTarget}></div>
        <ToastHost />
      </div>
    </div>
  );
}
