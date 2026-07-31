<script lang="ts">
  import PlugIcon from 'phosphor-svelte/lib/PlugIcon';
  import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
  import { onMount } from 'svelte';
  import { headerAction, type HeaderAction } from '../lib/header-action';
  import type { NetworkStatus } from '../types';

  let status = $state<NetworkStatus | null>(null);
  let remoteAddress = $state('');
  let message = $state('');
  let error = $state('');
  let toggling = $state(false);
  let connectingUrl = $state(false);
  let pendingPeer = $state('');

  const peers = $derived(status?.discovery.peers || []);
  const localIps = $derived(
    (status?.server.addresses || []).flatMap((address) => {
      try {
        const hostname = new URL(address).hostname;
        return hostname === '127.0.0.1' ? [] : [hostname];
      } catch {
        return [];
      }
    })
  );
  const manualConnection = $derived(
    status?.outbound.find((connection) => connection.manual) || null
  );
  const ready = $derived(
    Boolean(status?.enabled && status.server.running && status.discovery.running)
  );

  $effect(() => {
    if (!status) {
      headerAction.set(null);
      return;
    }
    const action: HeaderAction = {
      kind: 'switch',
      checked: status.enabled,
      disabled: toggling,
      title: '开启或关闭全部宠联网服务',
      onChange: (enabled) => void toggleNetwork(enabled)
    };
    headerAction.set(action);
    return () => {
      headerAction.update((current) => current === action ? null : current);
    };
  });

  function acceptStatus(value: NetworkStatus) {
    status = value;
    const currentManualConnection =
      value.outbound.find((connection) => connection.manual) || null;
    if (currentManualConnection) remoteAddress = currentManualConnection.url;
  }

  onMount(() => {
    const removeStatus = window.pethopAdmin.onNetworkStatus(acceptStatus);
    void window.pethopAdmin.getNetworkStatus().then(acceptStatus);
    return removeStatus;
  });

  async function toggleNetwork(enabled: boolean) {
    toggling = true;
    error = '';
    const result = await window.pethopAdmin.setNetworkEnabled(enabled);
    toggling = false;
    if (result.status) acceptStatus(result.status);
    if (!result.ok) error = result.error || '无法切换网络服务';
  }

  async function connectAddress(event: SubmitEvent) {
    event.preventDefault();
    connectingUrl = true;
    message = '';
    error = '';
    const result = await window.pethopAdmin.connectUrl(remoteAddress);
    connectingUrl = false;
    if (!result.ok) {
      error = result.error || '无法连接远程服务器';
      return;
    }
    remoteAddress = result.url || remoteAddress;
    message = `正在连接 ${remoteAddress}`;
  }

  async function togglePeer(userId: string, connected: boolean) {
    pendingPeer = userId;
    message = '';
    error = '';
    const result = connected
      ? await window.pethopAdmin.disconnectPeer(userId)
      : await window.pethopAdmin.connectPeer(userId);
    pendingPeer = '';
    if (!result.ok) {
      error = result.error || (connected ? '无法断开设备' : '无法连接设备');
    }
  }
</script>

{#if status}
  <section class="hero-card network-hero">
    <div>
      <div class="status-line">
        <span class:online={ready} class:offline={!status.enabled} class="status-dot"></span>
        <strong>
          {status.enabled ? (ready ? '网络服务已开启' : '网络服务正在启动') : '网络服务已关闭'}
        </strong>
      </div>
      <p>
        本机局域网 IP：
        {status.enabled
          ? (localIps.length ? localIps.join(' · ') : '未检测到')
          : '网络服务已关闭'}
      </p>
    </div>
  </section>

  <section class="panel">
    <div class="panel-heading">
      <div>
        <h2>连接远程服务器</h2>
        <p>输入服务器 IP 即可，默认使用 ws:// 和端口 17654。</p>
      </div>
      {#if manualConnection}
        <span class:success={manualConnection.state === 'OPEN'} class="tag">
          {manualConnection.state === 'OPEN' ? '已连接' : manualConnection.state}
        </span>
      {/if}
    </div>
    <form class="inline-form" onsubmit={connectAddress}>
      <input
        aria-label="远程服务器地址"
        placeholder="例如 192.168.1.20"
        maxlength="2048"
        bind:value={remoteAddress}
        disabled={!status.enabled}
        required
      >
      <button
        class="button primary"
        type="submit"
        disabled={!status.enabled || connectingUrl}
      >
        <PlugIcon size={16} weight="bold" aria-hidden="true" />
        {connectingUrl ? '连接中…' : '连接'}
      </button>
    </form>
    {#if manualConnection?.error}
      <p class="inline-error">连接失败：{manualConnection.error}</p>
    {/if}
  </section>

  <section class="panel">
    <div class="panel-heading">
      <div>
        <h2>附近的设备</h2>
        <p>通过 UDP 自动发现同一局域网中的 PetHop。</p>
      </div>
    </div>
    {#if peers.length === 0}
      <div class="empty-state">
        {status.enabled ? '暂未发现其他电脑' : '开启网络服务后开始发现设备'}
      </div>
    {:else}
      <div class="device-list">
        {#each peers as peer (peer.userId)}
          <article class="device-row">
            <div>
              <strong>{peer.displayName}</strong>
              <span>{peer.address}:{peer.port}</span>
            </div>
            <button
              class:danger={peer.connected}
              class="button compact"
              disabled={pendingPeer === peer.userId}
              onclick={() => void togglePeer(peer.userId, peer.connected)}
            >
              {#if peer.connected}
                <SignOutIcon size={14} weight="bold" aria-hidden="true" />
              {:else}
                <PlugIcon size={14} weight="bold" aria-hidden="true" />
              {/if}
              {pendingPeer === peer.userId
                ? '处理中…'
                : peer.connected ? '退出' : '连接'}
            </button>
          </article>
        {/each}
      </div>
    {/if}
  </section>

  {#if message}<p class="toast success">{message}</p>{/if}
  {#if error}<p class="toast error">{error}</p>{/if}
{:else}
  <div class="loading-state">正在读取网络状态…</div>
{/if}
