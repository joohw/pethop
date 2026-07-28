const { EventEmitter } = require('node:events');
const os = require('node:os');
const crypto = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');

const PROTOCOL_VERSION = 1;
const ALLOWED_INTERACTIONS = new Set(['punch', 'heart']);

function isOpen(socket) {
  return socket && socket.readyState === WebSocket.OPEN;
}

function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('请输入 WebSocket 地址');
  const withProtocol = /^wss?:\/\//i.test(raw) ? raw : `ws://${raw}`;
  const url = new URL(withProtocol);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('仅支持 ws:// 或 wss:// 地址');
  }
  return url.toString().replace(/\/$/, '');
}

function localAddresses(port) {
  const addresses = new Set([`ws://127.0.0.1:${port}`]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.add(`ws://${entry.address}:${port}`);
      }
    }
  }
  return [...addresses];
}

class PetNetworkManager extends EventEmitter {
  constructor({ identity, asset }) {
    super();
    this.identity = identity;
    this.asset = asset;
    this.server = null;
    this.serverPort = null;
    this.serverError = null;
    this.inbound = new Set();
    this.outbound = new Map();
    this.serverPets = new Map();
    this.remoteRoutes = new Map();
    this.localSnapshot = null;
    this.seenInteractions = new Set();
  }

  async startServer(port = 17654) {
    const requestedPort = Number(port);
    if (!Number.isInteger(requestedPort) ||
        (requestedPort !== 0 && requestedPort < 1024) ||
        requestedPort > 65535) {
      throw new Error('端口必须在 1024–65535 之间');
    }
    await this.stopServer();
    this.serverError = null;

    await new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: '0.0.0.0',
        port: requestedPort,
        maxPayload: 3 * 1024 * 1024,
        perMessageDeflate: false
      });
      this.server = server;

      const onError = (error) => {
        server.off('listening', onListening);
        this.serverError = error.message;
        this.server = null;
        this.serverPort = null;
        this.emitStatus();
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        this.serverPort = server.address().port;
        server.on('connection', (socket) => this.acceptInbound(socket));
        server.on('error', (error) => {
          this.serverError = error.message;
          this.emitStatus();
        });
        this.emitStatus();
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
    });
  }

  async stopServer() {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    this.serverPort = null;
    for (const socket of this.inbound) socket.close(1001, 'server-restart');
    this.inbound.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    this.emitStatus();
  }

  acceptInbound(socket) {
    socket.meta = { userId: null, petId: null, asset: null };
    this.inbound.add(socket);
    socket.on('message', (data) => this.handleInboundMessage(socket, data));
    socket.on('close', () => {
      this.inbound.delete(socket);
      if (socket.meta.petId) {
        this.serverPets.delete(socket.meta.petId);
        this.remoteRoutes.delete(socket.meta.petId);
        this.broadcastInbound({ type: 'pet.remove', petId: socket.meta.petId }, socket);
        this.emit('remote-pet-removed', socket.meta.petId);
      }
      this.emitStatus();
    });
    socket.on('error', () => this.emitStatus());
    this.emitStatus();
  }

  handleInboundMessage(socket, raw) {
    const message = this.parseMessage(raw);
    if (!message) return;

    if (message.type === 'hello') {
      if (message.protocolVersion !== PROTOCOL_VERSION ||
          typeof message.userId !== 'string' ||
          typeof message.petId !== 'string') {
        socket.close(1008, 'invalid-hello');
        return;
      }
      socket.meta = {
        userId: message.userId,
        petId: message.petId,
        displayName: String(message.displayName || '远程用户').slice(0, 40),
        asset: this.validAsset(message.asset) ? message.asset : null
      };
      for (const pet of this.serverPets.values()) {
        this.send(socket, { type: 'pet.snapshot', pet });
      }
      this.emitStatus();
      return;
    }

    if (!socket.meta.userId) return;
    if (message.type === 'pet.snapshot') {
      const pet = message.pet;
      if (!this.validPet(pet) ||
          pet.ownerId !== socket.meta.userId ||
          pet.petId !== socket.meta.petId) return;
      const previous = this.serverPets.get(pet.petId);
      const incomingAssetValid = this.validAsset(pet.asset);
      const assetChanged = incomingAssetValid && pet.asset.hash !== socket.meta.asset?.hash;
      if (previous && (
        Number(pet.seq) < Number(previous.seq) ||
        (Number(pet.seq) === Number(previous.seq) && !assetChanged)
      )) return;
      if (incomingAssetValid) socket.meta.asset = pet.asset;
      const accepted = {
        ...pet,
        displayName: socket.meta.displayName,
        asset: socket.meta.asset || previous?.asset || null
      };
      this.serverPets.set(pet.petId, accepted);
      this.remoteRoutes.set(pet.petId, { kind: 'inbound', socket });
      this.emit('remote-pet-snapshot', accepted);
      this.broadcastInbound({
        type: 'pet.snapshot',
        pet: previous ? this.withoutAsset(accepted) : accepted
      }, socket);
      return;
    }

    if (message.type === 'pet.interaction') {
      if (!this.validInteraction(message.event) ||
          message.event.actorOwnerId !== socket.meta.userId ||
          message.event.actorPetId !== socket.meta.petId) return;
      this.deliverInteraction(message.event);
      this.broadcastInbound(message, socket);
    }
  }

  connect(value) {
    const url = normalizeUrl(value);
    const existing = this.outbound.get(url);
    if (existing && existing.readyState !== WebSocket.CLOSED) return url;

    const socket = new WebSocket(url, { maxPayload: 3 * 1024 * 1024, perMessageDeflate: false });
    socket.meta = { url };
    this.outbound.set(url, socket);
    socket.on('open', () => {
      this.send(socket, {
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        userId: this.identity.userId,
        petId: this.identity.petId,
        displayName: this.identity.displayName,
        asset: this.asset
      });
      if (this.localSnapshot) {
        this.send(socket, { type: 'pet.snapshot', pet: this.withLocalIdentity(this.localSnapshot) });
      }
      this.emitStatus();
    });
    socket.on('message', (data) => this.handleOutboundMessage(socket, data));
    socket.on('close', () => {
      this.outbound.delete(url);
      for (const [petId, route] of this.remoteRoutes) {
        if (route.kind === 'outbound' && route.url === url) {
          this.remoteRoutes.delete(petId);
          this.emit('remote-pet-removed', petId);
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

  disconnect(value) {
    const url = normalizeUrl(value);
    const socket = this.outbound.get(url);
    if (socket) socket.close(1000, 'user-disconnect');
  }

  handleOutboundMessage(socket, raw) {
    const message = this.parseMessage(raw);
    if (!message) return;
    if (message.type === 'pet.snapshot' && this.validPet(message.pet)) {
      if (message.pet.ownerId === this.identity.userId) return;
      this.remoteRoutes.set(message.pet.petId, {
        kind: 'outbound',
        socket,
        url: socket.meta.url
      });
      this.emit('remote-pet-snapshot', message.pet);
    } else if (message.type === 'pet.remove' && typeof message.petId === 'string') {
      this.remoteRoutes.delete(message.petId);
      this.emit('remote-pet-removed', message.petId);
    } else if (message.type === 'pet.interaction' && this.validInteraction(message.event)) {
      this.deliverInteraction(message.event);
    }
  }

  updateLocalPet(snapshot) {
    if (!this.validPet(snapshot)) return;
    const pet = this.withLocalIdentity(snapshot);
    this.localSnapshot = pet;
    const hadLocalPet = this.serverPets.has(pet.petId);
    this.serverPets.set(pet.petId, { ...pet, asset: this.asset });
    this.broadcastInbound({
      type: 'pet.snapshot',
      pet: hadLocalPet ? pet : { ...pet, asset: this.asset }
    });
    for (const socket of this.outbound.values()) {
      this.send(socket, { type: 'pet.snapshot', pet });
    }
  }

  setAsset(asset) {
    if (!this.validAsset(asset)) return false;
    this.asset = asset;
    if (this.localSnapshot) {
      this.serverPets.set(this.identity.petId, {
        ...this.withLocalIdentity(this.localSnapshot),
        asset
      });
      const message = {
        type: 'pet.snapshot',
        pet: { ...this.withLocalIdentity(this.localSnapshot), asset }
      };
      this.broadcastInbound(message);
      for (const socket of this.outbound.values()) this.send(socket, message);
    }
    return true;
  }

  withLocalIdentity(snapshot) {
    return {
      ...snapshot,
      petId: this.identity.petId,
      ownerId: this.identity.userId,
      displayName: this.identity.displayName,
      protocolVersion: PROTOCOL_VERSION
    };
  }

  withoutAsset(pet) {
    const { asset: _asset, ...wirePet } = pet;
    return wirePet;
  }

  sendInteraction(targetPetId, action) {
    if (!ALLOWED_INTERACTIONS.has(action) || typeof targetPetId !== 'string') return;
    const event = {
      eventId: crypto.randomUUID(),
      action,
      targetPetId,
      actorPetId: this.identity.petId,
      actorOwnerId: this.identity.userId,
      sentAt: Date.now()
    };
    this.seenInteractions.add(event.eventId);
    const route = this.remoteRoutes.get(targetPetId);
    if (route?.kind === 'inbound' && isOpen(route.socket)) {
      this.broadcastInbound({ type: 'pet.interaction', event });
      this.emit('pet-interaction', event);
    } else if (route?.kind === 'outbound' && isOpen(route.socket)) {
      this.send(route.socket, { type: 'pet.interaction', event });
      this.emit('pet-interaction', event);
    } else {
      this.broadcastInbound({ type: 'pet.interaction', event });
      for (const socket of this.outbound.values()) {
        this.send(socket, { type: 'pet.interaction', event });
      }
      this.emit('pet-interaction', event);
    }
    this.trimSeenInteractions();
  }

  deliverInteraction(event) {
    if (this.seenInteractions.has(event.eventId)) return;
    this.seenInteractions.add(event.eventId);
    this.emit('pet-interaction', event);
    this.trimSeenInteractions();
  }

  trimSeenInteractions() {
    if (this.seenInteractions.size <= 500) return;
    const removeCount = this.seenInteractions.size - 350;
    const iterator = this.seenInteractions.values();
    for (let index = 0; index < removeCount; index += 1) {
      this.seenInteractions.delete(iterator.next().value);
    }
  }

  broadcastInbound(message, except = null) {
    for (const socket of this.inbound) {
      if (socket !== except) this.send(socket, message);
    }
  }

  send(socket, message) {
    if (!isOpen(socket)) return;
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // Close/error handlers update connection state.
    }
  }

  parseMessage(raw) {
    try {
      return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
    } catch {
      return null;
    }
  }

  validAsset(asset) {
    return asset && typeof asset.hash === 'string' &&
      typeof asset.dataUrl === 'string' &&
      /^data:image\/(?:png|jpeg|webp);base64,/i.test(asset.dataUrl) &&
      asset.dataUrl.length < 1200000 &&
      (!asset.profile || this.validProfile(asset.profile));
  }

  validProfile(profile) {
    if (!profile || typeof profile !== 'object') return false;
    const launcher = profile.launcher || { type: 'slingshot' };
    if (!['slingshot', 'custom', 'none'].includes(launcher.type)) return false;
    if (launcher.type !== 'custom') return true;
    return launcher.asset &&
      typeof launcher.asset.hash === 'string' &&
      typeof launcher.asset.dataUrl === 'string' &&
      /^data:image\/(?:png|jpeg|webp);base64,/i.test(launcher.asset.dataUrl) &&
      launcher.asset.dataUrl.length < 1200000;
  }

  validPet(pet) {
    return pet && typeof pet === 'object' &&
      typeof pet.petId === 'string' &&
      typeof pet.ownerId === 'string' &&
      typeof pet.state === 'string' &&
      Number.isFinite(Number(pet.seq)) &&
      pet.space && Number.isFinite(Number(pet.space.u)) &&
      Number.isFinite(Number(pet.space.v));
  }

  validInteraction(event) {
    return event && typeof event.eventId === 'string' &&
      ALLOWED_INTERACTIONS.has(event.action) &&
      typeof event.targetPetId === 'string' &&
      typeof event.actorPetId === 'string' &&
      typeof event.actorOwnerId === 'string';
  }

  status() {
    return {
      identity: this.identity,
      server: {
        running: Boolean(this.server && this.serverPort),
        port: this.serverPort,
        addresses: this.serverPort ? localAddresses(this.serverPort) : [],
        error: this.serverError
      },
      inboundCount: [...this.inbound].filter(isOpen).length,
      outbound: [...this.outbound.entries()].map(([url, socket]) => ({
        url,
        state: ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][socket.readyState] || 'UNKNOWN',
        error: socket.lastError || null
      })),
      remotePetCount: this.remoteRoutes.size
    };
  }

  emitStatus() {
    this.emit('status', this.status());
  }

  async shutdown() {
    for (const socket of this.outbound.values()) socket.close(1001, 'app-quit');
    this.outbound.clear();
    await this.stopServer();
  }
}

module.exports = {
  PetNetworkManager,
  PROTOCOL_VERSION,
  normalizeUrl
};
