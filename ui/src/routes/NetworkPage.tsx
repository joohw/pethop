import { Button } from '../components/ui/button';
import { GlobeHemisphereEastIcon } from '@phosphor-icons/react/dist/csr/GlobeHemisphereEast';
import { WifiHighIcon } from '@phosphor-icons/react/dist/csr/WifiHigh';
import { useState, useEffect, useRef, useEffectEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { PlugIcon } from '@phosphor-icons/react/dist/csr/Plug';
import { SignOutIcon } from '@phosphor-icons/react/dist/csr/SignOut';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';

import { panelClient } from '../lib/panel-client';
import { showToast } from '../lib/toast';
import type { NetworkStatus, PetnetRoomConnection, RecentPetnetRoom, RoomInvite } from '../types';

export default function NetworkPage({
  dialogPortalTarget = null
}: {
  dialogPortalTarget?: Element | null;
}) {
  const developmentMode = import.meta.env.DEV;

  const [mode, setMode] = useState<'lan' | 'petnet'>('petnet');
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState<NetworkStatus | null>(null);
  const [lanAddress, setLanAddress] = useState('');
  const [petnetAddress, setPetnetAddress] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [joinRoomId, setJoinRoomId] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinDialogOpen, setJoinDialogOpen] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [currentRoom, setCurrentRoom] = useState<PetnetRoomConnection | null>(null);
  const [recentRoom, setRecentRoom] = useState<RecentPetnetRoom | null>(null);
  const [togglingDiscovery, setTogglingDiscovery] = useState(false);
  const [pendingAction, setPendingAction] = useState('');
  const [pendingPeer, setPendingPeer] = useState('');
  const lastError = useRef('');

  const peers = status?.discovery.peers || [];
  const localIps = (status?.server.addresses || []).flatMap((address) => {
    try {
      const hostname = new URL(address).hostname;
      return hostname === '127.0.0.1' ? [] : [hostname];
    } catch {
      return [];
    }
  });
  const petnetConnection =
    status?.outbound.find((connection) => connection.networkMode === 'petnet') || null;
  const manualLanConnection =
    status?.outbound.find((connection) => connection.networkMode === 'lan' && connection.manual) ||
    null;
  const petnetConnected = petnetConnection?.state === 'OPEN';
  const petnetRoomVisible =
    petnetConnection?.state === 'OPEN' ||
    petnetConnection?.state === 'CLOSING' ||
    Boolean(petnetConnection?.reconnecting);
  const discoveryReady = Boolean(status?.lanDiscoveryEnabled && status.discovery.running);

  function acceptStatus(value: NetworkStatus) {
    setStatus(value);
    const currentPetnetConnection = value.outbound.find(
      (connection) => connection.networkMode === 'petnet'
    );
    const currentManualLanConnection = value.outbound.find(
      (connection) => connection.networkMode === 'lan' && connection.manual
    );
    if (currentManualLanConnection) setLanAddress(currentManualLanConnection.url);
    if (currentPetnetConnection) setPetnetAddress(currentPetnetConnection.url);
    else setCurrentRoom(null);
    const currentConnection =
      mode === 'petnet' ? currentPetnetConnection : currentManualLanConnection;
    const connectionError =
      currentConnection?.error && !currentConnection.reconnecting ? currentConnection.error : '';
    if (connectionError && connectionError !== lastError.current) {
      showToast(`${mode === 'petnet' ? '宠联网' : '局域网'}连接失败：${connectionError}`, 'error');
    }
    lastError.current = connectionError;
  }

  function openRoomInvite(invite: RoomInvite | null) {
    if (!invite) return;
    setMode('petnet');
    setCreateDialogOpen(false);
    setJoinRoomId(invite.roomId);
    setJoinPassword('');
    setJoinError('');
    setJoinDialogOpen(true);
    if (petnetRoomVisible) {
      showToast('已载入房间邀请，请先退出当前房间再加入', 'error');
    }
  }

  const consumeRoomInvite = useEffectEvent(async () => {
    openRoomInvite(await panelClient.consumeRoomInvite());
  });

  const handleStatus = useEffectEvent(acceptStatus);
  useEffect(() => {
    const removeStatus = panelClient.onNetworkStatus(handleStatus);
    const removeState = panelClient.watchState((state) => setConnected(state.network.connected));
    const removeRoomInvite = panelClient.onRoomInvite(() => void consumeRoomInvite());
    void consumeRoomInvite();
    void panelClient.getRecentPetnetRoom().then((value) => {
      setRecentRoom(value);
    });
    void panelClient.getNetworkStatus().then((value) => {
      if (value) handleStatus(value);
    });
    return () => {
      removeStatus();
      removeRoomInvite();
      removeState();
    };
  }, []);

  async function leaveRoom() {
    setPendingAction('leave');
    const result = await panelClient.leaveRoom();
    setPendingAction('');
    if (!result.ok) showToast(result.error, 'error');
  }

  async function toggleLanDiscovery(enabled: boolean) {
    setTogglingDiscovery(true);
    const result = await panelClient.setLanDiscoveryEnabled(enabled);
    setTogglingDiscovery(false);
    if (result.ok && result.status) acceptStatus(result.status);
    if (!result.ok) showToast(result.error || '无法切换局域网发现', 'error');
  }

  async function connectPetnetAddress(event: React.FormEvent) {
    event.preventDefault();
    setPendingAction('petnet-connect');
    const address = petnetAddress.trim();
    if (!address.includes('/v1/rooms/')) {
      const lanResult = await panelClient.connectLanUrl(address);
      setPendingAction('');
      if (!lanResult.ok) {
        showToast(lanResult.error || '无法连接局域网服务器', 'error');
        return;
      }
      setLanAddress(lanResult.url || address);
      showToast('已识别为局域网地址');
      setMode('lan');
      return;
    }
    const result = await panelClient.connectPetnetUrl(address);
    setPendingAction('');
    if (!result.ok) {
      showToast(result.error || '无法连接宠联网房间', 'error');
      return;
    }
    setPetnetAddress(result.url || petnetAddress);
    if (result.value) setRecentRoom(result.value);
  }

  async function disconnectPetnet() {
    setPendingAction('petnet-disconnect');
    const result = await panelClient.disconnectPetnet();
    setPendingAction('');
    if (!result.ok) {
      showToast(result.error || '无法退出宠联网房间', 'error');
      return;
    }
    setCurrentRoom(null);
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
    setPendingPeer(userId);
    const result = connected
      ? await panelClient.disconnectLanPeer(userId)
      : await panelClient.connectLanPeer(userId);
    setPendingPeer('');
    if (!result.ok) {
      showToast(result.error || (connected ? '无法断开设备' : '无法连接设备'), 'error');
    }
  }

  async function connectLanAddress(event: React.FormEvent) {
    event.preventDefault();
    setPendingAction('lan-connect-url');
    const result = await panelClient.connectLanUrl(lanAddress);
    setPendingAction('');
    if (!result.ok) {
      showToast(result.error || '无法连接局域网服务器', 'error');
      return;
    }
    setLanAddress(result.url || lanAddress);
  }

  async function disconnectLanAddress() {
    if (!manualLanConnection) return;
    setPendingAction('lan-disconnect-url');
    const result = await panelClient.disconnectLanUrl(manualLanConnection.url);
    setPendingAction('');
    if (!result.ok) {
      showToast(result.error || '无法断开局域网服务器', 'error');
    }
  }

  async function createRoom(event: React.FormEvent) {
    event.preventDefault();
    setPendingAction('create-room');
    setCreateError('');
    const result = await panelClient.createPetnetRoom({
      password: createPassword || undefined
    });
    setPendingAction('');
    if (!result.ok || !result.value) {
      setCreateError(result.error || '无法创建房间');
      return;
    }
    setCurrentRoom(result.value);
    setRecentRoom({
      roomId: result.value.roomId,
      hasPassword: result.value.hasPassword,
      connectedAt: new Date().toISOString()
    });
    setJoinRoomId(result.value.roomId);
    setCreatePassword('');
    setCreateDialogOpen(false);
  }

  function handleCreateDialogOpenChange(open: boolean) {
    setCreateDialogOpen(open);
    if (!open) {
      setCreatePassword('');
    }
    setCreateError('');
  }

  async function joinRoom(event: React.FormEvent) {
    event.preventDefault();
    setPendingAction('join-room');
    setJoinError('');
    const result = await panelClient.joinPetnetRoom({
      roomId: joinRoomId,
      password: joinPassword || undefined
    });
    setPendingAction('');
    if (!result.ok || !result.value) {
      setJoinError(result.error || '无法加入房间');
      return;
    }
    setCurrentRoom(result.value);
    setRecentRoom({
      roomId: result.value.roomId,
      hasPassword: result.value.hasPassword,
      connectedAt: new Date().toISOString()
    });
    setJoinPassword('');
    setJoinDialogOpen(false);
  }

  function handleJoinDialogOpenChange(open: boolean) {
    setJoinDialogOpen(open);
    if (!open) {
      setJoinPassword('');
    }
    setJoinError('');
  }

  async function rejoinRecentRoom() {
    if (!recentRoom || petnetRoomVisible) return;
    setPendingAction('rejoin-recent-room');
    const result = await panelClient.rejoinRecentPetnetRoom();
    setPendingAction('');
    if (!result.ok || !result.value) {
      showToast(result.error || '无法再次加入最近房间', 'error');
      return;
    }
    setCurrentRoom(result.value);
  }

  async function removeRoomPassword() {
    if (!currentRoom?.ownerToken) return;
    setPendingAction('remove-password');
    const result = await panelClient.removePetnetRoomPassword({
      roomId: currentRoom.roomId,
      ownerToken: currentRoom.ownerToken
    });
    setPendingAction('');
    if (!result.ok) {
      showToast(result.error || '无法删除房间密码', 'error');
      return;
    }
    setCurrentRoom({ ...currentRoom, hasPassword: false });
    showToast('房间密码已删除，之后加入不再需要密码');
  }

  return (
    <>
      <div className="network-mode-row">
        <div className="network-segments" data-mode={mode} role="group" aria-label="联机方式">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-pressed={mode === 'petnet'}
            onClick={() => setMode('petnet')}
          >
            <GlobeHemisphereEastIcon size={17} weight="duotone" aria-hidden="true" />
            宠联网
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-pressed={mode === 'lan'}
            onClick={() => setMode('lan')}
          >
            <WifiHighIcon size={17} weight="duotone" aria-hidden="true" />
            局域网
          </Button>
        </div>
        {connected ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={Boolean(pendingAction || pendingPeer)}
            onClick={() => void leaveRoom()}
          >
            断开全部连接
          </Button>
        ) : null}
      </div>

      {status ? (
        <section className="panel network-card">
          {mode === 'lan' ? (
            <>
              <div className="network-card-section network-overview">
                <div>
                  <div className="status-line">
                    <span className={`status-dot${status.server.running ? ' online' : ''}`}></span>
                    <strong>局域网连接{status.server.running ? '可用' : '未就绪'}</strong>
                  </div>
                  <p>
                    本机局域网 IP：
                    {localIps.length ? localIps.join(' · ') : '未检测到'}
                  </p>
                </div>
                <div className="lan-discovery-control">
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
                  <label className="switch" title="开启或关闭局域网自动发现">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={status.lanDiscoveryEnabled}
                      disabled={togglingDiscovery}
                      onChange={(event) => void toggleLanDiscovery(event.currentTarget.checked)}
                    />
                    <span></span>
                  </label>
                </div>
              </div>

              <div className="network-card-section manual-lan-connection">
                <div className="panel-heading">
                  <div>
                    <h2>手动连接</h2>
                    <p>输入局域网 IP、主机名或 WebSocket 地址；未填写端口时使用 17654。</p>
                  </div>
                </div>
                {manualLanConnection ? (
                  <div className="room-summary">
                    <div>
                      <span>局域网服务器</span>
                      <strong>{manualLanConnection.url}</strong>
                      <small>
                        {manualLanConnection.error && !manualLanConnection.reconnecting
                          ? manualLanConnection.error
                          : manualLanConnection.state === 'OPEN'
                            ? '已连接'
                            : '正在连接'}
                      </small>
                    </div>
                    <Button
                      variant="destructive"
                      type="button"
                      disabled={pendingAction === 'lan-disconnect-url'}
                      onClick={() => void disconnectLanAddress()}
                    >
                      <SignOutIcon size={14} weight="bold" aria-hidden="true" />
                      {pendingAction === 'lan-disconnect-url' ? '断开中…' : '断开'}
                    </Button>
                  </div>
                ) : (
                  <form className="inline-form" onSubmit={connectLanAddress}>
                    <input
                      aria-label="局域网服务器地址"
                      placeholder="192.168.43.135"
                      maxLength={2048}
                      value={lanAddress}
                      onChange={(event) => setLanAddress(event.currentTarget.value)}
                      required
                    />
                    <Button
                      variant="default"
                      type="submit"
                      disabled={pendingAction === 'lan-connect-url'}
                    >
                      <PlugIcon size={16} weight="bold" aria-hidden="true" />
                      {pendingAction === 'lan-connect-url' ? '连接中…' : '连接'}
                    </Button>
                  </form>
                )}
              </div>

              <div className="network-card-section">
                <div className="panel-heading">
                  <div>
                    <h2>附近的设备</h2>
                    <p>通过 UDP 自动发现同一局域网中的 PetHop。</p>
                  </div>
                </div>
                {peers.length === 0 ? (
                  <div className="empty-state">
                    {status.lanDiscoveryEnabled ? '暂未发现其他电脑' : '开启自动发现后显示附近设备'}
                  </div>
                ) : (
                  <div className="device-list">
                    {peers.map((peer) => (
                      <article key={peer.userId} className="device-row">
                        <div>
                          <strong>{peer.displayName}</strong>
                          <span>
                            {peer.address}:{peer.port}
                            {peer.compatible
                              ? ''
                              : ` · 通信协议不兼容（本机 v${status.identity.protocolVersion}，对方 v${peer.protocolVersion}）`}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant={peer.connected ? 'destructive' : 'secondary'}
                          disabled={pendingPeer === peer.userId || !peer.compatible}
                          onClick={() => void togglePeer(peer.userId, peer.connected)}
                        >
                          {peer.connected ? (
                            <SignOutIcon size={14} weight="bold" aria-hidden="true" />
                          ) : (
                            <PlugIcon size={14} weight="bold" aria-hidden="true" />
                          )}
                          {pendingPeer === peer.userId
                            ? '处理中…'
                            : !peer.compatible
                              ? '协议不兼容'
                              : peer.connected
                                ? '退出'
                                : '连接'}
                        </Button>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {currentRoom && petnetConnected ? (
                <div className="network-card-section room-summary current-room-summary">
                  <div>
                    <span>当前房间</span>
                    <strong>{currentRoom.roomId}</strong>
                    <small>{currentRoom.hasPassword ? '已设置密码' : '无密码'}</small>
                  </div>
                  <div className="room-summary-actions">
                    <Button variant="secondary" type="button" onClick={() => void copyRoomInvite()}>
                      复制邀请链接
                    </Button>
                    {currentRoom.ownerToken && currentRoom.hasPassword ? (
                      <Button
                        variant="destructive"
                        type="button"
                        disabled={Boolean(pendingAction)}
                        onClick={() => void removeRoomPassword()}
                      >
                        {pendingAction === 'remove-password' ? '删除中…' : '删除房间密码'}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="network-card-section network-overview">
                <div>
                  <div className="status-line">
                    <span className={`status-dot${petnetConnected ? ' online' : ''}`}></span>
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
                {petnetRoomVisible ? (
                  <Button
                    variant="destructive"
                    type="button"
                    disabled={
                      pendingAction === 'petnet-disconnect' || petnetConnection?.state === 'CLOSING'
                    }
                    onClick={() => void disconnectPetnet()}
                  >
                    <SignOutIcon size={16} weight="bold" aria-hidden="true" />
                    {pendingAction === 'petnet-disconnect' || petnetConnection?.state === 'CLOSING'
                      ? '退出中…'
                      : '退出房间'}
                  </Button>
                ) : null}
              </div>

              {recentRoom && !petnetRoomVisible ? (
                <div className="network-card-section room-summary recent-room-summary">
                  <div>
                    <span>最近连接</span>
                    <strong>{recentRoom.roomId}</strong>
                    <small>
                      {recentRoom.hasPassword ? '密码房间 · 密码不会被保存' : '无密码房间'}
                    </small>
                  </div>
                  <div className="room-summary-actions">
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={pendingAction === 'rejoin-recent-room'}
                      onClick={() => void rejoinRecentRoom()}
                    >
                      {pendingAction === 'rejoin-recent-room' ? '加入中…' : '再次加入'}
                    </Button>
                  </div>
                </div>
              ) : null}

              {!petnetRoomVisible ? (
                <>
                  {developmentMode ? (
                    <div className="network-card-section direct-petnet-room">
                      <div className="panel-heading">
                        <div>
                          <h2>直连宠联网房间</h2>
                          <p>
                            房间地址按宠联网连接；裸 IP
                            或不含房间路径的地址会自动作为局域网节点连接。
                          </p>
                        </div>
                      </div>
                      <form className="inline-form" onSubmit={connectPetnetAddress}>
                        <input
                          aria-label="宠联网房间 WebSocket 地址"
                          placeholder="192.168.43.135 或 ws://服务器/v1/rooms/room_..."
                          maxLength={2048}
                          value={petnetAddress}
                          onChange={(event) => setPetnetAddress(event.currentTarget.value)}
                          required
                        />
                        <Button
                          variant="default"
                          type="submit"
                          disabled={pendingAction === 'petnet-connect'}
                        >
                          <PlugIcon size={16} weight="bold" aria-hidden="true" />
                          {pendingAction === 'petnet-connect' ? '连接中…' : '连接'}
                        </Button>
                      </form>
                      {petnetConnection?.error ? (
                        <p className="inline-error">连接失败：{petnetConnection.error}</p>
                      ) : null}
                    </div>
                  ) : null}

                  <div
                    className={`network-card-section petnet-actions${currentRoom ? ' single-action' : ''}`}
                  >
                    <Dialog.Root
                      open={createDialogOpen}
                      onOpenChange={handleCreateDialogOpenChange}
                    >
                      <div className="network-subsection room-dialog-entry">
                        <Dialog.Trigger asChild>
                          <Button
                            id="create-room-trigger"
                            variant="default"
                            disabled={Boolean(pendingAction)}
                          >
                            创建房间
                          </Button>
                        </Dialog.Trigger>
                      </div>

                      <Dialog.Portal container={dialogPortalTarget}>
                        <Dialog.Overlay className="dialog-overlay" />
                        <Dialog.Content
                          className="dialog-content"
                          onEscapeKeyDown={(event) => {
                            if (pendingAction === 'create-room') event.preventDefault();
                          }}
                          onInteractOutside={(event) => {
                            if (pendingAction === 'create-room') event.preventDefault();
                          }}
                        >
                          <div className="dialog-heading">
                            <div>
                              <Dialog.Title data-dialog-title="">创建房间</Dialog.Title>
                              <Dialog.Description data-dialog-description="">
                                房间密码可选；密码不会以明文写入服务端。
                              </Dialog.Description>
                            </div>
                            <Dialog.Close
                              className="dialog-close"
                              aria-label="关闭创建房间弹窗"
                              disabled={pendingAction === 'create-room'}
                            >
                              <XIcon size={17} weight="bold" aria-hidden="true" />
                            </Dialog.Close>
                          </div>
                          <form className="stack-form dialog-form" onSubmit={createRoom}>
                            <label htmlFor="create-room-password">房间密码</label>
                            <input
                              id="create-room-password"
                              type="password"
                              placeholder="可选"
                              maxLength={128}
                              autoComplete="new-password"
                              value={createPassword}
                              onChange={(event) => setCreatePassword(event.currentTarget.value)}
                              disabled={pendingAction === 'create-room'}
                            />
                            {createError ? (
                              <p className="inline-error dialog-error">{createError}</p>
                            ) : null}
                            <div className="dialog-actions">
                              <Dialog.Close asChild>
                                <Button
                                  variant="secondary"
                                  type="button"
                                  disabled={pendingAction === 'create-room'}
                                >
                                  取消
                                </Button>
                              </Dialog.Close>
                              <Button
                                variant="default"
                                type="submit"
                                disabled={pendingAction === 'create-room'}
                              >
                                {pendingAction === 'create-room' ? '创建中…' : '创建并连接'}
                              </Button>
                            </div>
                          </form>
                        </Dialog.Content>
                      </Dialog.Portal>
                    </Dialog.Root>

                    {!currentRoom ? (
                      <Dialog.Root open={joinDialogOpen} onOpenChange={handleJoinDialogOpenChange}>
                        <div className="network-subsection room-dialog-entry">
                          <Dialog.Trigger asChild>
                            <Button
                              id="join-room-trigger"
                              variant="default"
                              disabled={Boolean(pendingAction)}
                            >
                              加入房间
                            </Button>
                          </Dialog.Trigger>
                        </div>

                        <Dialog.Portal container={dialogPortalTarget}>
                          <Dialog.Overlay className="dialog-overlay" />
                          <Dialog.Content
                            className="dialog-content"
                            onEscapeKeyDown={(event) => {
                              if (pendingAction === 'join-room') event.preventDefault();
                            }}
                            onInteractOutside={(event) => {
                              if (pendingAction === 'join-room') event.preventDefault();
                            }}
                          >
                            <div className="dialog-heading">
                              <div>
                                <Dialog.Title data-dialog-title="">加入房间</Dialog.Title>
                                <Dialog.Description data-dialog-description="">
                                  输入房间 ID；如果房主设置了密码，也需要一并填写。
                                </Dialog.Description>
                              </div>
                              <Dialog.Close
                                className="dialog-close"
                                aria-label="关闭加入房间弹窗"
                                disabled={pendingAction === 'join-room'}
                              >
                                <XIcon size={17} weight="bold" aria-hidden="true" />
                              </Dialog.Close>
                            </div>
                            <form className="stack-form dialog-form" onSubmit={joinRoom}>
                              <label htmlFor="join-room-id">房间 ID</label>
                              <input
                                id="join-room-id"
                                placeholder="room_..."
                                maxLength={69}
                                value={joinRoomId}
                                onChange={(event) => setJoinRoomId(event.currentTarget.value)}
                                disabled={pendingAction === 'join-room'}
                                required
                              />
                              <label htmlFor="join-room-password">房间密码</label>
                              <input
                                id="join-room-password"
                                type="password"
                                placeholder="可选"
                                maxLength={128}
                                autoComplete="current-password"
                                value={joinPassword}
                                onChange={(event) => setJoinPassword(event.currentTarget.value)}
                                disabled={pendingAction === 'join-room'}
                              />
                              {joinError ? (
                                <p className="inline-error dialog-error">{joinError}</p>
                              ) : null}
                              <div className="dialog-actions">
                                <Dialog.Close asChild>
                                  <Button
                                    variant="secondary"
                                    type="button"
                                    disabled={pendingAction === 'join-room'}
                                  >
                                    取消
                                  </Button>
                                </Dialog.Close>
                                <Button
                                  variant="default"
                                  type="submit"
                                  disabled={pendingAction === 'join-room'}
                                >
                                  {pendingAction === 'join-room' ? '加入中…' : '加入并连接'}
                                </Button>
                              </div>
                            </form>
                          </Dialog.Content>
                        </Dialog.Portal>
                      </Dialog.Root>
                    ) : null}
                  </div>
                </>
              ) : null}
            </>
          )}
        </section>
      ) : (
        <div className="loading-state">正在读取网络状态…</div>
      )}
    </>
  );
}
