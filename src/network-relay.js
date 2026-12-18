'use strict';

const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const {
  MAX_WEBSOCKET_PAYLOAD_BYTES, MAX_PERSISTED_PET_STATE_BYTES, MAX_SCENE_EVENT_LOG,
  RELAY_STATE_FLUSH_INTERVAL_MS, validHelloIdentity, normalizeDisplayName, stripAsset,
  validAsset, validPet, validPose, validGameEvent, validInteraction, canonicalInteraction,
  serializedByteLength
} = require('./network-protocol');
const {
  NETWORK_PORT, HEARTBEAT_INTERVAL_MS, HEARTBEAT_TIMEOUT_MS, SOCKET_HIGH_WATER_MARK_BYTES,
  SOCKET_BACKPRESSURE_TIMEOUT_MS, WEBSOCKET_COMPRESSION, isOpen, parseWireMessage
} = require('./network-transport');

class PetRelayServer extends EventEmitter {
  constructor({
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    stateFlushIntervalMs = RELAY_STATE_FLUSH_INTERVAL_MS,
    socketHighWaterMarkBytes = SOCKET_HIGH_WATER_MARK_BYTES,
    socketBackpressureTimeoutMs = SOCKET_BACKPRESSURE_TIMEOUT_MS,
    maxMembers = Infinity
  } = {}) {
    super();
    if (maxMembers !== Infinity && (!Number.isInteger(maxMembers) || maxMembers < 1)) {
      throw new Error('maxMembers must be a positive integer or Infinity');
    }
    this.server = null;
    this.port = null;
    this.error = null;
    this.clients = new Set();
    this.pets = new Map();
    this.poses = new Map();
    this.assets = new Map();
    this.activeGameSessions = new Map();
    this.activeSceneStates = new Map();
    this.gameAuthorities = new Map();
    this.gameSessionMembers = new Map();
    this.sceneEventLogs = new Map();
    this.gameSessionParticipants = new Map();
    this.gameSessionSequences = new Map();
    this.pendingSnapshots = new Map();
    this.pendingPoses = new Map();
    this.stateFrameSequence = 0;
    this.stateFlushTimer = null;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.stateFlushIntervalMs = stateFlushIntervalMs;
    this.socketHighWaterMarkBytes = socketHighWaterMarkBytes;
    this.socketBackpressureTimeoutMs = socketBackpressureTimeoutMs;
    this.maxMembers = maxMembers;
    this.performance = {
      receivedMessages: 0,
      receivedBytes: 0,
      sentMessages: 0,
      sentBytes: 0,
      coalescedStateUpdates: 0,
      backpressureDrops: 0,
      stateFlushes: 0
    };
  }

  startRuntime() {
    if (this.stateFlushTimer) return;
    this.stateFlushTimer = setInterval(
      () => this.flushPendingState(),
      this.stateFlushIntervalMs
    );
    this.stateFlushTimer.unref?.();
  }

  dispose(reason = 'server-stop') {
    if (this.stateFlushTimer) clearInterval(this.stateFlushTimer);
    this.stateFlushTimer = null;
    for (const socket of this.clients) socket.close(1001, reason);
    this.clients.clear();
    this.pets.clear();
    this.poses.clear();
    this.assets.clear();
    this.activeGameSessions.clear();
    this.activeSceneStates.clear();
    this.gameAuthorities.clear();
    this.gameSessionMembers.clear();
    this.sceneEventLogs.clear();
    this.gameSessionParticipants.clear();
    this.gameSessionSequences.clear();
    this.pendingSnapshots.clear();
    this.pendingPoses.clear();
  }

  async start(port = NETWORK_PORT) {
    const requestedPort = Number(port);
    if (!Number.isInteger(requestedPort) ||
        (requestedPort !== 0 && requestedPort < 1024) ||
        requestedPort > 65535) {
      throw new Error('端口必须在 1024–65535 之间');
    }
    await this.stop();
    this.error = null;
    await new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: '0.0.0.0',
        port: requestedPort,
        maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
        perMessageDeflate: WEBSOCKET_COMPRESSION
      });
      this.server = server;
      const onError = (error) => {
        server.off('listening', onListening);
        this.error = error.message;
        this.server = null;
        this.port = null;
        this.emit('status');
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        this.port = server.address().port;
        server.on('connection', (socket) => this.accept(socket));
        server.on('error', (error) => {
          this.error = error.message;
          this.emit('status');
        });
        this.startRuntime();
        this.emit('status');
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
    });
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.port = null;
    this.dispose(server ? 'server-restart' : 'server-stop');
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    this.emit('status');
  }

  accept(socket) {
    socket.meta = {
      authenticated: false,
      userId: null,
      petId: null,
      displayName: null
    };
    this.clients.add(socket);
    this.startSocketHeartbeat(socket);
    socket.on('message', (data, isBinary) => this.handleMessage(socket, data, { isBinary }));
    socket.on('close', () => {
      this.clients.delete(socket);
      if (socket.meta.authenticated && socket.meta.petId) {
        const petId = socket.meta.petId;
        const hasReplacement = [...this.clients].some((client) =>
          isOpen(client) &&
          client.meta.authenticated &&
          client.meta.petId === petId
        );
        if (!hasReplacement) {
          this.pendingSnapshots.delete(petId);
          this.pendingPoses.delete(petId);
          this.pets.delete(petId);
          this.poses.delete(petId);
          this.assets.delete(petId);
          this.broadcast({ type: 'pet.remove', petId }, socket);
          this.removeGameParticipant(petId);
        }
      }
      this.emit('status');
    });
    socket.on('error', () => this.emit('status'));
    this.emit('status');
  }

  startSocketHeartbeat(socket) {
    if (typeof socket.ping !== 'function' || typeof socket.terminate !== 'function') return;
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
      () => this.checkSocketHeartbeat(socket),
      this.heartbeatIntervalMs
    );
    heartbeat.timer.unref?.();
    socket.once('close', () => clearInterval(heartbeat.timer));
  }

  checkSocketHeartbeat(socket, now = Date.now()) {
    const heartbeat = socket.meta?.heartbeat;
    if (!heartbeat || !isOpen(socket)) return false;
    if (heartbeat.awaitingPong && now - heartbeat.lastPingAt >= this.heartbeatTimeoutMs) {
      socket.terminate();
      return false;
    }
    if (heartbeat.awaitingPong) return true;
    heartbeat.awaitingPong = true;
    heartbeat.lastPingAt = now;
    try {
      socket.ping();
      return true;
    } catch {
      socket.terminate();
      return false;
    }
  }

  handleMessage(socket, raw, { isBinary = false } = {}) {
    this.performance.receivedMessages += 1;
    this.performance.receivedBytes += Buffer.isBuffer(raw)
      ? raw.length
      : Buffer.byteLength(String(raw));
    if (isBinary) {
      socket.close(1003, 'text-json-required');
      return;
    }
    const message = parseWireMessage(raw);
    if (!message) return;
    if (message.type === 'hello') {
      this.acceptHello(socket, message);
      return;
    }
    if (!socket.meta.authenticated) return;

    if (message.type === 'pet.snapshot') {
      this.acceptSnapshot(socket, message.pet);
    } else if (message.type === 'pet.pose') {
      this.acceptPose(socket, message.pose);
    } else if (message.type === 'pet.interaction') {
      const event = message.event;
      if (!validInteraction(event) ||
          event.actorOwnerId !== socket.meta.userId ||
          event.actorPetId !== socket.meta.petId) return;
      this.broadcast({ type: 'pet.interaction', event: canonicalInteraction(event) }, socket);
    } else if (message.type === 'game.event') {
      const event = message.event;
      if (!validGameEvent(event) ||
          event.actorOwnerId !== socket.meta.userId ||
          event.actorPetId !== socket.meta.petId) return;
      this.acceptGameEvent(socket, event);
    }
  }

  acceptHello(socket, message) {
    if (socket.meta.authenticated || !validHelloIdentity(message)) {
      socket.close(1008, 'invalid-hello');
      return;
    }
    if (!this.hasMember(message.petId) && this.memberCount() >= this.maxMembers) {
      socket.close(1008, 'room-full');
      return;
    }
    socket.meta = {
      ...socket.meta,
      authenticated: true,
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName)
    };
    for (const client of this.clients) {
      if (client !== socket && isOpen(client) && client.meta?.authenticated &&
          client.meta.petId === message.petId) {
        client.close(1008, 'connection-replaced');
      }
    }
    if (validAsset(message.asset)) {
      this.assets.set(message.petId, message.asset);
    }
    for (const pet of this.pets.values()) {
      this.send(socket, {
        type: 'pet.snapshot',
        pet: this.withAsset(pet)
      });
    }
    for (const pose of this.poses.values()) {
      this.send(socket, {
        type: 'pet.pose',
        pose: this.pets.has(pose.petId) ? pose : this.withAsset(pose)
      });
    }
    for (const event of this.activeGameSessions.values()) {
      this.send(socket, { type: 'game.event', event });
    }
    for (const event of this.activeSceneStates.values()) {
      this.send(socket, { type: 'game.event', event });
    }
    for (const events of this.sceneEventLogs.values()) {
      for (const event of events) this.send(socket, { type: 'game.event', event });
    }
    this.emit('status');
  }

  acceptSnapshot(socket, pet) {
    if (!validPet(pet) ||
        serializedByteLength(stripAsset(pet)) > MAX_PERSISTED_PET_STATE_BYTES ||
        pet.ownerId !== socket.meta.userId ||
        pet.petId !== socket.meta.petId) return;
    socket.meta.displayName = normalizeDisplayName(pet.displayName, socket.meta.displayName);
    const previous = this.pets.get(pet.petId);
    const incomingAssetValid = validAsset(pet.asset);
    const previousAsset = this.assets.get(pet.petId);
    const assetChanged = incomingAssetValid && pet.asset.hash !== previousAsset?.hash;
    const stateAdvanced = !previous || Number(pet.seq) > Number(previous.seq);
    if (!stateAdvanced && !assetChanged) return;
    if (incomingAssetValid) this.assets.set(pet.petId, pet.asset);
    const acceptedState = stateAdvanced
      ? {
          ...stripAsset(pet),
          displayName: socket.meta.displayName,
          ...(pet.topology === undefined && previous?.topology
            ? { topology: previous.topology }
            : {})
        }
      : previous;
    const assetHash = this.assets.get(pet.petId)?.hash || acceptedState.assetHash;
    const accepted = {
      ...acceptedState,
      ...(assetHash ? { assetHash } : {})
    };
    if (stateAdvanced || assetChanged) this.pets.set(pet.petId, accepted);
    if (assetChanged && this.poses.has(pet.petId)) {
      const pose = { ...this.poses.get(pet.petId), assetHash };
      this.poses.set(pet.petId, pose);
      const pendingPose = this.pendingPoses.get(pet.petId);
      if (pendingPose) {
        pendingPose.message.pose = pendingPose.message.pose.asset
          ? this.withAsset({ ...pendingPose.message.pose, assetHash })
          : { ...pendingPose.message.pose, assetHash };
      }
    }
    const previousPending = this.pendingSnapshots.get(pet.petId);
    if (previousPending) this.performance.coalescedStateUpdates += 1;
    const includeAsset = assetChanged || !previous || Boolean(previousPending?.message.pet.asset);
    this.pendingSnapshots.set(pet.petId, {
      message: {
        type: 'pet.snapshot',
        pet: includeAsset ? this.withAsset(accepted) : accepted
      },
      except: socket
    });
  }

  acceptPose(socket, pose) {
    if (!validPose(pose) ||
        serializedByteLength(stripAsset(pose)) > MAX_PERSISTED_PET_STATE_BYTES ||
        pose.ownerId !== socket.meta.userId ||
        pose.petId !== socket.meta.petId) return;
    socket.meta.displayName = normalizeDisplayName(pose.displayName, socket.meta.displayName);
    const previous = this.poses.get(pose.petId);
    if (previous && Number(pose.seq) <= Number(previous.seq)) return;
    const accepted = {
      ...stripAsset(pose),
      displayName: socket.meta.displayName,
      ...(this.assets.get(pose.petId)?.hash
        ? { assetHash: this.assets.get(pose.petId).hash }
        : {})
    };
    this.poses.set(pose.petId, accepted);
    const needsAsset = !previous && !this.pets.has(pose.petId);
    const previousPending = this.pendingPoses.get(pose.petId);
    if (previousPending) this.performance.coalescedStateUpdates += 1;
    this.pendingPoses.set(pose.petId, {
      message: {
        type: 'pet.pose',
        pose: needsAsset || Boolean(previousPending?.message.pose.asset)
          ? this.withAsset(accepted)
          : accepted
      },
      except: socket
    });
  }

  flushPendingState() {
    if (this.pendingSnapshots.size === 0 && this.pendingPoses.size === 0) return 0;
    const pending = [
      ...this.pendingSnapshots.values(),
      ...this.pendingPoses.values()
    ];
    this.pendingSnapshots.clear();
    this.pendingPoses.clear();
    this.performance.stateFlushes += 1;
    const snapshots = [];
    const poses = [];
    for (const entry of pending) {
      const state = entry.message.pet || entry.message.pose;
      if (state?.asset) {
        this.broadcast(entry.message, entry.except);
      } else if (entry.message.pet) {
        snapshots.push(entry.message.pet);
      } else if (entry.message.pose) {
        poses.push(entry.message.pose);
      }
    }
    if (snapshots.length > 0 || poses.length > 0) {
      this.broadcast({
        type: 'room.frame',
        seq: ++this.stateFrameSequence,
        snapshots,
        poses
      }, null, { droppable: true });
    }
    return pending.length;
  }

  withAsset(value) {
    const asset = this.assets.get(value.petId);
    return asset ? { ...value, assetHash: asset.hash, asset } : value;
  }

  acceptGameEvent(socket, event) {
    if (!validGameEvent(event)) return false;
    return this.routeGameEvent(event, {
      except: socket,
      conflictSocket: socket
    });
  }

  observeGameEvent(event) {
    if (!validGameEvent(event)) return false;
    return this.routeGameEvent(event);
  }

  routeGameEvent(event, { except = null, conflictSocket = null } = {}) {
    const active = this.activeGameSessions.get(event.gameId) || null;
    if (active?.eventId === event.eventId) return false;
    if (event.kind === 'session.start') {
      if (active) {
        if (conflictSocket) this.sendSceneRecovery(conflictSocket, event.gameId);
        return false;
      }
      const canonical = {
        ...event,
        payload: {
          ...event.payload,
          authorityPetId: event.actorPetId,
          authorityEpoch: 1
        }
      };
      this.activeGameSessions.set(event.gameId, canonical);
      this.activeSceneStates.delete(event.gameId);
      this.sceneEventLogs.set(event.gameId, []);
      this.gameSessionParticipants.set(event.gameId, new Set([event.actorPetId]));
      this.gameSessionMembers.set(event.gameId, new Map([[
        event.actorPetId,
        { ownerId: event.actorOwnerId, joinedAt: Date.now() }
      ]]));
      this.gameAuthorities.set(event.gameId, {
        petId: event.actorPetId,
        ownerId: event.actorOwnerId,
        epoch: 1,
        latestTick: 0,
        awaitingCheckpoint: false
      });
      this.gameSessionSequences.set(
        event.gameId,
        new Map([[event.actorPetId, Number(event.seq)]])
      );
      this.broadcast({ type: 'game.event', event: canonical }, except);
      return true;
    }

    if (!active || active.sessionId !== event.sessionId) {
      if (event.kind === 'session.join' && conflictSocket) {
        if (active) this.sendSceneRecovery(conflictSocket, event.gameId);
      }
      return false;
    }

    if (event.kind === 'session.join') {
      if (!this.acceptGameEventSequence(event)) return false;
      this.gameSessionParticipants.get(event.gameId)?.add(event.actorPetId);
      this.gameSessionMembers.get(event.gameId)?.set(event.actorPetId, {
        ownerId: event.actorOwnerId,
        joinedAt: Date.now()
      });
      this.broadcast({ type: 'game.event', event }, except);
      if (conflictSocket) this.sendSceneRecovery(conflictSocket, event.gameId, {
        includeSession: false
      });
      return true;
    }

    const participants = this.gameSessionParticipants.get(event.gameId);
    if (!participants?.has(event.actorPetId)) return false;

    if (event.kind === 'session.end') {
      if (!this.acceptGameEventSequence(event)) return false;
      participants.delete(event.actorPetId);
      this.gameSessionMembers.get(event.gameId)?.delete(event.actorPetId);
      this.gameSessionSequences.get(event.gameId)?.delete(event.actorPetId);
      this.clearScenePoses(event.gameId, event.sessionId, event.actorPetId);
      const outgoing = participants.size === 0
        ? {
            ...event,
            eventId: crypto.randomUUID(),
            payload: { ...event.payload, sessionClosed: true }
          }
        : event;
      this.broadcast({ type: 'game.event', event: outgoing }, except);
      if (participants.size === 0 && conflictSocket) {
        this.send(conflictSocket, { type: 'game.event', event: outgoing });
      }
      if (participants.size === 0) {
        this.clearGameSession(event.gameId);
      } else if (this.gameAuthorities.get(event.gameId)?.petId === event.actorPetId) {
        this.migrateGameAuthority(event.gameId, event.actorPetId);
      }
      return true;
    }

    if (event.kind === 'authority.change') return false;
    const authority = this.gameAuthorities.get(event.gameId);
    if (!authority ||
        Number(event.payload.authorityEpoch) !== authority.epoch ||
        event.payload.authorityPetId !== authority.petId) return false;

    if (event.kind === 'authority.frame' ||
        event.kind === 'checkpoint' ||
        event.kind === 'scene.event') {
      if (event.actorPetId !== authority.petId) return false;
      const sceneTick = Number(event.payload.sceneTick);
      if (authority.awaitingCheckpoint && event.kind !== 'checkpoint') return false;
      if (!authority.awaitingCheckpoint && sceneTick < authority.latestTick) return false;
      if (!this.acceptGameEventSequence(event)) return false;
      authority.latestTick = sceneTick;
      if (event.kind === 'checkpoint') authority.awaitingCheckpoint = false;
    } else if (!this.acceptGameEventSequence(event)) {
      return false;
    }
    if (event.kind === 'checkpoint') {
      this.activeSceneStates.set(event.gameId, event);
      const checkpointTick = Number(event.payload.sceneTick);
      const log = this.sceneEventLogs.get(event.gameId) || [];
      this.sceneEventLogs.set(event.gameId, log.filter((item) =>
        this.gameEventTick(item) > checkpointTick
      ));
    } else if (event.kind === 'input' || event.kind === 'scene.event') {
      this.appendSceneEvent(event.gameId, event);
    }
    this.broadcast({ type: 'game.event', event }, except);
    return true;
  }

  gameEventTick(event) {
    return Number(event?.payload?.sceneTick ?? event?.payload?.targetTick ?? -1);
  }

  appendSceneEvent(gameId, event) {
    const log = this.sceneEventLogs.get(gameId) || [];
    log.push(event);
    if (log.length > MAX_SCENE_EVENT_LOG) {
      log.splice(0, log.length - MAX_SCENE_EVENT_LOG);
    }
    this.sceneEventLogs.set(gameId, log);
  }

  sendSceneRecovery(socket, gameId, { includeSession = true } = {}) {
    const session = this.activeGameSessions.get(gameId);
    if (!session) return false;
    if (includeSession) this.send(socket, { type: 'game.event', event: session });
    const checkpoint = this.activeSceneStates.get(gameId);
    if (checkpoint?.sessionId === session.sessionId) {
      this.send(socket, { type: 'game.event', event: checkpoint });
    }
    for (const event of this.sceneEventLogs.get(gameId) || []) {
      if (event.sessionId === session.sessionId) {
        this.send(socket, { type: 'game.event', event });
      }
    }
    return true;
  }

  clearGameSession(gameId) {
    const sessionId = this.activeGameSessions.get(gameId)?.sessionId;
    this.activeGameSessions.delete(gameId);
    this.activeSceneStates.delete(gameId);
    this.gameAuthorities.delete(gameId);
    this.gameSessionParticipants.delete(gameId);
    this.gameSessionMembers.delete(gameId);
    this.gameSessionSequences.delete(gameId);
    this.sceneEventLogs.delete(gameId);
    if (sessionId) this.clearScenePoses(gameId, sessionId);
  }

  clearScenePoses(gameId, sessionId, petId = null) {
    for (const [candidatePetId, pose] of this.poses) {
      if (pose.sceneId !== gameId || pose.sessionId !== sessionId) continue;
      if (petId && candidatePetId !== petId) continue;
      this.poses.delete(candidatePetId);
      this.pendingPoses.delete(candidatePetId);
    }
  }

  migrateGameAuthority(gameId, previousAuthorityPetId) {
    const session = this.activeGameSessions.get(gameId);
    const participants = this.gameSessionParticipants.get(gameId);
    const members = this.gameSessionMembers.get(gameId);
    const previous = this.gameAuthorities.get(gameId);
    const nextPetId = participants?.values().next().value;
    const nextMember = nextPetId ? members?.get(nextPetId) : null;
    if (!session || !nextPetId || !nextMember || !previous) return false;
    const epoch = previous.epoch + 1;
    const authority = {
      petId: nextPetId,
      ownerId: nextMember.ownerId,
      epoch,
      latestTick: previous.latestTick,
      awaitingCheckpoint: true
    };
    this.gameAuthorities.set(gameId, authority);
    const canonicalSession = {
      ...session,
      payload: {
        ...session.payload,
        authorityPetId: nextPetId,
        authorityEpoch: epoch,
        participants: [...participants]
      }
    };
    this.activeGameSessions.set(gameId, canonicalSession);
    this.activeSceneStates.delete(gameId);
    this.sceneEventLogs.set(gameId, []);
    const event = {
      eventId: crypto.randomUUID(),
      gameId,
      sessionId: session.sessionId,
      actorPetId: nextPetId,
      actorOwnerId: nextMember.ownerId,
      seq: (this.gameSessionSequences.get(gameId)?.get(nextPetId) || 0) + 1,
      sentAt: Date.now(),
      kind: 'authority.change',
      payload: {
        authorityPetId: nextPetId,
        authorityEpoch: epoch,
        previousAuthorityPetId,
        sceneTick: authority.latestTick,
        participants: [...participants]
      }
    };
    this.broadcast({ type: 'game.event', event });
    return true;
  }

  hasMember(petId) {
    return [...this.clients].some((client) =>
      client.meta?.authenticated && client.meta.petId === petId
    );
  }

  memberCount() {
    return new Set(
      [...this.clients]
        .filter((client) => client.meta?.authenticated && client.meta.petId)
        .map((client) => client.meta.petId)
    ).size;
  }

  removeGameParticipant(petId) {
    for (const [gameId, participants] of this.gameSessionParticipants) {
      if (!participants.has(petId)) continue;
      participants.delete(petId);
      const member = this.gameSessionMembers.get(gameId)?.get(petId);
      this.gameSessionMembers.get(gameId)?.delete(petId);
      const previousSequence = this.gameSessionSequences.get(gameId)?.get(petId) || 0;
      this.gameSessionSequences.get(gameId)?.delete(petId);
      const session = this.activeGameSessions.get(gameId);
      if (session && member) {
        const sessionClosed = participants.size === 0;
        this.broadcast({
          type: 'game.event',
          event: {
            eventId: crypto.randomUUID(),
            gameId,
            sessionId: session.sessionId,
            actorPetId: petId,
            actorOwnerId: member.ownerId,
            seq: previousSequence + 1,
            sentAt: Date.now(),
            kind: 'session.end',
            payload: {
              reason: 'disconnected',
              ...(sessionClosed ? { sessionClosed: true } : {})
            }
          }
        });
      }
      if (participants.size === 0) {
        this.clearGameSession(gameId);
      } else if (this.gameAuthorities.get(gameId)?.petId === petId) {
        this.migrateGameAuthority(gameId, petId);
      }
    }
  }

  acceptGameEventSequence(event) {
    const sequences = this.gameSessionSequences.get(event.gameId);
    if (!sequences) return false;
    const sequence = Number(event.seq);
    const previous = sequences.get(event.actorPetId) || 0;
    if (sequence <= previous) return false;
    sequences.set(event.actorPetId, sequence);
    return true;
  }

  hasUser(userId) {
    return [...this.clients].some((socket) =>
      isOpen(socket) &&
      socket.meta.authenticated &&
      socket.meta.userId === userId
    );
  }

  disconnectUser(userId, reason = 'user-disconnect') {
    let disconnected = 0;
    for (const socket of this.clients) {
      if (!isOpen(socket) ||
          !socket.meta.authenticated ||
          socket.meta.userId !== userId) continue;
      socket.close(1000, reason);
      disconnected += 1;
    }
    return disconnected;
  }

  disconnectAllExcept(userId, reason = 'user-disconnect') {
    let disconnected = 0;
    for (const socket of this.clients) {
      if (!isOpen(socket) ||
          !socket.meta.authenticated ||
          socket.meta.userId === userId) continue;
      socket.close(1000, reason);
      disconnected += 1;
    }
    return disconnected;
  }

  countClientsExcept(userId) {
    return [...this.clients].filter((socket) =>
      isOpen(socket) &&
      socket.meta.authenticated &&
      socket.meta.userId !== userId
    ).length;
  }

  broadcast(message, except = null, options = {}) {
    let encoded;
    try {
      encoded = JSON.stringify(message);
    } catch {
      return 0;
    }
    let sent = 0;
    for (const socket of this.clients) {
      if (socket === except || !socket.meta?.authenticated) continue;
      if (this.sendSerialized(socket, encoded, options)) sent += 1;
    }
    return sent;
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
    const now = Date.now();
    if (droppable && Number(socket.bufferedAmount || 0) > this.socketHighWaterMarkBytes) {
      this.performance.backpressureDrops += 1;
      if (socket.meta) socket.meta.backpressureSince ||= now;
      if (socket.meta?.backpressureSince &&
          now - socket.meta.backpressureSince >= this.socketBackpressureTimeoutMs) {
        socket.terminate?.();
      }
      return false;
    }
    if (socket.meta) socket.meta.backpressureSince = null;
    try {
      socket.send(encoded);
      this.performance.sentMessages += 1;
      this.performance.sentBytes += Buffer.byteLength(encoded);
      return true;
    } catch {
      return false;
    }
  }

  performanceSnapshot() {
    return { ...this.performance };
  }
}

module.exports = { PetRelayServer };
