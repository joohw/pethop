<script lang="ts">
  import '../../../src/engine/player/sprite.js';
  import type { PetAnimationPreview, PetEntry } from '../types';

  const debugColors = window.PetAnimation.DEBUG_SPRITE_COLORS;

  let {
    pet,
    size = 112,
    playing = false,
    animation,
    label,
    showCollider = false
  }: {
    pet: PetEntry;
    size?: number;
    playing?: boolean;
    animation?: PetAnimationPreview;
    label?: string;
    showCollider?: boolean;
  } = $props();

  const activeAnimation = $derived(animation || pet.previewAnimation);
  const frameCount = $derived(
    activeAnimation.frameDataUrls?.length || activeAnimation.frames.length
  );
  let elapsed = $state(0);
  const previewFrame = $derived(window.PetAnimation.previewFrameFromAnimation(
    activeAnimation,
    pet.sprite,
    elapsed,
    { fallbackDataUrl: pet.previewDataUrl, showCollider }
  ));
  const backgroundSize = $derived(
    `${previewFrame.columns * 100}% ${previewFrame.rows * 100}%`
  );
  const backgroundPosition = $derived(
    `${previewFrame.columns > 1 ? (previewFrame.column / (previewFrame.columns - 1)) * 100 : 0}% ` +
    `${previewFrame.rows > 1 ? (previewFrame.row / (previewFrame.rows - 1)) * 100 : 0}%`
  );

  $effect(() => {
    elapsed = 0;
    if (!playing || frameCount < 2) return;
    const startedAt = performance.now();
    const timer = window.setInterval(() => {
      elapsed = (performance.now() - startedAt) / 1000;
    }, 1000 / Math.max(1, activeAnimation.fps));
    return () => window.clearInterval(timer);
  });
</script>

<div
  class="pet-preview-shell"
  style:width={`${size}px`}
  style:height={`${size}px`}
  role="img"
  aria-label={label || `${pet.name} 的动画预览`}
>
  <div
    class="pet-preview"
    style:background-image={`url("${previewFrame.dataUrl}")`}
    style:background-size={backgroundSize}
    style:background-position={backgroundPosition}
    style:transform={previewFrame.flipX ? 'scaleX(-1)' : undefined}
  ></div>
  {#if previewFrame.collider?.type === 'ellipse'}
    <div
      class="pet-preview-collider"
      style:left={`${(previewFrame.collider.centerX - previewFrame.collider.radiusX) * 100}%`}
      style:top={`${(previewFrame.collider.centerY - previewFrame.collider.radiusY) * 100}%`}
      style:width={`${previewFrame.collider.radiusX * 200}%`}
      style:height={`${previewFrame.collider.radiusY * 200}%`}
      style:color={debugColors.collider}
      style:background={debugColors.colliderFill}
      aria-hidden="true"
    ></div>
  {:else if previewFrame.collider?.type === 'polygon'}
    <svg
      class="pet-preview-polygon"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polygon
        points={previewFrame.collider.points.map((point) => `${point.x},${point.y}`).join(' ')}
        style:fill={debugColors.colliderFill}
        style:stroke={debugColors.collider}
      ></polygon>
    </svg>
  {/if}
</div>
