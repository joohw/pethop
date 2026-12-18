import type {
  AppSettings,
  ClientState,
  Commands,
  CommandArgs,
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

export type { PanelId } from '../types';

const client = window.petClient;

async function action<K extends keyof Commands>(
  method: K, ...args: CommandArgs<K>
) {
  const result = await client.invoke(method, ...args);
  if (!result.ok) return result;
  return { ...result.value, ok: true as const, value: result.value };
}

/**
 * Typed adapter for HUD panels. Every call goes through the unified
 * client SDK; panels never touch Electron IPC directly.
 */
export const panelClient = {
  watchState(callback: (state: ClientState) => void) {
    let active = true;
    const unsubscribe = client.subscribe(callback);
    void client.snapshot().then(state => {
      if (active) callback(state);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  },

  selectDisplay: (id: number) => client.invoke('display.activate', { id }),
  leaveRoom: () => client.invoke('network.leave'),
  quit: () => client.invoke('app.quit'),

  async getAppSettings(): Promise<AppSettings> {
    const result = await client.invoke('settings.get');
    return result.ok
      ? result.value
      : { avoidSystemBars: false };
  },

  async setAvoidSystemBars(enabled: boolean): Promise<Result<AppSettings>> {
    return action('settings.setAvoidSystemBars', { enabled });
  },

  async getNetworkStatus(): Promise<NetworkStatus | null> {
    const result = await client.invoke('network.getStatus');
    return result.ok ? result.value : null;
  },

  onNetworkStatus(callback: (status: NetworkStatus) => void): () => void {
    return client.on('network.status', callback);
  },

  async setLanDiscoveryEnabled(enabled: boolean) {
    return action('network.setLanDiscoveryEnabled', { enabled });
  },

  async setDisplayName(value: string) {
    return action('network.setDisplayName', { value });
  },

  async connectLanPeer(userId: string) {
    return action('network.connectLanPeer', { userId });
  },

  async disconnectLanPeer(userId: string) {
    return action('network.disconnectLanPeer', { userId });
  },

  async connectLanUrl(value: string) {
    return action('network.connectLanUrl', { value });
  },

  async disconnectLanUrl(value: string) {
    return action('network.disconnectLanUrl', { value });
  },

  async connectPetnetUrl(value: string): Promise<Result<RecentPetnetRoom>> {
    const reply = await client.invoke('network.connectPetnetUrl', { value });
    return reply.ok ? { ok: true, ...reply.value } : reply;
  },

  async getRecentPetnetRoom(): Promise<RecentPetnetRoom | null> {
    const result = await client.invoke('network.getRecentRoom');
    return result.ok ? result.value : null;
  },

  async rejoinRecentPetnetRoom(): Promise<Result<PetnetRoomConnection>> {
    return action('network.rejoinRecentRoom');
  },

  async disconnectPetnet() {
    return action('network.disconnectPetnet');
  },

  async createPetnetRoom(options: PetnetRoomRequest): Promise<Result<PetnetRoomConnection>> {
    return action('network.createRoom', options);
  },

  async joinPetnetRoom(options: PetnetJoinRequest): Promise<Result<PetnetRoomConnection>> {
    return action('network.joinRoom', options);
  },

  async copyRoomInvite(roomId: string) {
    return action('network.copyRoomInvite', { roomId });
  },

  async consumeRoomInvite(): Promise<RoomInvite | null> {
    const result = await client.invoke('network.consumeRoomInvite');
    return result.ok ? result.value : null;
  },

  onRoomInvite(callback: () => void): () => void {
    return client.on('network.room-invite', callback);
  },

  async removePetnetRoomPassword(
    options: PetnetRemovePasswordRequest
  ): Promise<Result<{ ok: boolean; roomId: string; hasPassword: boolean }>> {
    return action('network.removeRoomPassword', options);
  },

  async listPets(): Promise<PetEntry[]> {
    const result = await client.invoke('pets.list');
    return result.ok ? result.value : [];
  },

  onPetsChanged(callback: (pets: PetEntry[]) => void): () => void {
    return client.on('pets.changed', callback);
  },

  async importPet() {
    return action('pets.import');
  },

  async importPetFile(file: File) {
    try {
      const filePath = client.pathForFile(file);
      return await action('pets.importFile', { path: filePath });
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  },

  async activatePet(kind: PetKind, id: string) {
    return action('pet.activate', { kind, id });
  },

  async removePet(id: string) {
    return action('pet.remove', { id });
  }
};
