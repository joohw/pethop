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
    pethopClient: import('./types').Client;
    petClient: import('./types').Client;
  }
}

export {};
