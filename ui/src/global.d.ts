import type {
  DesktopUpdateStatus,
  NavigatePayload,
  NetworkStatus,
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
      setNetworkEnabled(enabled: boolean): Promise<Result>;
      setDisplayName(value: string): Promise<Result>;
      connectPeer(userId: string): Promise<Result>;
      disconnectPeer(userId: string): Promise<Result>;
      connectUrl(value: string): Promise<Result>;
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
