'use strict';

const { EventEmitter } = require('node:events');
const os = require('node:os');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { WebSocket } = require('ws');
const {
  PROTOCOL_VERSION, MAX_WEBSOCKET_PAYLOAD_BYTES, ALLOWED_INTERACTIONS,
  normalizeDisplayName, validAsset, validCdnAsset, validPet, validPose,
  validGameEvent, validInteraction, validProfile
} = require('./network-protocol');
const {
  NETWORK_PORT, HEARTBEAT_INTERVAL_MS, HEARTBEAT_TIMEOUT_MS,
  SOCKET_HIGH_WATER_MARK_BYTES, WEBSOCKET_COMPRESSION, isOpen, normalizeUrl, parseWireMessage
} = require('./network-transport');

const DISCOVERY_PORT = 17655;
const DISCOVERY_GROUP = '239.255.176.54';
const DISCOVERY_TYPE = 'pethop.discovery';
const DISCOVERY_VERSION = 1;
const DISCOVERY_INTERVAL_MS = 2500;
const DISCOVERY_STALE_MS = 10000;
const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15000;
const INCOMPATIBLE_PROTOCOL_ERROR =
  '通信协议不兼容，请将两端 PetHop 更新到支持相同通信协议的版本';
function isDisplayableLanAddress(address) {
  const parts = String(address).split('.').map(Number);
  if (parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  return !(parts[0] === 198 && (parts[1] === 18 || parts[1] === 19));
}

function localAddresses(port) {
  const addresses = new Set([`ws://127.0.0.1:${port}`]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' &&
          !entry.internal &&
          isDisplayableLanAddress(entry.address)) {
        addresses.add(`ws://${entry.address}:${port}`);
      }
    }
  }
  return [...addresses];
}

class PetNetworkClient extends EventEmitter {
  constructor({
    identity,
    asset,
    relayServer = null,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    reconnectBaseDelayMs = RECONNECT_BASE_DELAY_MS,
    reconnectMaxDelayMs = RECONNECT_MAX_DELAY_MS
  }) {
    super();
    this.identity = identity;
    this.asset = asset;
    this.petnetAsset = null;
    this.relayServer = relayServer;
    this.onRelayStatus = () => {
      this.reconcileGameServer();
      this.emitStatus();
    };
    relayServer?.on('status', this.onRelayStatus);
    this.serverPort = null;
    this.outbound = new Map();
    this.activeGameSessions = new Map();
    this.activeSceneStates = new Map();
    this.remoteRoutes = new Map();
    this.localSnapshot = null;
    this.localPose = null;
    this.localRelayUrl = null;
    this.gameServerUrl = null;
    this.seenInteractions = new Set();
    this.seenGameEvents = new Set();
    this.discoverySocket = null;
    this.discoveryPort = null;
    this.discoveryError = null;
    this.discoveryTimer = null;
    this.discoveryCleanupTimer = null;
    this.discoveredPeers = new Map();
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.reconnectBaseDelayMs = reconnectBaseDelayMs;
    this.reconnectMaxDelayMs = reconnectMaxDelayMs;
    this.remoteSession = null;
    this.localSequence = Date.now() * 1000;
    this.pendingAsset = null;
  }

  async startServer(port = NETWORK_PORT) {
    if (!this.relayServer) throw new Error('未配置本地中继服务');
    const requestedPort = Number(port);
    if (!Number.isInteger(requestedPort) ||
        (requestedPort !== 0 && requestedPort < 1024) ||
        requestedPort > 65535) {
      throw new Error('端口必须在 1024–65535 之间');
    }
    await this.stopServer();
    await this.relayServer.start(requestedPort);
    this.serverPort = this.relayServer.port;
    this.localRelayUrl = this.connect(`ws://127.0.0.1:${this.serverPort}`, {
      localRelay: true
    });
    this.emitStatus();
  }

  async startAutomaticNetworking() {
    try {
      await this.startServer(NETWORK_PORT);
      await this.startDiscovery();
    } catch (error) {
      await this.stopAutomaticNetworking('network-start-failed');
      throw error;
    }
  }

  async stopAutomaticNetworking(reason = 'network-disabled') {
    this.cancelRemoteReconnect(reason);
    await this.stopDiscovery();
    this.discoveredPeers.clear();
    for (const socket of this.outbound.values()) {
      socket.meta.intentionalClose = true;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, reason);
      }
    }
    this.outbound.clear();
    this.localRelayUrl = null;
    this.gameServerUrl = null;
    for (const petId of this.remoteRoutes.keys()) {
      this.emit('remote-pet-removed', petId);
    }
    this.remoteRoutes.clear();
    await this.stopServer();
    this.emitStatus();
  }

  async startDiscovery({
    port = DISCOVERY_PORT,
    group = DISCOVERY_GROUP,
    broadcastAddress = '255.255.255.255'
  } = {}) {
    await this.stopDiscovery();
    this.discoveryError = null;
    this.discoveryPort = Number(port);

    await new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.discoverySocket = socket;
      socket.on('message', (data, rinfo) => this.handleDiscoveryMessage(data, rinfo));
      const onError = (error) => {
        socket.off('listening', onListening);
        this.discoveryError = error.message;
        this.discoverySocket = null;
        this.discoveryPort = null;
        socket.close();
        this.emitStatus();
        reject(error);
      };
      const onListening = () => {
        socket.off('error', onError);
        socket.on('error', (error) => {
          this.discoveryError = error.message;
          this.emitStatus();
        });
        try {
          socket.setBroadcast(true);
          socket.setMulticastTTL(1);
          socket.setMulticastLoopback(true);
          socket.addMembership(group);
        } catch (error) {
          this.discoveryError = error.message;
        }
        this.discoveryTargets = [
          { port: this.discoveryPort, address: group },
          { port: this.discoveryPort, address: broadcastAddress }
        ];
        this.announceDiscovery();
        this.discoveryTimer = setInterval(
          () => this.announceDiscovery(),
          DISCOVERY_INTERVAL_MS
        );
        this.discoveryCleanupTimer = setInterval(
          () => this.removeStalePeers(),
          DISCOVERY_INTERVAL_MS
        );
        this.emitStatus();
        resolve();
      };
      socket.once('error', onError);
      socket.once('listening', onListening);
      socket.bind(this.discoveryPort, '0.0.0.0');
    });
  }

  discoveryAnnouncement({ requestReply = true } = {}) {
    return {
      type: DISCOVERY_TYPE,
      discoveryVersion: DISCOVERY_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      userId: this.identity.userId,
      petId: this.identity.petId,
      displayName: this.identity.displayName,
      port: this.serverPort || NETWORK_PORT,
      requestReply
    };
  }

  announceDiscovery() {
    if (!this.discoverySocket || !this.discoveryPort || !this.serverPort) return;
    const payload = Buffer.from(JSON.stringify(this.discoveryAnnouncement()));
    for (const target of this.discoveryTargets || []) {
      this.sendDiscoveryPayload(payload, target.port, target.address);
    }
  }

  sendDiscoveryPayload(payload, port, address) {
    if (!this.discoverySocket) return false;
    this.discoverySocket.send(payload, port, address, (error) => {
      if (!error) return;
      this.discoveryError = error.message;
      this.emitStatus();
    });
    return true;
  }

  replyToDiscovery(rinfo) {
    const port = Number(rinfo?.port);
    if (!rinfo || typeof rinfo.address !== 'string' ||
        !Number.isInteger(port) || port < 1 || port > 65535) return false;
    const payload = Buffer.from(JSON.stringify(
      this.discoveryAnnouncement({ requestReply: false })
    ));
    return this.sendDiscoveryPayload(payload, port, rinfo.address);
  }

  handleDiscoveryMessage(raw, rinfo) {
    const message = this.parseMessage(raw);
    if (!message ||
        message.type !== DISCOVERY_TYPE ||
        message.discoveryVersion !== DISCOVERY_VERSION ||
        !Number.isInteger(message.protocolVersion) ||
        typeof message.userId !== 'string' ||
        typeof message.petId !== 'string' ||
        message.userId === this.identity.userId ||
        !Number.isInteger(Number(message.port)) ||
        Number(message.port) < 1024 ||
        Number(message.port) > 65535 ||
        !rinfo || typeof rinfo.address !== 'string') return false;

    const address = rinfo.address.startsWith('::ffff:')
      ? rinfo.address.slice('::ffff:'.length)
      : rinfo.address;
    const url = `ws://${address}:${Number(message.port)}`;
    const compatible = message.protocolVersion === PROTOCOL_VERSION;
    const previous = this.discoveredPeers.get(message.userId);
    this.discoveredPeers.set(message.userId, {
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName, '局域网设备'),
      address,
      port: Number(message.port),
      url,
      protocolVersion: message.protocolVersion,
      compatible,
      lastSeenAt: Date.now()
    });
    if (!previous ||
        previous.url !== url ||
        previous.displayName !== this.discoveredPeers.get(message.userId).displayName ||
        previous.protocolVersion !== message.protocolVersion ||
        previous.compatible !== compatible) {
      this.emitStatus();
    }
    if (message.requestReply !== false) this.replyToDiscovery(rinfo);
    return true;
  }

  connectDiscoveredPeer(userId) {
    const peer = this.discoveredPeers.get(userId);
    if (!peer) throw new Error('该设备已离开局域网，请等待重新发现');
    if (peer.compatible === false) {
      throw new Error(
        `${INCOMPATIBLE_PROTOCOL_ERROR}（本机协议 v${PROTOCOL_VERSION}，对方协议 v${peer.protocolVersion}）`
      );
    }
    const alreadyInbound = this.relayServer?.hasUser(peer.userId);
    if (alreadyInbound) return peer.url;
    return this.connectRemoteServer(peer.url, {
      metadata: { peerUserId: peer.userId },
      refreshUrl: () => this.discoveredPeers.get(peer.userId)?.url || peer.url
    });
  }

  connectRemoteServer(value, {
    networkMode = 'lan',
    metadata = {},
    refreshUrl = null
  } = {}) {
    const url = normalizeUrl(value);
    this.cancelRemoteReconnect('server-switch');
    for (const [existingUrl, socket] of this.outbound) {
      if (socket.meta?.localRelay || existingUrl === url) continue;
      socket.meta.intentionalClose = true;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'server-switch');
      }
      this.outbound.delete(existingUrl);
    }
    this.gameServerUrl = null;
    const session = {
      stopped: false,
      url,
      networkMode,
      peerUserId: metadata.peerUserId || null,
      refreshUrl: typeof refreshUrl === 'function' ? refreshUrl : null,
      attempt: 0,
      timer: null,
      reconnecting: false,
      lastError: null
    };
    this.remoteSession = session;
    return this.connect(url, {
      gameServer: true,
      manual: true,
      networkMode,
      remoteSession: session,
      ...metadata
    });
  }

  connectPetnetServer(value, { refreshUrl = null } = {}) {
    return this.connectRemoteServer(value, {
      networkMode: 'petnet',
      refreshUrl
    });
  }

  async connectPetnetServerAndWait(value, { refreshUrl = null, timeoutMs = 12_000 } = {}) {
    const url = this.connectPetnetServer(value, { refreshUrl });
    try {
      await this.waitForOutboundOpen(url, timeoutMs);
      return url;
    } catch (error) {
      this.disconnectPetnetServer();
      if (/Unexpected server response:\s*404/i.test(error?.message || '')) {
        throw new Error('房间不存在');
      }
      throw error;
    }
  }

  disconnectPetnetServer() {
    const session = this.remoteSession;
    let disconnected = Boolean(session?.networkMode === 'petnet' && !session.stopped);
    if (session?.networkMode === 'petnet') this.cancelRemoteReconnect('user-disconnect');
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.networkMode !== 'petnet') continue;
      socket.meta.intentionalClose = true;
      socket.lastError = null;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      this.outbound.delete(url);
      if (socket.readyState !== WebSocket.CLOSING && socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'user-disconnect');
      }
      disconnected = true;
    }
    this.emitStatus();
    return disconnected;
  }

  cancelRemoteReconnect(reason = 'user-disconnect') {
    const session = this.remoteSession;
    if (!session) return false;
    session.stopped = true;
    session.lastError = null;
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    session.reconnecting = false;
    if (this.remoteSession === session) this.remoteSession = null;
    return true;
  }

  scheduleRemoteReconnect(session, error) {
    if (!session || session.stopped || this.remoteSession !== session || session.timer) return false;
    session.reconnecting = true;
    session.lastError = error?.message || String(error || '连接已断开');
    const delay = Math.min(
      this.reconnectBaseDelayMs * (2 ** Math.min(session.attempt, 4)),
      this.reconnectMaxDelayMs
    );
    session.attempt += 1;
    session.timer = setTimeout(async () => {
      session.timer = null;
      if (session.stopped || this.remoteSession !== session) return;
      try {
        const refreshed = session.refreshUrl ? await session.refreshUrl() : session.url;
        if (session.stopped || this.remoteSession !== session) return;
        session.url = normalizeUrl(refreshed);
        this.gameServerUrl = session.url;
        this.connect(session.url, {
          gameServer: true,
          manual: true,
          networkMode: session.networkMode,
          peerUserId: session.peerUserId,
          remoteSession: session
        });
      } catch (reconnectError) {
        this.scheduleRemoteReconnect(session, reconnectError);
      }
    }, delay);
    session.timer.unref?.();
    this.emitStatus();
    return true;
  }

  waitForOutboundOpen(value, timeoutMs = 12_000) {
    const url = normalizeUrl(value);
    const socket = this.outbound.get(url);
    if (!socket) return Promise.reject(new Error('连接不存在'));
    if (socket.readyState === WebSocket.OPEN) return Promise.resolve(url);
    if (socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) {
      return Promise.reject(new Error(socket.lastError || '连接已关闭'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('open', onOpen);
        socket.off('error', onError);
        socket.off('close', onClose);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(url);
      };
      const onOpen = () => finish();
      const onError = (error) => finish(error);
      const onClose = (_code, reason) => finish(new Error(
        socket.lastError || reason?.toString() || '连接已关闭'
      ));
      const timer = setTimeout(() => {
        socket.lastError = '连接服务器超时';
        this.emitStatus();
        finish(new Error(socket.lastError));
        try {
          socket.terminate();
        } catch {
          // The socket may already be closing after the timeout status was emitted.
        }
      }, timeoutMs);

      socket.once('open', onOpen);
      socket.once('error', onError);
      socket.once('close', onClose);
    });
  }

  disconnectDiscoveredPeer(userId) {
    const cancelledSession = this.remoteSession?.peerUserId === userId
      ? this.cancelRemoteReconnect('user-disconnect')
      : false;
    const outboundCount = this.closeOutboundPeer(userId, 'user-disconnect');
    const inboundCount = this.relayServer?.disconnectUser(userId, 'user-disconnect') ?? 0;
    this.emitStatus();
    return cancelledSession || outboundCount + inboundCount > 0;
  }

  hasActiveRoomConnection() {
    if (this.remoteSession && !this.remoteSession.stopped) return true;
    if (this.relayServer?.countClientsExcept(this.identity.userId) > 0) return true;
    return [...this.outbound.values()].some((socket) =>
      !socket.meta?.localRelay &&
      (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)
    );
  }

  disconnectActiveRoom() {
    let disconnected = this.disconnectPetnetServer();
    disconnected = this.cancelRemoteReconnect('user-disconnect') || disconnected;
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.localRelay) continue;
      socket.meta.intentionalClose = true;
      socket.lastError = null;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      this.outbound.delete(url);
      if (socket.readyState !== WebSocket.CLOSING && socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, 'user-disconnect');
      }
      disconnected = true;
    }
    if (this.relayServer?.disconnectAllExcept(this.identity.userId, 'user-disconnect') > 0) {
      disconnected = true;
    }
    this.emitStatus();
    return disconnected;
  }

  removeStalePeers(now = Date.now()) {
    let changed = false;
    for (const [userId, peer] of this.discoveredPeers) {
      if (now - peer.lastSeenAt > DISCOVERY_STALE_MS) {
        this.discoveredPeers.delete(userId);
        changed = true;
      }
    }
    if (changed) this.emitStatus();
  }

  async stopDiscovery({ clearPeers = false } = {}) {
    if (this.discoveryTimer) clearInterval(this.discoveryTimer);
    if (this.discoveryCleanupTimer) clearInterval(this.discoveryCleanupTimer);
    this.discoveryTimer = null;
    this.discoveryCleanupTimer = null;
    this.discoveryTargets = null;
    const socket = this.discoverySocket;
    this.discoverySocket = null;
    this.discoveryPort = null;
    if (socket) {
      await new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    if (clearPeers) this.discoveredPeers.clear();
    this.emitStatus();
  }

  async stopServer() {
    if (this.localRelayUrl) {
      const socket = this.outbound.get(this.localRelayUrl);
      if (socket) socket.close(1000, 'local-relay-stop');
      this.outbound.delete(this.localRelayUrl);
      this.localRelayUrl = null;
    }
    if (!this.relayServer?.server) return;
    await this.relayServer.stop();
    this.serverPort = null;
    this.emitStatus();
  }

  connect(value, metadata = {}) {
    const url = normalizeUrl(value);
    if (!metadata.localRelay &&
        (metadata.gameServer || !this.gameServerUrl)) {
      this.gameServerUrl = url;
    }
    const existing = this.outbound.get(url);
    if (existing && (existing.readyState === WebSocket.CONNECTING ||
        existing.readyState === WebSocket.OPEN)) {
      if (metadata.peerUserId) existing.meta.peerUserId = metadata.peerUserId;
      if (metadata.networkMode) existing.meta.networkMode = metadata.networkMode;
      if (metadata.remoteSession) existing.meta.remoteSession = metadata.remoteSession;
      return url;
    }
    if (existing) this.outbound.delete(url);

    const socket = new WebSocket(url, {
      maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
      perMessageDeflate: WEBSOCKET_COMPRESSION
    });
    socket.meta = {
      url,
      peerUserId: metadata.peerUserId || null,
      localRelay: Boolean(metadata.localRelay),
      manual: Boolean(metadata.manual),
      networkMode: metadata.networkMode || 'lan',
      remoteSession: metadata.remoteSession || null,
      intentionalClose: false,
      heartbeat: null,
      lastRoomFrameSeq: 0
    };
    this.outbound.set(url, socket);
    socket.on('open', () => {
      this.startOutboundHeartbeat(socket);
      if (socket.meta.remoteSession) {
        socket.meta.remoteSession.attempt = 0;
        socket.meta.remoteSession.reconnecting = false;
        socket.meta.remoteSession.lastError = null;
        socket.meta.remoteSession.url = url;
      }
      const socketAsset = this.assetForSocket(socket);
      this.send(socket, {
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        userId: this.identity.userId,
        petId: this.identity.petId,
        displayName: this.identity.displayName,
        ...(socketAsset ? { asset: socketAsset } : {})
      });
      if (this.localSnapshot) {
        this.send(socket, this.messageForSocket(socket, {
          type: 'pet.snapshot',
          pet: {
            ...this.withLocalIdentity(this.localSnapshot),
            ...(this.asset ? { asset: this.asset } : {})
          }
        }));
      }
      if (this.localPose) {
        this.send(socket, this.messageForSocket(socket, {
          type: 'pet.pose',
          pose: this.localPose
        }));
      }
      if (socket === this.gameServerSocket()) {
        for (const event of this.activeGameSessions.values()) {
          this.send(socket, { type: 'game.event', event });
        }
      }
      this.emitStatus();
    });
    socket.on('message', (data, isBinary) => {
      if (!isBinary) this.handleOutboundMessage(socket, data);
    });
    socket.on('close', (code, reason) => {
      this.stopOutboundHeartbeat(socket);
      const isCurrentSocket = this.outbound.get(url) === socket;
      if (isCurrentSocket) {
        this.outbound.delete(url);
        if (this.gameServerUrl === url) this.gameServerUrl = null;
      }
      for (const [petId, route] of this.remoteRoutes) {
        if (route.kind === 'outbound' && route.socket === socket) {
          this.remoteRoutes.delete(petId);
          this.emit('remote-pet-removed', petId);
        }
      }
      const session = socket.meta.remoteSession;
      if (session && !socket.meta.intentionalClose) {
        const closeReason = Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '');
        if (code === 1008 && closeReason === 'invalid-hello') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = INCOMPATIBLE_PROTOCOL_ERROR;
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else if (session.networkMode === 'petnet' && code === 1008 && closeReason === 'room-full') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = '房间已满（最多 16 人）';
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else if (code === 1008 && closeReason === 'connection-replaced') {
          session.stopped = true;
          session.reconnecting = false;
          session.lastError = '此宠物已在另一条连接中上线';
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
        } else {
          this.scheduleRemoteReconnect(session, new Error(socket.lastError || '连接意外断开'));
        }
      }
      this.emitStatus();
    });
    socket.on('error', (error) => {
      socket.lastError = error.message;
      this.emitStatus();
    });
    this.emitStatus();
    return url;
  }

  startOutboundHeartbeat(socket) {
    if (socket.meta.heartbeat ||
        typeof socket.ping !== 'function' ||
        typeof socket.terminate !== 'function') return;
    const heartbeat = {
      awaitingPong: false,
      lastPingAt: 0,
      timer: null
    };
    socket.meta.heartbeat = heartbeat;
    socket.on('pong', () => {
      heartbeat.awaitingPong = false;
    });
    heartbeat.timer = setInterval(
      () => this.checkOutboundHeartbeat(socket),
      this.heartbeatIntervalMs
    );
    heartbeat.timer.unref?.();
  }

  stopOutboundHeartbeat(socket) {
    if (socket.meta?.heartbeat?.timer) clearInterval(socket.meta.heartbeat.timer);
    if (socket.meta) socket.meta.heartbeat = null;
  }

  checkOutboundHeartbeat(socket, now = Date.now()) {
    const heartbeat = socket.meta?.heartbeat;
    if (!heartbeat || !isOpen(socket)) return false;
    if (heartbeat.awaitingPong && now - heartbeat.lastPingAt >= this.heartbeatTimeoutMs) {
      socket.lastError = '连接失去响应';
      this.emitStatus();
      socket.terminate();
      return false;
    }
    if (heartbeat.awaitingPong) return true;
    heartbeat.awaitingPong = true;
    heartbeat.lastPingAt = now;
    try {
      socket.ping();
      return true;
    } catch (error) {
      socket.lastError = error.message;
      socket.terminate();
      return false;
    }
  }

  disconnect(value) {
    const url = normalizeUrl(value);
    const socket = this.outbound.get(url);
    const cancelledSession = this.remoteSession?.url === url
      ? this.cancelRemoteReconnect('user-disconnect')
      : false;
    if (!socket) {
      if (cancelledSession) this.emitStatus();
      return cancelledSession;
    }
    socket.meta.intentionalClose = true;
    socket.close(1000, 'user-disconnect');
    return true;
  }

  closeOutboundPeer(userId, reason) {
    if (this.remoteSession?.peerUserId === userId) this.cancelRemoteReconnect(reason);
    let disconnected = 0;
    for (const [url, socket] of this.outbound) {
      if (socket.meta?.localRelay || socket.meta?.peerUserId !== userId) continue;
      socket.meta.intentionalClose = true;
      if (this.gameServerUrl === url) this.gameServerUrl = null;
      if (socket.readyState !== WebSocket.CLOSING &&
          socket.readyState !== WebSocket.CLOSED) {
        socket.close(1000, reason);
      }
      disconnected += 1;
    }
    return disconnected;
  }

  handleOutboundMessage(socket, raw) {
    const message = this.parseMessage(raw);
    if (!message) return;
    if (message.type === 'room.frame') {
      if (!this.validRoomFrame(message) ||
          message.seq <= Number(socket.meta.lastRoomFrameSeq || 0)) return;
      socket.meta.lastRoomFrameSeq = message.seq;
      let remoteAdded = false;
      for (const pet of message.snapshots) {
        if (this.validPet(pet)) remoteAdded = this.acceptRemoteSnapshot(socket, pet) || remoteAdded;
      }
      for (const pose of message.poses) {
        if (this.validPose(pose)) remoteAdded = this.acceptRemotePose(socket, pose) || remoteAdded;
      }
      if (remoteAdded) this.emitStatus();
    } else if (message.type === 'pet.snapshot' && this.validPet(message.pet)) {
      if (this.acceptRemoteSnapshot(socket, message.pet)) this.emitStatus();
    } else if (message.type === 'pet.pose' && this.validPose(message.pose)) {
      if (this.acceptRemotePose(socket, message.pose)) this.emitStatus();
    } else if (message.type === 'pet.remove' && typeof message.petId === 'string') {
      this.remoteRoutes.delete(message.petId);
      this.emit('remote-pet-removed', message.petId);
    } else if (message.type === 'pet.interaction' && this.validInteraction(message.event)) {
      this.deliverInteraction(message.event);
    } else if (message.type === 'game.event' &&
        socket === this.gameServerSocket() &&
        this.validGameEvent(message.event)) {
      this.deliverGameEvent(message.event);
    }
  }

  validRoomFrame(message) {
    return message && Number.isSafeInteger(message.seq) && message.seq > 0 &&
      Array.isArray(message.snapshots) && message.snapshots.length <= 256 &&
      Array.isArray(message.poses) && message.poses.length <= 256;
  }

  acceptRemoteSnapshot(socket, pet) {
    if (pet.ownerId === this.identity.userId) return false;
    const isNewRemote = !this.remoteRoutes.has(pet.petId);
    this.remoteRoutes.set(pet.petId, {
      kind: 'outbound',
      socket,
      url: socket.meta.url
    });
    this.emit('remote-pet-snapshot', pet);
    return isNewRemote;
  }

  acceptRemotePose(socket, pose) {
    if (pose.ownerId === this.identity.userId) return false;
    const isNewRemote = !this.remoteRoutes.has(pose.petId);
    this.remoteRoutes.set(pose.petId, {
      kind: 'outbound',
      socket,
      url: socket.meta.url
    });
    this.emit('remote-pet-pose', pose);
    return isNewRemote;
  }

  updateLocalPet(snapshot) {
    if (!this.validPet(snapshot)) return;
    const pendingAsset = this.pendingAsset;
    const previousTopology = this.localSnapshot?.topology;
    const pet = {
      ...this.withLocalIdentity(snapshot),
      ...(snapshot.topology === undefined && previousTopology
        ? { topology: previousTopology }
        : {}),
      seq: this.nextLocalSequence()
    };
    this.localSnapshot = pet;
    this.broadcastOutbound({
      type: 'pet.snapshot',
      pet: pendingAsset ? { ...pet, asset: pendingAsset } : pet
    }, { droppable: !pendingAsset });
    if (pendingAsset) this.pendingAsset = null;
  }

  updateLocalPose(pose) {
    if (!this.validPose(pose)) return false;
    const accepted = {
      ...pose,
      petId: this.identity.petId,
      ownerId: this.identity.userId,
      displayName: this.identity.displayName,
      protocolVersion: PROTOCOL_VERSION,
      seq: this.nextLocalSequence(),
      ...(this.asset?.hash ? { assetHash: this.asset.hash } : {})
    };
    const previous = this.localPose;
    if (previous && Number(accepted.seq) <= Number(previous.seq)) return false;
    this.localPose = accepted;
    const message = { type: 'pet.pose', pose: accepted };
    this.broadcastOutbound(message, { droppable: true });
    return true;
  }

  clearLocalPose() {
    if (!this.localPose) return false;
    this.localPose = null;
    return true;
  }

  nextLocalSequence(now = Date.now()) {
    this.localSequence = Math.max(this.localSequence + 1, now * 1000);
    return this.localSequence;
  }

  setAsset(asset) {
    if (!this.validAsset(asset)) return false;
    this.asset = asset;
    this.pendingAsset = asset;
    if (this.localSnapshot) {
      const message = {
        type: 'pet.snapshot',
        pet: { ...this.withLocalIdentity(this.localSnapshot), asset }
      };
      this.broadcastOutbound(message);
      this.pendingAsset = null;
    }
    return true;
  }

  setPetnetAsset(asset) {
    if (!validCdnAsset(asset) || asset.hash !== this.asset?.hash ||
        (asset.profile && !validProfile(asset.profile))) return false;
    this.petnetAsset = asset;
    if (!this.localSnapshot) return true;
    const message = {
      type: 'pet.snapshot',
      pet: { ...this.withLocalIdentity(this.localSnapshot), asset }
    };
    for (const socket of this.outbound.values()) {
      if (socket.meta?.networkMode === 'petnet') this.send(socket, message);
    }
    return true;
  }

  setDisplayName(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) {
      throw new Error('Display name must contain 1 to 40 characters');
    }
    const displayName = value.trim();
    if (this.identity.displayName === displayName) return displayName;
    this.identity.displayName = displayName;
    if (this.localSnapshot) this.localSnapshot.displayName = displayName;
    if (this.localPose) this.localPose.displayName = displayName;
    this.announceDiscovery();
    this.emitStatus();
    return displayName;
  }

  setPetId(value) {
    if (typeof value !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.trim())) {
      throw new Error('Pet ID must use 1 to 64 letters, numbers, dots, underscores, or hyphens');
    }
    const petId = value.trim();
    if (this.identity.petId === petId) return petId;
    this.identity.petId = petId;
    if (this.localSnapshot) this.localSnapshot.petId = petId;
    if (this.localPose) this.localPose.petId = petId;
    this.activeGameSessions.clear();
    this.activeSceneStates.clear();
    this.emitStatus();
    return petId;
  }

  withLocalIdentity(snapshot) {
    return {
      ...snapshot,
      petId: this.identity.petId,
      ownerId: this.identity.userId,
      displayName: this.identity.displayName,
      protocolVersion: PROTOCOL_VERSION,
      ...(this.asset?.hash ? { assetHash: this.asset.hash } : {})
    };
  }

  sendInteraction(targetPetId, action, payload = {}) {
    if (!ALLOWED_INTERACTIONS.has(action) || typeof targetPetId !== 'string') return false;
    const event = {
      eventId: crypto.randomUUID(),
      action,
      targetPetId,
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now(),
      ...(action === 'grab' || action === 'slingshot'
        ? {
            grabId: payload?.grabId,
            phase: payload?.phase,
            space: payload?.space
          }
        : {})
    };
    if (!this.validInteraction(event)) return false;
    this.seenInteractions.add(event.eventId);
    for (const socket of this.outbound.values()) {
      this.send(socket, { type: 'pet.interaction', event });
    }
    this.emit('pet-interaction', event);
    this.trimSeenInteractions();
    return true;
  }

  sendGameEvent(gameEvent) {
    const payload = gameEvent?.payload && typeof gameEvent.payload === 'object'
      ? { ...gameEvent.payload }
      : gameEvent?.payload;
    if (payload?.authorityPetId === 'local') {
      payload.authorityPetId = this.identity.petId;
    }
    const event = {
      ...gameEvent,
      payload,
      eventId: crypto.randomUUID(),
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now()
    };
    if (!this.validGameEvent(event)) return false;
    const socket = this.gameServerSocket();
    if (!isOpen(socket)) return false;
    this.seenGameEvents.add(event.eventId);
    this.trackGameSession(event);
    const message = { type: 'game.event', event };
    this.send(socket, message);
    this.trimSeenGameEvents();
    return true;
  }

  deliverInteraction(event) {
    if (this.seenInteractions.has(event.eventId)) return;
    this.seenInteractions.add(event.eventId);
    this.emit('pet-interaction', event);
    this.trimSeenInteractions();
  }

  deliverGameEvent(event) {
    if (this.seenGameEvents.has(event.eventId)) return;
    this.seenGameEvents.add(event.eventId);
    this.trackGameSession(event);
    this.emit('game-event', event);
    this.trimSeenGameEvents();
  }

  trackGameSession(event) {
    if (event.kind === 'session.start') {
      this.activeGameSessions.set(event.gameId, event);
    } else if (event.kind === 'authority.change') {
      const active = this.activeGameSessions.get(event.gameId);
      if (active?.sessionId === event.sessionId) {
        this.activeGameSessions.set(event.gameId, {
          ...active,
          payload: {
            ...active.payload,
            authorityPetId: event.payload.authorityPetId,
            authorityEpoch: event.payload.authorityEpoch
          }
        });
      }
    } else if (event.kind === 'checkpoint') {
      const active = this.activeGameSessions.get(event.gameId);
      if (active?.sessionId === event.sessionId) {
        this.activeSceneStates.set(event.gameId, event);
      }
    } else if (event.kind === 'session.end' && event.payload?.sessionClosed) {
      this.activeGameSessions.delete(event.gameId);
      this.activeSceneStates.delete(event.gameId);
    }
  }

  gameServerSocket() {
    if (this.gameServerUrl) return this.outbound.get(this.gameServerUrl) || null;
    return this.localRelayUrl
      ? this.outbound.get(this.localRelayUrl) || null
      : null;
  }

  reconcileGameServer() {
    if (!this.gameServerUrl) return;
    const socket = this.outbound.get(this.gameServerUrl);
    const peerUserId = socket?.meta?.peerUserId;
    if (!peerUserId || !this.relayServer?.hasUser(peerUserId)) return;
    if (this.identity.userId.localeCompare(peerUserId) < 0) {
      this.closeOutboundPeer(peerUserId, 'duplicate-peer-connection');
    }
  }

  trimSeenInteractions() {
    if (this.seenInteractions.size <= 500) return;
    const removeCount = this.seenInteractions.size - 350;
    const iterator = this.seenInteractions.values();
    for (let index = 0; index < removeCount; index += 1) {
      this.seenInteractions.delete(iterator.next().value);
    }
  }

  trimSeenGameEvents() {
    if (this.seenGameEvents.size <= 1000) return;
    const iterator = this.seenGameEvents.values();
    for (let index = 0; index < 400; index += 1) {
      this.seenGameEvents.delete(iterator.next().value);
    }
  }

  send(socket, message) {
    try {
      return this.sendSerialized(socket, JSON.stringify(message));
    } catch {
      // Close/error handlers update connection state.
      return false;
    }
  }

  sendSerialized(socket, encoded, { droppable = false } = {}) {
    if (!isOpen(socket)) return false;
    if (droppable && Number(socket.bufferedAmount || 0) > SOCKET_HIGH_WATER_MARK_BYTES) {
      return false;
    }
    try {
      socket.send(encoded);
      return true;
    } catch {
      return false;
    }
  }

  broadcastOutbound(message, options = {}) {
    let sent = 0;
    for (const socket of this.outbound.values()) {
      let encoded;
      try {
        encoded = JSON.stringify(this.messageForSocket(socket, message));
      } catch {
        continue;
      }
      if (this.sendSerialized(socket, encoded, options)) sent += 1;
    }
    return sent;
  }

  assetForSocket(socket) {
    return socket.meta?.networkMode === 'petnet' ? this.petnetAsset : this.asset;
  }

  messageForSocket(socket, message) {
    const valueKey = message?.type === 'pet.snapshot'
      ? 'pet'
      : message?.type === 'pet.pose'
        ? 'pose'
        : null;
    if (!valueKey || !message[valueKey]) return message;
    const value = { ...message[valueKey] };
    const isPetnet = socket.meta?.networkMode === 'petnet';
    const asset = this.assetForSocket(socket);

    if (isPetnet) {
      if (asset?.hash) value.assetHash = asset.hash;
      else delete value.assetHash;
    }
    if (valueKey === 'pet' && value.asset) {
      delete value.asset;
      if (asset) value.asset = asset;
    }
    return { ...message, [valueKey]: value };
  }

  parseMessage(raw) {
    return parseWireMessage(raw);
  }

  validAsset(asset) {
    return validAsset(asset);
  }

  validProfile(profile) {
    return validProfile(profile);
  }

  validPet(pet) {
    return validPet(pet);
  }

  validPose(pose) {
    return validPose(pose);
  }

  validInteraction(event) {
    return validInteraction(event);
  }

  validGameEvent(event) {
    return validGameEvent(event);
  }

  status() {
    const outbound = [...this.outbound.entries()]
      .filter(([, socket]) => !socket.meta?.localRelay)
      .map(([url, socket]) => ({
        url,
        state: ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][socket.readyState] || 'UNKNOWN',
        error: socket.lastError || socket.meta.remoteSession?.lastError || null,
        peerUserId: socket.meta?.peerUserId || null,
        manual: Boolean(socket.meta?.manual),
        networkMode: socket.meta?.networkMode || 'lan',
        reconnecting: Boolean(socket.meta?.remoteSession?.reconnecting)
      }));
    const reconnectSession = this.remoteSession;
    if (reconnectSession && (!reconnectSession.stopped || reconnectSession.lastError) &&
        !outbound.some((connection) => connection.networkMode === reconnectSession.networkMode)) {
      outbound.push({
        url: reconnectSession.url,
        state: reconnectSession.stopped ? 'CLOSED' : 'CONNECTING',
        error: reconnectSession.lastError,
        peerUserId: reconnectSession.peerUserId,
        manual: true,
        networkMode: reconnectSession.networkMode,
        reconnecting: !reconnectSession.stopped
      });
    }
    return {
      identity: { ...this.identity, protocolVersion: PROTOCOL_VERSION },
      server: {
        running: Boolean(this.relayServer?.server && this.relayServer.port),
        port: this.serverPort,
        addresses: this.serverPort ? localAddresses(this.serverPort) : [],
        error: this.relayServer?.error ?? null
      },
      inboundCount: this.relayServer?.countClientsExcept(this.identity.userId) ?? 0,
      outbound,
      discovery: {
        running: Boolean(this.discoverySocket && this.discoveryPort),
        port: this.discoveryPort,
        error: this.discoveryError,
        peers: [...this.discoveredPeers.values()].map((peer) => ({
          ...peer,
          connected: this.relayServer?.hasUser(peer.userId) ||
            [...this.outbound.values()].some((socket) =>
              isOpen(socket) && socket.meta?.peerUserId === peer.userId
            )
        }))
      },
      remotePetCount: this.remoteRoutes.size
    };
  }

  emitStatus() {
    this.emit('status', this.status());
  }

  async shutdown() {
    this.relayServer?.off('status', this.onRelayStatus);
    await this.stopAutomaticNetworking('app-quit');
  }
}

module.exports = { PetNetworkClient, DISCOVERY_PORT, DISCOVERY_TYPE, isDisplayableLanAddress };
