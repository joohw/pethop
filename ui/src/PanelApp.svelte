<script lang="ts">
  import PackageIcon from 'phosphor-svelte/lib/PackageIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { onMount } from 'svelte';
  import ToastHost from './components/ToastHost.svelte';
  import NetworkPage from './routes/NetworkPage.svelte';
  import PetProfilePage from './routes/PetProfilePage.svelte';
  import PetsPanel from './routes/PetsPanel.svelte';
  import SettingsPage from './routes/SettingsPage.svelte';
  import { headerAction } from './lib/header-action';
  import { panelClient, type PanelId } from './lib/panel-client';

  let {
    panel,
    onClose,
    onOpenPanel
  }: {
    panel: PanelId;
    onClose: () => void;
    onOpenPanel: (panel: PanelId) => void;
  } = $props();

  let version = $state('');
  let dialogPortalTarget = $state<HTMLElement | null>(null);
  let pageBody: HTMLDivElement;
  let pageBodyContent: HTMLDivElement;
  let scrollbarVisible = $state(false);
  let scrollbarThumbHeight = $state(0);
  let scrollbarThumbOffset = $state(0);
  let scrollbarValue = $state(0);

  function syncPageScrollbar() {
    if (!pageBody) return;
    const viewportHeight = pageBody.clientHeight;
    const contentHeight = pageBody.scrollHeight;
    const scrollRange = Math.max(0, contentHeight - viewportHeight);
    scrollbarVisible = scrollRange > 1;
    scrollbarThumbHeight = scrollbarVisible
      ? Math.max(36, viewportHeight * viewportHeight / contentHeight)
      : viewportHeight;
    const thumbRange = Math.max(0, viewportHeight - scrollbarThumbHeight);
    scrollbarThumbOffset = scrollRange > 0
      ? pageBody.scrollTop / scrollRange * thumbRange
      : 0;
    scrollbarValue = scrollRange > 0
      ? Math.round(pageBody.scrollTop / scrollRange * 100)
      : 0;
  }

  onMount(() => {
    headerAction.set(null);
    void panelClient.getVersion().then((value) => {
      version = value;
    });
    const resizeObserver = new ResizeObserver(syncPageScrollbar);
    resizeObserver.observe(pageBody);
    resizeObserver.observe(pageBodyContent);
    const removePetsChanged = panelClient.onPetsChanged(() => {
      requestAnimationFrame(syncPageScrollbar);
    });
    syncPageScrollbar();
    return () => {
      resizeObserver.disconnect();
      removePetsChanged();
    };
  });

  function startScrollbarDrag(event: PointerEvent) {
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
      pageBody.scrollTop = startScrollTop +
        (moveEvent.clientY - startY) / thumbRange * scrollRange;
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

  function scrollFromTrack(event: MouseEvent) {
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
      top: targetOffset / thumbRange * scrollRange,
      behavior: 'smooth'
    });
  }

  function handleScrollbarKey(event: KeyboardEvent) {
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

  const pageTitle = $derived(
    panel === 'petnet'
      ? '宠联网'
      : panel === 'lan'
        ? '局域网连接'
        : panel === 'pet'
          ? '宠物属性'
          : panel === 'pets'
            ? '宠物包'
            : '设置'
  );
</script>

<div
  class="hud-panel-backdrop"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}
>
  <div class="hud-panel-shell" role="dialog" aria-modal="true" aria-label={pageTitle}>
    <header class="page-header">
      <div>
        <h1>{pageTitle}</h1>
      </div>
      <div class="panel-header-actions">
        {#if $headerAction?.kind === 'button'}
          <button
            class="button primary"
            disabled={$headerAction.disabled}
            onclick={$headerAction.onClick}
          >
            {#if $headerAction.icon === 'import'}
              <PackageIcon size={17} weight="bold" aria-hidden="true" />
            {/if}
            {$headerAction.label}
          </button>
        {:else if $headerAction?.kind === 'switch'}
          <label class="switch" title={$headerAction.title}>
            <input
              type="checkbox"
              role="switch"
              checked={$headerAction.checked}
              disabled={$headerAction.disabled}
              onchange={(event) => $headerAction?.kind === 'switch'
                && $headerAction.onChange(event.currentTarget.checked)}
            >
            <span></span>
          </label>
        {/if}
        <button
          class="panel-close"
          type="button"
          aria-label={`关闭${pageTitle}`}
          onclick={onClose}
        >
          <XIcon size={17} weight="bold" aria-hidden="true" />
        </button>
      </div>
    </header>

    <div
      id="page-scroll-region"
      class="page-body"
      bind:this={pageBody}
      onscroll={syncPageScrollbar}
    >
      <div class="page-body-content" bind:this={pageBodyContent}>
        {#if panel === 'petnet'}
          <NetworkPage
            mode="petnet"
            dialogPortalTarget={dialogPortalTarget}
            onNavigate={onOpenPanel}
          />
        {:else if panel === 'lan'}
          <NetworkPage
            mode="lan"
            dialogPortalTarget={dialogPortalTarget}
            onNavigate={onOpenPanel}
          />
        {:else if panel === 'pet'}
          <PetProfilePage />
        {:else if panel === 'pets'}
          <PetsPanel />
        {:else}
          <SettingsPage {version} />
        {/if}
      </div>
    </div>

    {#if scrollbarVisible}
      <div
        class="page-scrollbar"
        role="scrollbar"
        aria-label="面板滚动"
        aria-controls="page-scroll-region"
        aria-orientation="vertical"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={scrollbarValue}
        tabindex="0"
        onclick={scrollFromTrack}
        onpointerdown={(event) => {
          if ((event.target as HTMLElement).closest('.page-scrollbar-thumb')) {
            startScrollbarDrag(event);
          }
        }}
        onkeydown={handleScrollbarKey}
      >
        <div
          class="page-scrollbar-thumb"
          aria-hidden="true"
          style:height={`${scrollbarThumbHeight}px`}
          style:transform={`translateY(${scrollbarThumbOffset}px)`}
        ></div>
      </div>
    {/if}
    <div class="hud-dialog-portal" bind:this={dialogPortalTarget}></div>
    <ToastHost />
  </div>
</div>
