<script lang="ts">
  import { Dialog } from 'bits-ui';
  import PlugIcon from 'phosphor-svelte/lib/PlugIcon';
  import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { onMount } from 'svelte';
  import { panelClient } from '../lib/panel-client';
  import { showToast } from '../lib/toast';
  import type {
    NetworkStatus,
    PetnetRoomConnection,
    RecentPetnetRoom,
    RoomInvite
  } from '../types';

  const developmentMode = import.meta.env.DEV;
  let {
    mode,
    dialogPortalTarget = null,
    onNavigate = (_panel: 'lan' | 'petnet') => {}
  }: {
    mode: 'lan' | 'petnet';
    dialogPortalTarget?: Element | null;
    onNavigate?: (panel: 'lan' | 'petnet') => void;
  } = $props();
  let status = $state<NetworkStatus | null>(null);
  let lanAddress = $state('');
  let petnetAddress = $state('');
  let createPassword = $state('');
  let createDialogOpen = $state(false);
  let createError = $state('');
  let joinRoomId = $state('');
  let joinPassword = $state('');
  let joinDialogOpen = $state(false);
  let joinError = $state('');
  let currentRoom = $state<PetnetRoomConnection | null>(null);
  let recentRoom = $state<RecentPetnetRoom | null>(null);
  let togglingDiscovery = $state(false);
  let pendingAction = $state('');
  let pendingPeer = $state('');
  let lastConnectionError = '';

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
  const manualLanConnection = $derived(
    status?.outbound.find(
      (connection) => connection.networkMode === 'lan' && connection.manual
    ) || null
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
    const currentManualLanConnection = value.outbound.find(
      (connection) => connection.networkMode === 'lan' && connection.manual
    );
    if (currentManualLanConnection) lanAddress = currentManualLanConnection.url;
    if (currentPetnetConnection) petnetAddress = currentPetnetConnection.url;
    else currentRoom = null;
    const currentConnection = mode === 'petnet'
      ? currentPetnetConnection
      : currentManualLanConnection;
    const connectionError = currentConnection?.error && !currentConnection.reconnecting
      ? currentConnection.error
      : '';
    if (connectionError && connectionError !== lastConnectionError) {
      showToast(
        `${mode === 'petnet' ? '宠联网' : '局域网'}连接失败：${connectionError}`,
        'error'
      );
    }
    lastConnectionError = connectionError;
  }

  function openRoomInvite(invite: RoomInvite | null) {
    if (!invite || mode !== 'petnet') return;
    joinRoomId = invite.roomId;
    joinPassword = '';
    joinError = '';
    joinDialogOpen = true;
    if (petnetRoomVisible) {
      showToast('已载入房间邀请，请先退出当前房间再加入', 'error');
    }
  }

  async function consumeRoomInvite() {
    openRoomInvite(await panelClient.consumeRoomInvite());
  }

  onMount(() => {
    const removeStatus = panelClient.onNetworkStatus(acceptStatus);
    let removeRoomInvite = () => {};
    if (mode === 'petnet') {
      removeRoomInvite = panelClient.onRoomInvite(() => {
        void consumeRoomInvite();
      });
      void consumeRoomInvite();
      void panelClient.getRecentPetnetRoom().then((value) => {
        recentRoom = value;
      });
    }
    void panelClient.getNetworkStatus().then((value) => {
      if (value) acceptStatus(value);
    });
    return () => {
      removeStatus();
      removeRoomInvite();
    };
  });

  async function toggleLanDiscovery(enabled: boolean) {
    togglingDiscovery = true;
    const result = await panelClient.setLanDiscoveryEnabled(enabled);
    togglingDiscovery = false;
    if (result.status) acceptStatus(result.status);
    if (!result.ok) showToast(result.error || '无法切换局域网发现', 'error');
  }

  async function connectPetnetAddress(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'petnet-connect';
    const address = petnetAddress.trim();
    if (!address.includes('/v1/rooms/')) {
      const lanResult = await panelClient.connectLanUrl(address);
      pendingAction = '';
      if (!lanResult.ok) {
        showToast(lanResult.error || '无法连接局域网服务器', 'error');
        return;
      }
      lanAddress = lanResult.url || address;
      showToast('已识别为局域网地址');
      onNavigate('lan');
      return;
    }
    const result = await panelClient.connectPetnetUrl(address);
    pendingAction = '';
    if (!result.ok) {
      showToast(result.error || '无法连接宠联网房间', 'error');
      return;
    }
    petnetAddress = result.url || petnetAddress;
    if (result.value) recentRoom = result.value;
  }

  async function disconnectPetnet() {
    pendingAction = 'petnet-disconnect';
    const result = await panelClient.disconnectPetnet();
    pendingAction = '';
    if (!result.ok) {
      showToast(result.error || '无法退出宠联网房间', 'error');
      return;
    }
    currentRoom = null;
    showToast('已退出房间');
  }

  async function copyRoomInvite() {
    if (!currentRoom) return;
    const result = await panelClient.copyRoomInvite(currentRoom.roomId);
    showToast(
      result.ok ? '邀请链接已复制' : result.error || '无法复制邀请链接',
      result.ok ? 'success' : 'error'
    );
  }

  async function togglePeer(userId: string, connected: boolean) {
    pendingPeer = userId;
    const result = connected
      ? await panelClient.disconnectLanPeer(userId)
      : await panelClient.connectLanPeer(userId);
    pendingPeer = '';
    if (!result.ok) {
      showToast(result.error || (connected ? '无法断开设备' : '无法连接设备'), 'error');
    }
  }

  async function connectLanAddress(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'lan-connect-url';
    const result = await panelClient.connectLanUrl(lanAddress);
    pendingAction = '';
    if (!result.ok) {
      showToast(result.error || '无法连接局域网服务器', 'error');
      return;
    }
    lanAddress = result.url || lanAddress;
  }

  async function disconnectLanAddress() {
    if (!manualLanConnection) return;
    pendingAction = 'lan-disconnect-url';
    const result = await panelClient.disconnectLanUrl(manualLanConnection.url);
    pendingAction = '';
    if (!result.ok) {
      showToast(result.error || '无法断开局域网服务器', 'error');
    }
  }

  async function createRoom(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'create-room';
    createError = '';
    const result = await panelClient.createPetnetRoom({
      password: createPassword || undefined
    });
    pendingAction = '';
    if (!result.ok || !result.value) {
      createError = result.error || '无法创建房间';
      return;
    }
    currentRoom = result.value;
    recentRoom = {
      roomId: result.value.roomId,
      hasPassword: result.value.hasPassword,
      connectedAt: new Date().toISOString()
    };
    joinRoomId = result.value.roomId;
    createPassword = '';
    createDialogOpen = false;
  }

  function handleCreateDialogOpenChange(open: boolean) {
    if (!open) {
      createPassword = '';
    }
    createError = '';
  }

  async function joinRoom(event: SubmitEvent) {
    event.preventDefault();
    pendingAction = 'join-room';
    joinError = '';
    const result = await panelClient.joinPetnetRoom({
      roomId: joinRoomId,
      password: joinPassword || undefined
    });
    pendingAction = '';
    if (!result.ok || !result.value) {
      joinError = result.error || '无法加入房间';
      return;
    }
    currentRoom = result.value;
    recentRoom = {
      roomId: result.value.roomId,
      hasPassword: result.value.hasPassword,
      connectedAt: new Date().toISOString()
    };
    joinPassword = '';
    joinDialogOpen = false;
  }

  function handleJoinDialogOpenChange(open: boolean) {
    if (!open) {
      joinPassword = '';
    }
    joinError = '';
  }

  async function rejoinRecentRoom() {
    if (!recentRoom || petnetRoomVisible) return;
    pendingAction = 'rejoin-recent-room';
    const result = await panelClient.rejoinRecentPetnetRoom();
    pendingAction = '';
    if (!result.ok || !result.value) {
      showToast(result.error || '无法再次加入最近房间', 'error');
      return;
    }
    currentRoom = result.value;
  }

  async function removeRoomPassword() {
    if (!currentRoom?.ownerToken) return;
    pendingAction = 'remove-password';
    const result = await panelClient.removePetnetRoomPassword({
      roomId: currentRoom.roomId,
      ownerToken: currentRoom.ownerToken
    });
    pendingAction = '';
    if (!result.ok) {
      showToast(result.error || '无法删除房间密码', 'error');
      return;
    }
    currentRoom = { ...currentRoom, hasPassword: false };
    showToast('房间密码已删除，之后加入不再需要密码');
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

      <div class="network-card-section manual-lan-connection">
        <div class="panel-heading">
          <div>
            <h2>手动连接</h2>
            <p>输入局域网 IP、主机名或 WebSocket 地址；未填写端口时使用 17654。</p>
          </div>
        </div>
        {#if manualLanConnection}
          <div class="room-summary">
            <div>
              <span>局域网服务器</span>
              <strong>{manualLanConnection.url}</strong>
              <small>
                {manualLanConnection.error && !manualLanConnection.reconnecting
                  ? manualLanConnection.error
                  : manualLanConnection.state === 'OPEN' ? '已连接' : '正在连接'}
              </small>
            </div>
            <button
              class="button danger"
              type="button"
              disabled={pendingAction === 'lan-disconnect-url'}
              onclick={() => void disconnectLanAddress()}
            >
              <SignOutIcon size={14} weight="bold" aria-hidden="true" />
              {pendingAction === 'lan-disconnect-url' ? '断开中…' : '断开'}
            </button>
          </div>
        {:else}
          <form class="inline-form" onsubmit={connectLanAddress}>
            <input
              aria-label="局域网服务器地址"
              placeholder="192.168.43.135"
              maxlength="2048"
              bind:value={lanAddress}
              required
            >
            <button
              class="button primary"
              type="submit"
              disabled={pendingAction === 'lan-connect-url'}
            >
              <PlugIcon size={16} weight="bold" aria-hidden="true" />
              {pendingAction === 'lan-connect-url' ? '连接中…' : '连接'}
            </button>
          </form>
        {/if}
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
                  <span>
                    {peer.address}:{peer.port}
                    {peer.compatible
                      ? ''
                      : ` · 通信协议不兼容（本机 v${status.identity.protocolVersion}，对方 v${peer.protocolVersion}）`}
                  </span>
                </div>
                <button
                  class:danger={peer.connected}
                  class="button compact"
                  disabled={pendingPeer === peer.userId || !peer.compatible}
                  onclick={() => void togglePeer(peer.userId, peer.connected)}
                >
                  {#if peer.connected}
                    <SignOutIcon size={14} weight="bold" aria-hidden="true" />
                  {:else}
                    <PlugIcon size={14} weight="bold" aria-hidden="true" />
                  {/if}
                  {pendingPeer === peer.userId
                    ? '处理中…'
                    : !peer.compatible ? '协议不兼容' : peer.connected ? '退出' : '连接'}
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
          <div class="room-summary-actions">
            <button
              class="button"
              type="button"
              onclick={() => void copyRoomInvite()}
            >
              复制邀请链接
            </button>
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

      {#if recentRoom && !petnetRoomVisible}
        <div class="network-card-section room-summary recent-room-summary">
          <div>
            <span>最近连接</span>
            <strong>{recentRoom.roomId}</strong>
            <small>{recentRoom.hasPassword ? '密码房间 · 密码不会被保存' : '无密码房间'}</small>
          </div>
          <div class="room-summary-actions">
            <button
              class="button"
              type="button"
              disabled={pendingAction === 'rejoin-recent-room'}
              onclick={() => void rejoinRecentRoom()}
            >
              {pendingAction === 'rejoin-recent-room' ? '加入中…' : '再次加入'}
            </button>
          </div>
        </div>
      {/if}

      {#if developmentMode}
      <div class="network-card-section direct-petnet-room">
        <div class="panel-heading">
          <div>
            <h2>直连宠联网房间</h2>
            <p>房间地址按宠联网连接；裸 IP 或不含房间路径的地址会自动作为局域网节点连接。</p>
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
              placeholder="192.168.43.135 或 ws://服务器/v1/rooms/room_..."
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
      {/if}

      {#if !petnetRoomVisible}
        <div class:single-action={Boolean(currentRoom)} class="network-card-section petnet-actions">
        <Dialog.Root
          bind:open={createDialogOpen}
          onOpenChange={handleCreateDialogOpenChange}
        >
          <div class="network-subsection room-dialog-entry">
            <Dialog.Trigger
              id="create-room-trigger"
              class="button primary"
              disabled={Boolean(pendingAction)}
            >
              创建房间
            </Dialog.Trigger>
          </div>

          <Dialog.Portal to={dialogPortalTarget ?? undefined}>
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
                    type="button"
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
              <Dialog.Trigger
                id="join-room-trigger"
                class="button primary"
                disabled={Boolean(pendingAction)}
              >
                加入房间
              </Dialog.Trigger>
            </div>

            <Dialog.Portal to={dialogPortalTarget ?? undefined}>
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
                      type="button"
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

{:else}
  <div class="loading-state">正在读取网络状态…</div>
{/if}
