<script lang="ts">
  import { Dialog } from 'bits-ui';
  import PlugIcon from 'phosphor-svelte/lib/PlugIcon';
  import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { onMount } from 'svelte';
  import type { NetworkStatus, PetnetRoomConnection } from '../types';

  let { mode }: { mode: 'lan' | 'petnet' } = $props();
  let status = $state<NetworkStatus | null>(null);
  let petnetAddress = $state('');
  let createPassword = $state('');
  let createDialogOpen = $state(false);
  let createError = $state('');
  let joinRoomId = $state('');
  let joinPassword = $state('');
  let joinDialogOpen = $state(false);
  let joinError = $state('');
  let currentRoom = $state<PetnetRoomConnection | null>(null);
  let message = $state('');
  let error = $state('');
  let togglingDiscovery = $state(false);
  let pendingAction = $state('');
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
  const petnetConnection = $derived(
    status?.outbound.find((connection) => connection.networkMode === 'petnet') || null
  );
  const petnetConnected = $derived(petnetConnection?.state === 'OPEN');
  const petnetRoomVisible = $derived(
    petnetConnection?.state === 'OPEN' ||
      petnetConnection?.state === 'CLOSING' ||
      Boolean(petnetConnection?.reconnecting)
  );
  const discoveryReady = $derived(
    Boolean(status?.lanDiscoveryEnabled && status.discovery.running)
  );

  function acceptStatus(value: NetworkStatus) {
    status = value;
    const currentPetnetConnection = value.outbound.find(
      (connection) => connection.networkMode === 'petnet'
    );
    if (currentPetnetConnection) petnetAddress = currentPetnetConnection.url;
    else currentRoom = null;
    if (currentPetnetConnection?.error && !currentPetnetConnection.reconnecting) {
      message = '';
      error = `宠联网连接失败：${currentPetnetConnection.error}`;
    }
  }

  onMount(() => {
    const removeStatus = window.pethopAdmin.onNetworkStatus(acceptStatus);
    void window.pethopAdmin.getNetworkStatus().then(acceptStatus);
    return removeStatus;
  });

  async function toggleLanDiscovery(enabled: boolean) {
    togglingDiscovery = true;
    error = '';
    const result = await window.pethopAdmin.setLanDiscoveryEnabled(enabled);
    togglingDiscovery = false;
    if (result.status) acceptStatus(result.status);
    if (!result.ok) error = result.error || '无法切换局域网发现';
  }

  async function connectPetnetAddress(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'petnet-connect';
    message = '';
    error = '';
    const result = await window.pethopAdmin.connectPetnetUrl(petnetAddress);
    pendingAction = '';
    if (!result.ok) {
      error = result.error || '无法连接宠联网房间';
      return;
    }
    petnetAddress = result.url || petnetAddress;
  }

  async function disconnectPetnet() {
    pendingAction = 'petnet-disconnect';
    message = '';
    error = '';
    const result = await window.pethopAdmin.disconnectPetnet();
    pendingAction = '';
    if (!result.ok) {
      error = result.error || '无法退出宠联网房间';
      return;
    }
    currentRoom = null;
  }

  async function togglePeer(userId: string, connected: boolean) {
    pendingPeer = userId;
    message = '';
    error = '';
    const result = connected
      ? await window.pethopAdmin.disconnectLanPeer(userId)
      : await window.pethopAdmin.connectLanPeer(userId);
    pendingPeer = '';
    if (!result.ok) {
      error = result.error || (connected ? '无法断开设备' : '无法连接设备');
    }
  }

  async function createRoom(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'create-room';
    message = '';
    createError = '';
    const result = await window.pethopAdmin.createPetnetRoom({
      password: createPassword || undefined
    });
    pendingAction = '';
    if (!result.ok || !result.value) {
      createError = result.error || '无法创建房间';
      return;
    }
    currentRoom = result.value;
    joinRoomId = result.value.roomId;
    createPassword = '';
    message = '';
    createDialogOpen = false;
  }

  function handleCreateDialogOpenChange(open: boolean) {
    if (open) {
      message = '';
      error = '';
    } else {
      createPassword = '';
    }
    createError = '';
  }

  async function joinRoom(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'join-room';
    message = '';
    joinError = '';
    const result = await window.pethopAdmin.joinPetnetRoom({
      roomId: joinRoomId,
      password: joinPassword || undefined
    });
    pendingAction = '';
    if (!result.ok || !result.value) {
      joinError = result.error || '无法加入房间';
      return;
    }
    currentRoom = result.value;
    joinPassword = '';
    message = '';
    joinDialogOpen = false;
  }

  function handleJoinDialogOpenChange(open: boolean) {
    if (open) {
      message = '';
      error = '';
    } else {
      joinPassword = '';
    }
    joinError = '';
  }

  async function removeRoomPassword() {
    if (!currentRoom?.ownerToken) return;
    pendingAction = 'remove-password';
    message = '';
    error = '';
    const result = await window.pethopAdmin.removePetnetRoomPassword({
      roomId: currentRoom.roomId,
      ownerToken: currentRoom.ownerToken
    });
    pendingAction = '';
    if (!result.ok) {
      error = result.error || '无法删除房间密码';
      return;
    }
    currentRoom = { ...currentRoom, hasPassword: false };
    message = '房间密码已删除，之后加入不再需要密码';
  }
</script>

{#if status}
  <section class="panel network-card">
    {#if mode === 'lan'}
      <div class="network-card-section network-overview">
        <div>
          <div class="status-line">
            <span class:online={status.server.running} class="status-dot"></span>
            <strong>局域网连接{status.server.running ? '可用' : '未就绪'}</strong>
          </div>
          <p>
            本机局域网 IP：
            {localIps.length ? localIps.join(' · ') : '未检测到'}
          </p>
        </div>
        <div class="lan-discovery-control">
          <div>
            <strong>自动发现</strong>
            <span>
              {discoveryReady
                ? '正在发现附近设备'
                : status.lanDiscoveryEnabled
                  ? '启动失败或尚未就绪'
                  : '已关闭'}
            </span>
          </div>
          <label class="switch" title="开启或关闭局域网自动发现">
            <input
              type="checkbox"
              role="switch"
              checked={status.lanDiscoveryEnabled}
              disabled={togglingDiscovery}
              onchange={(event) => void toggleLanDiscovery(event.currentTarget.checked)}
            >
            <span></span>
          </label>
        </div>
      </div>

      <div class="network-card-section">
        <div class="panel-heading">
          <div>
            <h2>附近的设备</h2>
            <p>通过 UDP 自动发现同一局域网中的 PetHop。</p>
          </div>
        </div>
        {#if peers.length === 0}
          <div class="empty-state">
            {status.lanDiscoveryEnabled ? '暂未发现其他电脑' : '开启自动发现后显示附近设备'}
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
      </div>
    {:else}
      {#if currentRoom && petnetConnected}
        <div class="network-card-section room-summary current-room-summary">
          <div>
            <span>当前房间</span>
            <strong>{currentRoom.roomId}</strong>
            <small>{currentRoom.hasPassword ? '已设置密码' : '无密码'}</small>
          </div>
          {#if currentRoom.ownerToken && currentRoom.hasPassword}
            <button
              class="button danger"
              type="button"
              disabled={Boolean(pendingAction)}
              onclick={() => void removeRoomPassword()}
            >
              {pendingAction === 'remove-password' ? '删除中…' : '删除房间密码'}
            </button>
          {/if}
        </div>
      {/if}

      <div class="network-card-section network-overview">
        <div>
          <div class="status-line">
            <span class:online={petnetConnection?.state === 'OPEN'} class="status-dot"></span>
            <strong>
              {petnetConnection?.state === 'OPEN'
                ? '已连接宠联网房间'
                : petnetConnection?.reconnecting
                  ? '正在重新连接宠联网房间'
                : petnetConnection?.state === 'CONNECTING'
                  ? '正在连接宠联网房间'
                  : '尚未连接宠联网房间'}
            </strong>
          </div>
          <p>房间临时存在，最后一名成员离开后会自动注销。</p>
        </div>
      </div>

      <div class="network-card-section">
        <div class="panel-heading">
          <div>
            <h2>直连宠联网房间</h2>
            <p>粘贴房间服务返回的完整 WebSocket 地址，其中必须包含房间 ID 和短期票据。</p>
          </div>
        </div>
        {#if petnetRoomVisible}
          <button
            class="button danger"
            type="button"
            disabled={pendingAction === 'petnet-disconnect' || petnetConnection?.state === 'CLOSING'}
            onclick={() => void disconnectPetnet()}
          >
            <SignOutIcon size={16} weight="bold" aria-hidden="true" />
            {pendingAction === 'petnet-disconnect' || petnetConnection?.state === 'CLOSING'
              ? '退出中…'
              : '退出房间'}
          </button>
        {:else}
          <form class="inline-form" onsubmit={connectPetnetAddress}>
            <input
              aria-label="宠联网房间 WebSocket 地址"
              placeholder="ws://服务器:端口/v1/rooms/room_...?ticket=..."
              maxlength="2048"
              bind:value={petnetAddress}
              required
            >
            <button
              class="button primary"
              type="submit"
              disabled={pendingAction === 'petnet-connect'}
            >
              <PlugIcon size={16} weight="bold" aria-hidden="true" />
              {pendingAction === 'petnet-connect' ? '连接中…' : '连接'}
            </button>
          </form>
          {#if petnetConnection?.error}
            <p class="inline-error">连接失败：{petnetConnection.error}</p>
          {/if}
        {/if}
      </div>

      {#if !petnetRoomVisible}
        <div class:single-action={Boolean(currentRoom)} class="network-card-section petnet-actions">
        <Dialog.Root
          bind:open={createDialogOpen}
          onOpenChange={handleCreateDialogOpenChange}
        >
          <div class="network-subsection room-dialog-entry">
            <div class="panel-heading">
              <div>
                <h2>创建房间</h2>
                <p>创建一个临时宠联网房间，可选择设置密码。</p>
              </div>
            </div>
            <Dialog.Trigger
              id="create-room-trigger"
              class="button primary"
              disabled={Boolean(pendingAction)}
            >
              创建房间
            </Dialog.Trigger>
          </div>

          <Dialog.Portal>
            <Dialog.Overlay class="dialog-overlay" />
            <Dialog.Content
              class="dialog-content"
              escapeKeydownBehavior={pendingAction === 'create-room' ? 'ignore' : 'close'}
              interactOutsideBehavior={pendingAction === 'create-room' ? 'ignore' : 'close'}
            >
              <div class="dialog-heading">
                <div>
                  <Dialog.Title>创建房间</Dialog.Title>
                  <Dialog.Description>
                    房间密码可选；密码不会以明文写入服务端。
                  </Dialog.Description>
                </div>
                <Dialog.Close
                  class="dialog-close"
                  aria-label="关闭创建房间弹窗"
                  disabled={pendingAction === 'create-room'}
                >
                  <XIcon size={17} weight="bold" aria-hidden="true" />
                </Dialog.Close>
              </div>
              <form class="stack-form dialog-form" onsubmit={createRoom}>
                <label for="create-room-password">房间密码</label>
                <input
                  id="create-room-password"
                  type="password"
                  placeholder="可选"
                  maxlength="128"
                  autocomplete="new-password"
                  bind:value={createPassword}
                  disabled={pendingAction === 'create-room'}
                >
                {#if createError}<p class="inline-error dialog-error">{createError}</p>{/if}
                <div class="dialog-actions">
                  <Dialog.Close
                    class="button"
                    disabled={pendingAction === 'create-room'}
                  >
                    取消
                  </Dialog.Close>
                  <button
                    class="button primary"
                    type="submit"
                    disabled={pendingAction === 'create-room'}
                  >
                    {pendingAction === 'create-room' ? '创建中…' : '创建并连接'}
                  </button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {#if !currentRoom}
          <Dialog.Root
            bind:open={joinDialogOpen}
            onOpenChange={handleJoinDialogOpenChange}
          >
            <div class="network-subsection room-dialog-entry">
              <div class="panel-heading">
                <div>
                  <h2>加入房间</h2>
                  <p>通过房间 ID 加入其他人的宠联网房间。</p>
                </div>
              </div>
              <Dialog.Trigger
                id="join-room-trigger"
                class="button primary"
                disabled={Boolean(pendingAction)}
              >
                加入房间
              </Dialog.Trigger>
            </div>

            <Dialog.Portal>
              <Dialog.Overlay class="dialog-overlay" />
              <Dialog.Content
                class="dialog-content"
                escapeKeydownBehavior={pendingAction === 'join-room' ? 'ignore' : 'close'}
                interactOutsideBehavior={pendingAction === 'join-room' ? 'ignore' : 'close'}
              >
                <div class="dialog-heading">
                  <div>
                    <Dialog.Title>加入房间</Dialog.Title>
                    <Dialog.Description>
                      输入房间 ID；如果房主设置了密码，也需要一并填写。
                    </Dialog.Description>
                  </div>
                  <Dialog.Close
                    class="dialog-close"
                    aria-label="关闭加入房间弹窗"
                    disabled={pendingAction === 'join-room'}
                  >
                    <XIcon size={17} weight="bold" aria-hidden="true" />
                  </Dialog.Close>
                </div>
                <form class="stack-form dialog-form" onsubmit={joinRoom}>
                  <label for="join-room-id">房间 ID</label>
                  <input
                    id="join-room-id"
                    placeholder="room_..."
                    maxlength="69"
                    bind:value={joinRoomId}
                    disabled={pendingAction === 'join-room'}
                    required
                  >
                  <label for="join-room-password">房间密码</label>
                  <input
                    id="join-room-password"
                    type="password"
                    placeholder="可选"
                    maxlength="128"
                    autocomplete="current-password"
                    bind:value={joinPassword}
                    disabled={pendingAction === 'join-room'}
                  >
                  {#if joinError}<p class="inline-error dialog-error">{joinError}</p>{/if}
                  <div class="dialog-actions">
                    <Dialog.Close
                      class="button"
                      disabled={pendingAction === 'join-room'}
                    >
                      取消
                    </Dialog.Close>
                    <button
                      class="button primary"
                      type="submit"
                      disabled={pendingAction === 'join-room'}
                    >
                      {pendingAction === 'join-room' ? '加入中…' : '加入并连接'}
                    </button>
                  </div>
                </form>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        {/if}
        </div>
      {/if}
    {/if}
  </section>

  {#if message}<p class="toast success">{message}</p>{/if}
  {#if error}<p class="toast error">{error}</p>{/if}
{:else}
  <div class="loading-state">正在读取网络状态…</div>
{/if}
