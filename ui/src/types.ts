export type ConnectionState = 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED' | 'UNKNOWN';

export interface NetworkPeer {
  userId: string;
  petId: string;
  displayName: string;
  address: string;
  port: number;
  url: string;
  connected: boolean;
}

export interface NetworkStatus {
  enabled: boolean;
  identity: {
    userId: string;
    petId: string;
    displayName: string;
  };
  server: {
    running: boolean;
    port: number | null;
    addresses: string[];
    error: string | null;
  };
  discovery: {
    running: boolean;
    port: number | null;
    error: string | null;
    peers: NetworkPeer[];
  };
  outbound: Array<{
    url: string;
    state: ConnectionState;
    error: string | null;
    peerUserId: string | null;
    manual: boolean;
  }>;
  remotePetCount: number;
}

export interface DesktopUpdateStatus {
  available: boolean;
  latestVersion: string | null;
  installing: boolean;
}

export type PetKind = 'built-in' | 'installed' | 'external';

export interface PetAnimationPreview {
  name: string;
  row: number;
  frames: number[];
  fps: number;
  flipX: boolean;
}

export interface PetEntry {
  key: string;
  id: string;
  name: string;
  kind: PetKind;
  selected: boolean;
  removable: boolean;
  formatVersion: number;
  defaultAnimation: string;
  animations: string[];
  hash: string;
  previewDataUrl: string;
  previewAnimation: {
    row: number;
    frames: number[];
    fps: number;
    flipX: boolean;
  };
  animationPreviews: PetAnimationPreview[];
  sprite: {
    cellWidth: number;
    cellHeight: number;
    columns: number;
    rows: number;
  };
}

export interface Result<T = undefined> {
  ok: boolean;
  error?: string;
  status?: NetworkStatus;
  pets?: PetEntry[];
  pet?: PetEntry;
  url?: string;
  displayName?: string;
  value?: T;
  canceled?: boolean;
}

export interface NavigatePayload {
  route: string;
  focusDisplayName?: boolean;
}
