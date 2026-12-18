import type {
  AppSettings,
  DesktopUpdateStatus,
  NavigatePayload,
  NetworkStatus,
  PetnetJoinRequest,
  PetnetRemovePasswordRequest,
  PetnetRoomConnection,
  PetnetRoomRequest,
  RecentPetnetRoom,
  PetAnimationPreview,
  PetEntry,
  PetKind,
  RoomInvite,
  Result,
  SpritePreviewFrame
} from './types';

declare global {
  interface Window {
    PetAnimation: {
      DEBUG_SPRITE_COLORS: Readonly<{
        grid: string;
        anchor: string;
        collider: string;
        colliderFill: string;
      }>;
      previewFrameFromAnimation(
        animation: PetAnimationPreview,
        sprite: PetEntry['sprite'],
        elapsed?: number,
        options?: { fallbackDataUrl?: string; showCollider?: boolean }
      ): SpritePreviewFrame;
    };
    pethopAdmin: {
      getVersion(): Promise<string>;
      getAppSettings(): Promise<AppSettings>;
      setAvoidSystemBars(enabled: boolean): Promise<Result<AppSettings>>;
      getDesktopUpdateStatus(): Promise<DesktopUpdateStatus>;
      installDesktopUpdate(): Promise<Result>;
      onDesktopUpdateStatus(callback: (status: DesktopUpdateStatus) => void): () => void;
      getNetworkStatus(): Promise<NetworkStatus>;
      setLanDiscoveryEnabled(enabled: boolean): Promise<Result>;
      setDisplayName(value: string): Promise<Result>;
      connectLanPeer(userId: string): Promise<Result>;
      disconnectLanPeer(userId: string): Promise<Result>;
      connectLanUrl(value: string): Promise<Result>;
      disconnectLanUrl(value: string): Promise<Result>;
      connectPetnetUrl(value: string): Promise<Result<RecentPetnetRoom>>;
      getRecentPetnetRoom(): Promise<RecentPetnetRoom | null>;
      rejoinRecentPetnetRoom(): Promise<Result<PetnetRoomConnection>>;
      disconnectPetnet(): Promise<Result>;
      createPetnetRoom(options: PetnetRoomRequest): Promise<Result<PetnetRoomConnection>>;
      joinPetnetRoom(options: PetnetJoinRequest): Promise<Result<PetnetRoomConnection>>;
      copyRoomInvite(roomId: string): Promise<Result>;
      consumeRoomInvite(): Promise<RoomInvite | null>;
      onRoomInvite(callback: () => void): () => void;
      removePetnetRoomPassword(
        options: PetnetRemovePasswordRequest
      ): Promise<Result<{ ok: boolean; roomId: string; hasPassword: boolean }>>;
      onNetworkStatus(callback: (status: NetworkStatus) => void): () => void;
      onNavigate(callback: (payload: NavigatePayload) => void): () => void;
      listPets(): Promise<PetEntry[]>;
      importPet(): Promise<Result>;
      importPetFile(file: File): Promise<Result>;
      activatePet(kind: PetKind, id: string): Promise<Result>;
      removePet(id: string): Promise<Result>;
      onPetsChanged(callback: (pets: PetEntry[]) => void): () => void;
    };
  }
}

export {};
