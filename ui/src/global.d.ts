import type {
  DesktopUpdateStatus,
  NavigatePayload,
  NetworkStatus,
  PetnetSettings,
  PetnetJoinRequest,
  PetnetRemovePasswordRequest,
  PetnetRoomConnection,
  PetnetRoomRequest,
  PetEntry,
  PetKind,
  Result
} from './types';

declare global {
  interface Window {
    pethopAdmin: {
      getVersion(): Promise<string>;
      getDesktopUpdateStatus(): Promise<DesktopUpdateStatus>;
      installDesktopUpdate(): Promise<Result>;
      onDesktopUpdateStatus(callback: (status: DesktopUpdateStatus) => void): () => void;
      getNetworkStatus(): Promise<NetworkStatus>;
      setLanDiscoveryEnabled(enabled: boolean): Promise<Result>;
      setDisplayName(value: string): Promise<Result>;
      connectLanPeer(userId: string): Promise<Result>;
      disconnectLanPeer(userId: string): Promise<Result>;
      connectPetnetUrl(value: string): Promise<Result>;
      disconnectPetnet(): Promise<Result>;
      getPetnetSettings(): Promise<PetnetSettings>;
      setPetnetServerUrl(value: string): Promise<Result<PetnetSettings>>;
      createPetnetRoom(options: PetnetRoomRequest): Promise<Result<PetnetRoomConnection>>;
      joinPetnetRoom(options: PetnetJoinRequest): Promise<Result<PetnetRoomConnection>>;
      removePetnetRoomPassword(
        options: PetnetRemovePasswordRequest
      ): Promise<Result<{ ok: boolean; roomId: string; hasPassword: boolean }>>;
      onNetworkStatus(callback: (status: NetworkStatus) => void): () => void;
      onNavigate(callback: (payload: NavigatePayload) => void): () => void;
      listPets(): Promise<PetEntry[]>;
      importPet(): Promise<Result>;
      activatePet(kind: PetKind, id: string): Promise<Result>;
      removePet(id: string): Promise<Result>;
      onPetsChanged(callback: (pets: PetEntry[]) => void): () => void;
    };
  }
}

export {};
