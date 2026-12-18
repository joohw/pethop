import { useState, useEffect } from 'react';
import '../../../src/engine/player/sprite.js';
import type { PetAnimationPreview, PetEntry } from '../types';

export default function PetPreview({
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
}) {
  const debugColors = window.PetAnimation.DEBUG_SPRITE_COLORS;

  const activeAnimation = animation || pet.previewAnimation;
  const frameCount = activeAnimation.frameDataUrls?.length || activeAnimation.frames.length;
  const [elapsed, setElapsed] = useState(0);
  const previewFrame = window.PetAnimation.previewFrameFromAnimation(
    activeAnimation,
    pet.sprite,
    elapsed,
    { fallbackDataUrl: pet.previewDataUrl, showCollider }
  );
  const backgroundSize = `${previewFrame.columns * 100}% ${previewFrame.rows * 100}%`;
  const backgroundPosition =
    `${previewFrame.columns > 1 ? (previewFrame.column / (previewFrame.columns - 1)) * 100 : 0}% ` +
    `${previewFrame.rows > 1 ? (previewFrame.row / (previewFrame.rows - 1)) * 100 : 0}%`;

  useEffect(() => {
    setElapsed(0);
    if (!playing || frameCount < 2) return;
    const startedAt = performance.now();
    const timer = window.setInterval(
      () => {
        setElapsed((performance.now() - startedAt) / 1000);
      },
      1000 / Math.max(1, activeAnimation.fps)
    );
    return () => window.clearInterval(timer);
  }, [playing, frameCount, activeAnimation]);

  return (
    <div
      className="pet-preview-shell"
      style={{ width: `${size}px`, height: `${size}px` }}
      role="img"
      aria-label={label || `${pet.name} 的动画预览`}
    >
      <div
        className="pet-preview"
        style={{
          backgroundImage: `url("${previewFrame.dataUrl}")`,
          backgroundSize: backgroundSize,
          backgroundPosition: backgroundPosition,
          transform: previewFrame.flipX ? 'scaleX(-1)' : undefined
        }}
      ></div>
      {previewFrame.collider?.type === 'ellipse' ? (
        <div
          className="pet-preview-collider"
          style={{
            left: `${(previewFrame.collider.centerX - previewFrame.collider.radiusX) * 100}%`,
            top: `${(previewFrame.collider.centerY - previewFrame.collider.radiusY) * 100}%`,
            width: `${previewFrame.collider.radiusX * 200}%`,
            height: `${previewFrame.collider.radiusY * 200}%`,
            color: debugColors.collider,
            background: debugColors.colliderFill
          }}
          aria-hidden="true"
        ></div>
      ) : previewFrame.collider?.type === 'polygon' ? (
        <svg
          className="pet-preview-polygon"
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon
            points={previewFrame.collider.points.map((point) => `${point.x},${point.y}`).join(' ')}
            style={{ fill: debugColors.colliderFill, stroke: debugColors.collider }}
          ></polygon>
        </svg>
      ) : null}
    </div>
  );
}
