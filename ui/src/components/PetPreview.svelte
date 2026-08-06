<script lang="ts">
  import type { PetAnimationPreview, PetEntry } from '../types';

  let {
    pet,
    size = 112,
    playing = false,
    animation,
    label
  }: {
    pet: PetEntry;
    size?: number;
    playing?: boolean;
    animation?: PetAnimationPreview;
    label?: string;
  } = $props();

  const activeAnimation = $derived(animation || pet.previewAnimation);
  const activeDataUrl = $derived(activeAnimation.dataUrl || pet.previewDataUrl);
  const backgroundSize = $derived(
    `${Math.max(1, pet.sprite.columns) * 100}% ${Math.max(1, pet.sprite.rows) * 100}%`
  );
  let frameIndex = $state(0);

  const frame = $derived(
    activeAnimation.frames[frameIndex % activeAnimation.frames.length] || 0
  );
  const backgroundPosition = $derived(
    `${pet.sprite.columns > 1 ? (frame / (pet.sprite.columns - 1)) * 100 : 0}% ` +
    `${pet.sprite.rows > 1 ? (activeAnimation.row / (pet.sprite.rows - 1)) * 100 : 0}%`
  );

  $effect(() => {
    frameIndex = 0;
    if (!playing || activeAnimation.frames.length < 2) return;
    const timer = window.setInterval(() => {
      frameIndex = (frameIndex + 1) % activeAnimation.frames.length;
    }, 1000 / activeAnimation.fps);
    return () => window.clearInterval(timer);
  });
</script>

<div
  class="pet-preview"
  style:width={`${size}px`}
  style:height={`${size}px`}
  style:background-image={`url("${activeDataUrl}")`}
  style:background-size={backgroundSize}
  style:background-position={backgroundPosition}
  style:transform={activeAnimation.flipX ? 'scaleX(-1)' : undefined}
  role="img"
  aria-label={label || `${pet.name} 的动画预览`}
></div>
