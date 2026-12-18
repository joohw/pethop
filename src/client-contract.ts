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

export type PanelId = 'pet' | 'network' | 'settings';
type ToolState = { activeId: string; locked: boolean };
type PetList = { pets: PetEntry[] };
type Url = { url: string };
type Empty = Record<string, never>;

export interface ClientState {
  revision: number;
  version: string;
  identity: { petId: string; displayName: string };
  tools: ToolState & {
    items: Array<{ id: string; label: string; icon: string; instruction: string }>;
  };
  pets: {
    activeKey: string;
    items: Array<{ key: string; kind: PetKind; id: string; name: string; selected: boolean }>;
  };
  displays: {
    activeId: number | null;
    items: Array<{ id: number; label: string; detail: string; selected: boolean }>;
  };
  network: { connected: boolean; petnetConnected: boolean; remotePetCount: number };
  update: DesktopUpdateStatus;
}

export interface ClientEvents {
  'network.status': NetworkStatus;
  'network.room-invite': { available: boolean };
  'pets.changed': PetEntry[];
  'hud.open-panel': { panel: PanelId };
}

// Each tuple pairs the request payload with the successful wire response.
export interface Commands {
  'tools.activate': [{ toolId: string }, ToolState];
  'tools.cycle': [{ direction: number }, ToolState];
  'pet.activate': [{ kind: PetKind; id: string }, PetList & { activeKey: string }];
  'pet.remove': [{ id: string }, PetList];
  'pets.list': [void, PetEntry[]];
  'pets.import': [void, PetList & { canceled?: boolean; duplicate?: boolean; pet?: PetEntry }];
  'pets.importFile': [{ path: string }, PetList & { duplicate?: boolean; pet?: PetEntry }];
  'settings.get': [void, AppSettings];
  'settings.setAvoidSystemBars': [{ enabled: boolean }, AppSettings];
  'display.activate': [{ id: string | number }, { id: number }];
  'network.getStatus': [void, NetworkStatus];
  'network.setLanDiscoveryEnabled': [{ enabled: boolean }, { status: NetworkStatus }];
  'network.setDisplayName': [{ value: string }, { displayName: string }];
  'network.connectLanPeer': [{ userId: string }, Url];
  'network.disconnectLanPeer': [{ userId: string }, Empty];
  'network.connectLanUrl': [{ value: string }, Url];
  'network.disconnectLanUrl': [{ value: string }, Empty];
  'network.connectPetnetUrl': [{ value: string }, Url & { value: RecentPetnetRoom }];
  'network.disconnectPetnet': [void, Empty];
  'network.getRecentRoom': [void, RecentPetnetRoom | null];
  'network.rejoinRecentRoom': [void, PetnetRoomConnection];
  'network.createRoom': [PetnetRoomRequest, PetnetRoomConnection];
  'network.joinRoom': [PetnetJoinRequest, PetnetRoomConnection];
  'network.removeRoomPassword': [PetnetRemovePasswordRequest, { ok: boolean; roomId: string; hasPassword: boolean }];
  'network.copyRoomInvite': [{ roomId: string }, Url];
  'network.consumeRoomInvite': [void, RoomInvite | null];
  'network.leave': [void, { disconnected: boolean }];
  'update.install': [{ confirmed?: boolean }, { started: true } | { alreadyStarted: true }];
  'app.quit': [void, { quitting: boolean }];
}

export type CommandArgs<K extends keyof Commands> =
  Commands[K][0] extends void ? [] : [payload: Commands[K][0]];
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
export interface Client {
  invoke<K extends keyof Commands>(method: K, ...args: CommandArgs<K>): Promise<Reply<Commands[K][1]>>;
  snapshot(): Promise<ClientState>;
  subscribe(callback: (state: ClientState) => void): () => void;
  on<K extends keyof ClientEvents>(topic: K, callback: (payload: ClientEvents[K]) => void): () => void;
  pathForFile(file: File): string;
}
