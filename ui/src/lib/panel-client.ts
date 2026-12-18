import type {
  AppSettings,
  NetworkStatus,
  PetEntry,
  PetKind,
  PetnetJoinRequest,
  PetnetRemovePasswordRequest,
  PetnetRoomConnection,
  PetnetRoomRequest,
  RecentPetnetRoom,
  Result,
  RoomInvite
} from '../types';

type InvokeResult = {
  ok: boolean;
  value?: unknown;
  error?: string;
};

export type PanelId = 'petnet' | 'lan' | 'pet' | 'pets' | 'settings';

function channel() {
  const client = window.pethopClient;
  if (!client) throw new Error('客户端通道尚未就绪');
  return client;
}

async function invoke(method: string, payload?: unknown): Promise<InvokeResult> {
  return channel().invoke(method, payload);
}

function on(topic: string, callback: (payload: any) => void): () => void {
  return channel().on(topic, callback);
}

function asResult<T = unknown>(result: InvokeResult): Result<T> {
  if (!result.ok) return { ok: false, error: result.error || '操作失败' };
  if (!isRecord(result.value)) return { ok: true, value: result.value as T };
  const base = result.value as Record<string, unknown>;
  const value = Object.prototype.hasOwnProperty.call(base, 'value')
    ? base.value as T
    : result.value as T;
  return { ...base, ok: true, value };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function action<T = unknown>(method: string, payload: unknown = {}): Promise<Result<T>> {
  return asResult<T>(await invoke(method, payload));
}

/**
 * Typed adapter for HUD panels. Every call goes through the unified
 * pethopClient channel; panels never touch Electron IPC directly.
 */
export const panelClient = {
  async getVersion(): Promise<string> {
    const snapshot = await channel().snapshot();
    return typeof snapshot?.version === 'string' ? snapshot.version : '';
  },

  async getAppSettings(): Promise<AppSettings> {
    const result = await invoke('settings.get');
    return result.ok && isRecord(result.value)
      ? result.value as unknown as AppSettings
      : { avoidSystemBars: false };
  },

  async setAvoidSystemBars(enabled: boolean): Promise<Result<AppSettings>> {
    return action<AppSettings>('settings.setAvoidSystemBars', { enabled });
  },

  async getNetworkStatus(): Promise<NetworkStatus | null> {
    const result = await invoke('network.getStatus');
    return result.ok && isRecord(result.value) ? result.value as unknown as NetworkStatus : null;
  },

  onNetworkStatus(callback: (status: NetworkStatus) => void): () => void {
    return on('network.status', callback);
  },

  async setLanDiscoveryEnabled(enabled: boolean): Promise<Result> {
    return action('network.setLanDiscoveryEnabled', { enabled });
  },

  async setDisplayName(value: string): Promise<Result> {
    return action('network.setDisplayName', { value });
  },

  async connectLanPeer(userId: string): Promise<Result> {
    return action('network.connectLanPeer', { userId });
  },

  async disconnectLanPeer(userId: string): Promise<Result> {
    return action('network.disconnectLanPeer', { userId });
  },

  async connectLanUrl(value: string): Promise<Result> {
    return action('network.connectLanUrl', { value });
  },

  async disconnectLanUrl(value: string): Promise<Result> {
    return action('network.disconnectLanUrl', { value });
  },

  async connectPetnetUrl(value: string): Promise<Result<RecentPetnetRoom>> {
    return action<RecentPetnetRoom>('network.connectPetnetUrl', { value });
  },

  async getRecentPetnetRoom(): Promise<RecentPetnetRoom | null> {
    const result = await invoke('network.getRecentRoom');
    return result.ok && isRecord(result.value) ? result.value as unknown as RecentPetnetRoom : null;
  },

  async rejoinRecentPetnetRoom(): Promise<Result<PetnetRoomConnection>> {
    return action<PetnetRoomConnection>('network.rejoinRecentRoom');
  },

  async disconnectPetnet(): Promise<Result> {
    return action('network.disconnectPetnet');
  },

  async createPetnetRoom(options: PetnetRoomRequest): Promise<Result<PetnetRoomConnection>> {
    return action<PetnetRoomConnection>('network.createRoom', options);
  },

  async joinPetnetRoom(options: PetnetJoinRequest): Promise<Result<PetnetRoomConnection>> {
    return action<PetnetRoomConnection>('network.joinRoom', options);
  },

  async copyRoomInvite(roomId: string): Promise<Result> {
    return action('network.copyRoomInvite', { roomId });
  },

  async consumeRoomInvite(): Promise<RoomInvite | null> {
    const result = await invoke('network.consumeRoomInvite');
    if (!result.ok || !isRecord(result.value)) return null;
    return result.value as unknown as RoomInvite;
  },

  onRoomInvite(callback: () => void): () => void {
    return on('network.room-invite', callback);
  },

  async removePetnetRoomPassword(
    options: PetnetRemovePasswordRequest
  ): Promise<Result<{ ok: boolean; roomId: string; hasPassword: boolean }>> {
    return action('network.removeRoomPassword', options);
  },

  async listPets(): Promise<PetEntry[]> {
    const result = await invoke('pets.list');
    return result.ok && Array.isArray(result.value) ? result.value as PetEntry[] : [];
  },

  onPetsChanged(callback: (pets: PetEntry[]) => void): () => void {
    return on('pets.changed', callback);
  },

  async importPet(): Promise<Result> {
    return action('pets.import');
  },

  async importPetFile(file: File): Promise<Result> {
    try {
      const filePath = channel().pathForFile(file);
      return await action('pets.importFile', { path: filePath });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  },

  async activatePet(kind: PetKind, id: string): Promise<Result> {
    return action('pet.activate', { kind, id });
  },

  async removePet(id: string): Promise<Result> {
    return action('pet.remove', { id });
  }
};

export default panelClient;
