export type ConnectionState = 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED' | 'UNKNOWN';

export interface NetworkPeer {
  userId: string;
  petId: string;
  displayName: string;
  address: string;
  port: number;
  url: string;
  protocolVersion: number;
  compatible: boolean;
  connected: boolean;
}

export interface NetworkStatus {
  lanDiscoveryEnabled: boolean;
  identity: {
    userId: string;
    petId: string;
    displayName: string;
    protocolVersion: number;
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
    networkMode: 'lan' | 'petnet';
    reconnecting: boolean;
  }>;
  remotePetCount: number;
}

export interface PetnetRoomConnection {
  serverUrl: string;
  roomServerUrl: string;
  roomId: string;
  ownerToken?: string;
  hasPassword: boolean;
  websocketUrl: string;
}

export interface PetnetRoomRequest {
  password?: string;
}

export interface PetnetJoinRequest extends PetnetRoomRequest {
  roomId: string;
}

export interface RoomInvite {
  roomId: string;
}

export interface RecentPetnetRoom {
  roomId: string;
  hasPassword: boolean;
  connectedAt: string;
}

export interface PetnetRemovePasswordRequest {
  roomId: string;
  ownerToken: string;
}

export interface DesktopUpdateStatus {
  available: boolean;
  latestVersion: string | null;
  installing: boolean;
  phase: 'available' | 'downloading' | 'verifying' | 'ready' | 'launching' | null;
  percent: number | null;
}

export interface AppSettings {
  avoidSystemBars: boolean;
}

export type PetKind = 'built-in' | 'installed' | 'external';

export interface PetEllipseColliderPreview {
  type: 'ellipse';
  radiusX: number;
  radiusY: number;
  offsetX: number;
  offsetY: number;
}

export interface PetPolygonColliderPreview {
  type: 'polygon';
  points: Array<{ x: number; y: number }>;
}

export type PetColliderPreview = PetEllipseColliderPreview | PetPolygonColliderPreview;

export interface PetAnimationPreview {
  name: string;
  row: number;
  frames: number[];
  fps: number;
  playback: 'loop' | 'once' | 'once-hold';
  flipX: boolean;
  dataUrl?: string;
  frameDataUrls?: string[];
  collisionShapes?: Record<string, PetColliderPreview>;
  collisionTrack?: Array<{ time: number; shape?: string; enabled?: boolean }>;
}

export interface SpritePreviewFrame {
  dataUrl: string;
  frameIndex: number;
  column: number;
  row: number;
  columns: number;
  rows: number;
  flipX: boolean;
  collider: null | ({
    type: 'ellipse';
    centerX: number;
    centerY: number;
    radiusX: number;
    radiusY: number;
  } | {
    type: 'polygon';
    points: Array<{ x: number; y: number }>;
  });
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
  previewAnimation: PetAnimationPreview;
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
  confirmDesktopUpdate?: boolean;
}
