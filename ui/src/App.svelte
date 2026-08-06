<script lang="ts">
  import { Dialog } from 'bits-ui';
  import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
  import GearSixIcon from 'phosphor-svelte/lib/GearSixIcon';
  import GlobeHemisphereEastIcon from 'phosphor-svelte/lib/GlobeHemisphereEastIcon';
  import PackageIcon from 'phosphor-svelte/lib/PackageIcon';
  import PawPrintIcon from 'phosphor-svelte/lib/PawPrintIcon';
  import UserCircleIcon from 'phosphor-svelte/lib/UserCircleIcon';
  import WifiHighIcon from 'phosphor-svelte/lib/WifiHighIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { onMount } from 'svelte';
  import ToastHost from './components/ToastHost.svelte';
  import NetworkPage from './routes/NetworkPage.svelte';
  import PetProfilePage from './routes/PetProfilePage.svelte';
  import PetsPage from './routes/PetsPage.svelte';
  import PetDetailPage from './routes/PetDetailPage.svelte';
  import SettingsPage from './routes/SettingsPage.svelte';
  import { headerAction } from './lib/header-action';
  import { navigate, parseRoute } from './lib/router';
  import { showToast } from './lib/toast';
  import type { DesktopUpdateStatus } from './types';

  let route = $state(parseRoute());
  let version = $state('');
  let updateStatus = $state<DesktopUpdateStatus>({
    available: false,
    latestVersion: null,
    installing: false
  });
  let updateDialogOpen = $state(false);

  function syncRoute() {
    route = parseRoute();
  }

  onMount(() => {
    window.addEventListener('hashchange', syncRoute);
    const removeNavigation = window.pethopAdmin.onNavigate((payload) => {
      navigate(payload.route);
      if (payload.confirmDesktopUpdate) updateDialogOpen = true;
      if (payload.focusDisplayName) {
        setTimeout(() => document.getElementById('display-name')?.focus(), 50);
      }
    });
    const removeUpdateStatus = window.pethopAdmin.onDesktopUpdateStatus((status) => {
      updateStatus = status;
    });
    void window.pethopAdmin.getVersion().then((value) => {
      version = value;
      document.title = `pethop v${value}`;
    });
    void window.pethopAdmin.getDesktopUpdateStatus().then((status) => {
      updateStatus = status;
    });
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      removeNavigation();
      removeUpdateStatus();
    };
  });

  function installUpdate() {
    updateDialogOpen = true;
  }

  async function confirmInstallUpdate() {
    updateDialogOpen = false;
    const result = await window.pethopAdmin.installDesktopUpdate();
    if (!result.ok) showToast(result.error || '无法开始下载安装更新', 'error');
  }

  const pageTitle = $derived(
    route.name === 'petnet'
      ? '宠联网'
      : route.name === 'lan'
        ? '局域网连接'
        : route.name === 'pet'
          ? '宠物属性'
          : route.name === 'pets'
            ? '宠物包'
            : route.name === 'pet-detail'
              ? '宠物详情'
              : '设置'
  );
</script>

<div class="app-shell">
  <div class="titlebar-drag" aria-hidden="true"></div>
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-mark">
        <img src="./app-icon.png" alt="" width="34" height="34">
      </div>
      <div>
        <strong>pethop</strong>
        <span>管理中心</span>
      </div>
    </div>

    <nav aria-label="管理页面">
      <a href="#/petnet" class:active={route.name === 'petnet'}>
        <span class="nav-icon" aria-hidden="true">
          <GlobeHemisphereEastIcon
            size={19}
            weight={route.name === 'petnet' ? 'fill' : 'duotone'}
          />
        </span>
        宠联网
      </a>
      <a href="#/lan" class:active={route.name === 'lan'}>
        <span class="nav-icon" aria-hidden="true">
          <WifiHighIcon
            size={19}
            weight={route.name === 'lan' ? 'fill' : 'duotone'}
          />
        </span>
        局域网连接
      </a>
      <a href="#/pet" class:active={route.name === 'pet'}>
        <span class="nav-icon" aria-hidden="true">
          <UserCircleIcon
            size={19}
            weight={route.name === 'pet' ? 'fill' : 'duotone'}
          />
        </span>
        宠物属性
      </a>
      <a
        href="#/pets"
        class:active={route.name === 'pets' || route.name === 'pet-detail'}
      >
        <span class="nav-icon" aria-hidden="true">
          <PawPrintIcon
            size={19}
            weight={route.name === 'pets' || route.name === 'pet-detail' ? 'fill' : 'duotone'}
          />
        </span>
        宠物包
      </a>
      <a href="#/settings" class:active={route.name === 'settings'}>
        <span class="nav-icon" aria-hidden="true">
          <GearSixIcon
            size={19}
            weight={route.name === 'settings' ? 'fill' : 'duotone'}
          />
        </span>
        设置
      </a>
    </nav>

    <div class="sidebar-footer">
      <div class="sidebar-version">v{version || '…'}</div>
      {#if updateStatus.available}
        <button
          class="sidebar-update"
          disabled={updateStatus.installing}
          title={`更新到 v${updateStatus.latestVersion}`}
          onclick={installUpdate}
        >
          <DownloadSimpleIcon size={13} weight="bold" aria-hidden="true" />
          {updateStatus.installing ? '下载中…' : `更新 v${updateStatus.latestVersion}`}
        </button>
      {/if}
    </div>
  </aside>

  <main class="content">
    <header class="page-header">
      <div>
        <h1>{pageTitle}</h1>
      </div>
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
    </header>

    <div class="page-body">
      {#if route.name === 'petnet'}
        <NetworkPage mode="petnet" />
      {:else if route.name === 'lan'}
        <NetworkPage mode="lan" />
      {:else if route.name === 'pet'}
        <PetProfilePage />
      {:else if route.name === 'pets'}
        <PetsPage />
      {:else if route.name === 'pet-detail'}
        <PetDetailPage petKey={route.key} />
      {:else}
        <SettingsPage {version} />
      {/if}
    </div>
  </main>
</div>

<Dialog.Root bind:open={updateDialogOpen}>
  <Dialog.Portal>
    <Dialog.Overlay class="dialog-overlay" />
    <Dialog.Content
      class="dialog-content"
      escapeKeydownBehavior={updateStatus.installing ? 'ignore' : 'close'}
      interactOutsideBehavior={updateStatus.installing ? 'ignore' : 'close'}
    >
      <div class="dialog-heading">
        <div>
          <Dialog.Title>更新 pethop</Dialog.Title>
          <Dialog.Description>
            发现新版本 v{updateStatus.latestVersion || '—'}。是否现在开始下载并自动安装？
          </Dialog.Description>
        </div>
        <Dialog.Close
          class="dialog-close"
          aria-label="关闭更新确认弹窗"
          disabled={updateStatus.installing}
        >
          <XIcon size={17} weight="bold" aria-hidden="true" />
        </Dialog.Close>
      </div>
      <div class="dialog-form">
        <p class="dialog-note">
          安装包会先进行 SHA-256 校验；校验成功后应用将退出并自动完成安装。
        </p>
        <div class="dialog-actions">
          <Dialog.Close class="button" type="button" disabled={updateStatus.installing}>
            稍后
          </Dialog.Close>
          <button
            class="button primary"
            type="button"
            disabled={updateStatus.installing || !updateStatus.available}
            onclick={() => void confirmInstallUpdate()}
          >
            {updateStatus.installing ? '下载中…' : '下载并安装'}
          </button>
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<ToastHost />
