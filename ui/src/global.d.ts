import type {
  PetAnimationPreview,
  PetEntry,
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
    pethopClient: {
      invoke(method: string, payload?: unknown): Promise<{
        ok: boolean;
        value?: unknown;
        error?: string;
      }>;
      snapshot(): Promise<{ version?: string; [key: string]: unknown }>;
      subscribe(callback: (snapshot: unknown) => void): () => void;
      on(topic: string, callback: (payload: any) => void): () => void;
      pathForFile(file: File): string;
    };
  }
}

export {};
