import {
  MAX_SCENE_EVENT_LOG,
  normalizeDisplayName,
  parseWireMessage,
  stripAsset,
  validAsset,
  validCdnAsset,
  validGameEvent,
  validHelloIdentity,
  validInteraction,
  validPet,
  validPose,
  wireByteLength
} from './protocol.mjs';

const MAX_MANAGED_ASSET_BYTES = 68 * 1024;
const MAX_PERSISTED_PET_STATE_BYTES = 8 * 1024;
const MAX_ACTIVE_GAME_SESSIONS = 2;
const MAX_SCENE_EVENT_LOG_BYTES_PER_GAME = 96 * 1024;
const GAME_EVENTS_REQUIRING_IMMEDIATE_PERSISTENCE = new Set([
  'session.start',
  'session.join',
  'session.end',
  'checkpoint'
]);

function serializedBytes(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Infinity;
  }
}

export function validManagedAsset(asset) {
  return validAsset(asset) && validCdnAsset(asset) &&
    serializedBytes(asset) <= MAX_MANAGED_ASSET_BYTES;
}

function canonicalManagedAsset(asset) {
  return {
    hash: asset.hash,
    mimeType: asset.mimeType,
    assetId: asset.assetId,
    ...(asset.profile ? { profile: asset.profile } : {})
  };
}

function canonicalInteraction(event) {
  return {
    eventId: event.eventId,
    action: event.action,
    targetPetId: event.targetPetId,
    actorPetId: event.actorPetId,
    actorOwnerId: event.actorOwnerId,
    ...(Number.isFinite(Number(event.sentAt)) ? { sentAt: Number(event.sentAt) } : {}),
    ...(['grab', 'slingshot'].includes(event.action)
      ? {
          grabId: event.grabId,
          phase: event.phase,
          space: { u: Number(event.space.u), v: Number(event.space.v) }
        }
      : {})
  };
}

function mapFrom(value, mapValue = (item) => item) {
  return new Map(Array.isArray(value)
    ? value.map(([key, item]) => [key, mapValue(item)])
    : []);
}

function setFrom(value) {
  return new Set(Array.isArray(value) ? value : []);
}

function emptyPerformance() {
  return {
    receivedMessages: 0,
    receivedBytes: 0,
    sentMessages: 0,
    sentBytes: 0,
    coalescedStateUpdates: 0,
    backpressureDrops: 0,
    stateFlushes: 0
  };
}

export class RelayRoomCore {
  constructor(saved = null) {
    const state = saved && saved.v === 1 ? saved : {};
    this.pets = mapFrom(state.pets);
    this.poses = mapFrom(state.poses);
    this.assets = mapFrom(state.assets);
    this.activeGameSessions = mapFrom(state.activeGameSessions);
    this.activeSceneStates = mapFrom(state.activeSceneStates);
    this.gameAuthorities = mapFrom(state.gameAuthorities);
    this.gameSessionMembers = mapFrom(
      state.gameSessionMembers,
      (members) => mapFrom(members)
    );
    this.sceneEventLogs = mapFrom(state.sceneEventLogs);
    this.gameSessionParticipants = mapFrom(
      state.gameSessionParticipants,
      (participants) => setFrom(participants)
    );
    this.gameSessionSequences = mapFrom(
      state.gameSessionSequences,
      (sequences) => mapFrom(sequences)
    );
    this.pendingSnapshots = new Map();
    for (const [petId, marker] of Array.isArray(state.pendingSnapshots)
      ? state.pendingSnapshots
      : []) {
      const pet = this.pets.get(petId);
      if (!pet) continue;
      this.pendingSnapshots.set(petId, {
        message: {
          type: 'pet.snapshot',
          pet: marker?.includeAsset ? this.withAsset(pet) : pet
        },
        exceptConnectionId: marker?.exceptConnectionId || null
      });
    }
    this.pendingPoses = new Map();
    for (const [petId, marker] of Array.isArray(state.pendingPoses)
      ? state.pendingPoses
      : []) {
      const pose = this.poses.get(petId);
      if (!pose) continue;
      this.pendingPoses.set(petId, {
        message: {
          type: 'pet.pose',
          pose: marker?.includeAsset ? this.withAsset(pose) : pose
        },
        exceptConnectionId: marker?.exceptConnectionId || null
      });
    }
    this.stateFrameSequence = Number.isSafeInteger(state.stateFrameSequence) &&
      state.stateFrameSequence >= 0
      ? state.stateFrameSequence
      : 0;
    this.performance = {
      ...emptyPerformance(),
      ...(state.performance && typeof state.performance === 'object'
        ? state.performance
        : {})
    };
  }

  serialize() {
    return {
      v: 1,
      pets: [...this.pets],
      poses: [...this.poses],
      activeGameSessions: [...this.activeGameSessions],
      activeSceneStates: [...this.activeSceneStates],
      gameAuthorities: [...this.gameAuthorities],
      gameSessionMembers: [...this.gameSessionMembers]
        .map(([key, members]) => [key, [...members]]),
      sceneEventLogs: [...this.sceneEventLogs],
      gameSessionParticipants: [...this.gameSessionParticipants]
        .map(([key, participants]) => [key, [...participants]]),
      gameSessionSequences: [...this.gameSessionSequences]
        .map(([key, sequences]) => [key, [...sequences]]),
      pendingSnapshots: [...this.pendingSnapshots].map(([petId, entry]) => [petId, {
        exceptConnectionId: entry.exceptConnectionId,
        includeAsset: Boolean(entry.message?.pet?.asset)
      }]),
      pendingPoses: [...this.pendingPoses].map(([petId, entry]) => [petId, {
        exceptConnectionId: entry.exceptConnectionId,
        includeAsset: Boolean(entry.message?.pose?.asset)
      }]),
      stateFrameSequence: this.stateFrameSequence
    };
  }

  serializeAssets() {
    return [...this.assets];
  }

  hasPendingState() {
    return this.pendingSnapshots.size > 0 || this.pendingPoses.size > 0;
  }

  handleMessage(connection, raw, io, parsedMessage = undefined) {
    this.performance.receivedMessages += 1;
    this.performance.receivedBytes += wireByteLength(raw);
    const message = parsedMessage === undefined ? parseWireMessage(raw) : parsedMessage;
    if (!message) return { dirty: false, needsFlush: false };
    if (message.type === 'hello') return this.acceptHello(connection, message, io);
    if (!connection.meta.authenticated) return { dirty: false, needsFlush: false };

    if (message.type === 'pet.snapshot') {
      return this.acceptSnapshot(connection, message.pet, io);
    }
    if (message.type === 'pet.pose') {
      return this.acceptPose(connection, message.pose, io);
    }
    if (message.type === 'pet.interaction') {
      const event = message.event;
      if (!validInteraction(event) ||
          event.actorOwnerId !== connection.meta.userId ||
          event.actorPetId !== connection.meta.petId) {
        return { dirty: false, needsFlush: false };
      }
      io.broadcast({ type: 'pet.interaction', event: canonicalInteraction(event) },
        connection.meta.connectionId);
      return { dirty: false, needsFlush: false, accepted: true };
    }
    if (message.type === 'game.event') {
      const event = message.event;
      if (!validGameEvent(event) ||
          event.actorOwnerId !== connection.meta.userId ||
          event.actorPetId !== connection.meta.petId) {
        return { dirty: false, needsFlush: false };
      }
      const accepted = this.routeGameEvent(event, io, {
        exceptConnectionId: connection.meta.connectionId,
        conflictConnection: connection
      });
      return {
        dirty: accepted,
        needsFlush: false,
        persistNow: accepted &&
          GAME_EVENTS_REQUIRING_IMMEDIATE_PERSISTENCE.has(event.kind),
        accepted
      };
    }
    return { dirty: false, needsFlush: false };
  }

  acceptHello(connection, message, io) {
    if (connection.meta.authenticated ||
        !validHelloIdentity(message)) {
      io.close(connection, 1008, 'invalid-hello');
      return { dirty: false, needsFlush: false };
    }
    if (!this.hasMember(message.petId, io.connections()) &&
        this.memberCount(io.connections()) >= io.maxMembers) {
      io.close(connection, 1008, 'room-full');
      return { dirty: false, needsFlush: false };
    }
    connection.meta = {
      ...connection.meta,
      authenticated: true,
      userId: message.userId,
      petId: message.petId,
      displayName: normalizeDisplayName(message.displayName)
    };
    io.persistMeta(connection);
    for (const candidate of io.connections()) {
      if (candidate.meta.authenticated &&
          candidate.meta.petId === message.petId &&
          candidate.meta.connectionId !== connection.meta.connectionId) {
        io.close(candidate, 1008, 'connection-replaced');
      }
    }
    const incomingAsset = validManagedAsset(message.asset)
      ? canonicalManagedAsset(message.asset)
      : null;
    const previousAsset = this.assets.get(message.petId);
    const assetChanged = incomingAsset && incomingAsset.hash !== previousAsset?.hash;
    if (assetChanged) {
      this.assets.set(message.petId, incomingAsset);
    }
    for (const pet of this.pets.values()) {
      io.send(connection, { type: 'pet.snapshot', pet: this.withAsset(pet) });
    }
    for (const pose of this.poses.values()) {
      io.send(connection, {
        type: 'pet.pose',
        pose: this.pets.has(pose.petId) ? pose : this.withAsset(pose)
      });
    }
    for (const event of this.activeGameSessions.values()) {
      io.send(connection, { type: 'game.event', event });
    }
    for (const event of this.activeSceneStates.values()) {
      io.send(connection, { type: 'game.event', event });
    }
    for (const events of this.sceneEventLogs.values()) {
      for (const event of events) io.send(connection, { type: 'game.event', event });
    }
    return {
      dirty: assetChanged,
      assetsDirty: assetChanged,
      needsFlush: false,
      accepted: true
    };
  }

  acceptSnapshot(connection, pet, io) {
    if (!validPet(pet) ||
        serializedBytes(stripAsset(pet)) > MAX_PERSISTED_PET_STATE_BYTES ||
        pet.ownerId !== connection.meta.userId ||
        pet.petId !== connection.meta.petId) {
      return { dirty: false, needsFlush: false };
    }
    const displayName = normalizeDisplayName(
      pet.displayName,
      connection.meta.displayName
    );
    if (displayName !== connection.meta.displayName) {
      connection.meta.displayName = displayName;
      io.persistMeta(connection);
    }
    const previous = this.pets.get(pet.petId);
    const incomingAsset = validManagedAsset(pet.asset)
      ? canonicalManagedAsset(pet.asset)
      : null;
    const previousAsset = this.assets.get(pet.petId);
    const assetChanged = incomingAsset && incomingAsset.hash !== previousAsset?.hash;
    const stateAdvanced = !previous || Number(pet.seq) > Number(previous.seq);
    if (!stateAdvanced && !assetChanged) return { dirty: false, needsFlush: false };
    if (incomingAsset) this.assets.set(pet.petId, incomingAsset);
    const acceptedState = stateAdvanced
      ? {
          ...stripAsset(pet),
          displayName,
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
      exceptConnectionId: connection.meta.connectionId
    });
    return {
      dirty: true,
      assetsDirty: Boolean(assetChanged),
      needsFlush: true,
      accepted: true
    };
  }

  acceptPose(connection, pose, io) {
    if (!validPose(pose) ||
        serializedBytes(stripAsset(pose)) > MAX_PERSISTED_PET_STATE_BYTES ||
        pose.ownerId !== connection.meta.userId ||
        pose.petId !== connection.meta.petId) {
      return { dirty: false, needsFlush: false };
    }
    const displayName = normalizeDisplayName(
      pose.displayName,
      connection.meta.displayName
    );
    if (displayName !== connection.meta.displayName) {
      connection.meta.displayName = displayName;
      io.persistMeta(connection);
    }
    const previous = this.poses.get(pose.petId);
    if (previous && Number(pose.seq) <= Number(previous.seq)) {
      return { dirty: false, needsFlush: false };
    }
    const accepted = {
      ...stripAsset(pose),
      displayName,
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
      exceptConnectionId: connection.meta.connectionId
    });
    return { dirty: true, needsFlush: true, accepted: true };
  }

  flushPendingState(io) {
    if (!this.hasPendingState()) return 0;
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
        io.broadcast(entry.message, entry.exceptConnectionId);
      } else if (entry.message.pet) {
        snapshots.push(entry.message.pet);
      } else if (entry.message.pose) {
        poses.push(entry.message.pose);
      }
    }
    if (snapshots.length > 0 || poses.length > 0) {
      io.broadcast({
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

  routeGameEvent(event, io, {
    exceptConnectionId = null,
    conflictConnection = null
  } = {}) {
    const active = this.activeGameSessions.get(event.gameId) || null;
    if (active?.eventId === event.eventId) return false;
    if (event.kind === 'session.start') {
      if (active) {
        if (conflictConnection) this.sendSceneRecovery(conflictConnection, event.gameId, io);
        return false;
      }
      if (this.activeGameSessions.size >= MAX_ACTIVE_GAME_SESSIONS) return false;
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
        { ownerId: event.actorOwnerId, joinedAt: io.now() }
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
      io.broadcast({ type: 'game.event', event: canonical }, exceptConnectionId);
      return true;
    }

    if (!active || active.sessionId !== event.sessionId) {
      if (event.kind === 'session.join' && conflictConnection && active) {
        this.sendSceneRecovery(conflictConnection, event.gameId, io);
      }
      return false;
    }

    if (event.kind === 'session.join') {
      if (!this.acceptGameEventSequence(event)) return false;
      this.gameSessionParticipants.get(event.gameId)?.add(event.actorPetId);
      this.gameSessionMembers.get(event.gameId)?.set(event.actorPetId, {
        ownerId: event.actorOwnerId,
        joinedAt: io.now()
      });
      io.broadcast({ type: 'game.event', event }, exceptConnectionId);
      if (conflictConnection) {
        this.sendSceneRecovery(conflictConnection, event.gameId, io, {
          includeSession: false
        });
      }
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
            eventId: io.randomUUID(),
            payload: { ...event.payload, sessionClosed: true }
          }
        : event;
      io.broadcast({ type: 'game.event', event: outgoing }, exceptConnectionId);
      if (participants.size === 0 && conflictConnection) {
        io.send(conflictConnection, { type: 'game.event', event: outgoing });
      }
      if (participants.size === 0) {
        this.clearGameSession(event.gameId);
      } else if (this.gameAuthorities.get(event.gameId)?.petId === event.actorPetId) {
        this.migrateGameAuthority(event.gameId, event.actorPetId, io);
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
    io.broadcast({ type: 'game.event', event }, exceptConnectionId);
    return true;
  }

  gameEventTick(event) {
    return Number(event?.payload?.sceneTick ?? event?.payload?.targetTick ?? -1);
  }

  appendSceneEvent(gameId, event) {
    const log = this.sceneEventLogs.get(gameId) || [];
    log.push(event);
    let totalBytes = log.reduce((total, item) => total + serializedBytes(item), 0);
    while (log.length > MAX_SCENE_EVENT_LOG ||
        totalBytes > MAX_SCENE_EVENT_LOG_BYTES_PER_GAME) {
      const removed = log.shift();
      totalBytes -= serializedBytes(removed);
    }
    this.sceneEventLogs.set(gameId, log);
  }

  sendSceneRecovery(connection, gameId, io, { includeSession = true } = {}) {
    const session = this.activeGameSessions.get(gameId);
    if (!session) return false;
    if (includeSession) io.send(connection, { type: 'game.event', event: session });
    const checkpoint = this.activeSceneStates.get(gameId);
    if (checkpoint?.sessionId === session.sessionId) {
      io.send(connection, { type: 'game.event', event: checkpoint });
    }
    for (const event of this.sceneEventLogs.get(gameId) || []) {
      if (event.sessionId === session.sessionId) {
        io.send(connection, { type: 'game.event', event });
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

  migrateGameAuthority(gameId, previousAuthorityPetId, io) {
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
      eventId: io.randomUUID(),
      gameId,
      sessionId: session.sessionId,
      actorPetId: nextPetId,
      actorOwnerId: nextMember.ownerId,
      seq: (this.gameSessionSequences.get(gameId)?.get(nextPetId) || 0) + 1,
      sentAt: io.now(),
      kind: 'authority.change',
      payload: {
        authorityPetId: nextPetId,
        authorityEpoch: epoch,
        previousAuthorityPetId,
        sceneTick: authority.latestTick,
        participants: [...participants]
      }
    };
    io.broadcast({ type: 'game.event', event });
    return true;
  }

  hasMember(petId, connections) {
    return connections.some((connection) =>
      connection.meta?.authenticated && connection.meta.petId === petId
    );
  }

  memberCount(connections) {
    return new Set(
      connections
        .filter((connection) => connection.meta?.authenticated && connection.meta.petId)
        .map((connection) => connection.meta.petId)
    ).size;
  }

  removeConnection(connection, io) {
    if (!connection.meta.authenticated || !connection.meta.petId) return false;
    const petId = connection.meta.petId;
    const hasReplacement = io.connections().some((candidate) =>
      candidate.meta.connectionId !== connection.meta.connectionId &&
      candidate.meta.authenticated &&
      candidate.meta.petId === petId
    );
    if (hasReplacement) return false;
    this.pendingSnapshots.delete(petId);
    this.pendingPoses.delete(petId);
    this.pets.delete(petId);
    this.poses.delete(petId);
    this.assets.delete(petId);
    io.broadcast({ type: 'pet.remove', petId }, connection.meta.connectionId);
    this.removeGameParticipant(petId, io);
    return true;
  }

  removeGameParticipant(petId, io) {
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
        io.broadcast({
          type: 'game.event',
          event: {
            eventId: io.randomUUID(),
            gameId,
            sessionId: session.sessionId,
            actorPetId: petId,
            actorOwnerId: member.ownerId,
            seq: previousSequence + 1,
            sentAt: io.now(),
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
        this.migrateGameAuthority(gameId, petId, io);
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

  roomStatus(connections, maxMembers) {
    const memberCount = this.memberCount(connections);
    const assetsByHash = new Map();
    for (const asset of this.assets.values()) {
      if (validCdnAsset(asset)) assetsByHash.set(asset.hash, asset);
    }
    return {
      memberCount,
      maxMembers,
      full: memberCount >= maxMembers,
      assets: [...assetsByHash.values()]
    };
  }

  noteSent(encodedBytes) {
    this.performance.sentMessages += 1;
    this.performance.sentBytes += encodedBytes;
  }

  noteBackpressureDrop() {
    this.performance.backpressureDrops += 1;
  }
}
