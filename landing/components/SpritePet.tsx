import type { CSSProperties } from "react";
import { getPet, getPetAction, type PetActionId, type PetId } from "../lib/pets";

type SpritePetProps = {
  petId: PetId;
  actionId: PetActionId;
  /** Decorative sprites inside an already-labelled illustration. */
  decorative?: boolean;
  /** Optional accessible label when the sprite is the only description. */
  label?: string;
  className?: string;
};

/**
 * Renders one real animation sheet extracted from the built-in pet packages.
 * The sheet is stepped with a CSS keyframe animation; `prefers-reduced-motion`
 * stops on the first frame.
 */
export default function SpritePet({
  petId,
  actionId,
  decorative = false,
  label,
  className,
}: SpritePetProps) {
  const pet = getPet(petId);
  const action = getPetAction(petId, actionId);
  const sheetWidth = action.frames * action.frameWidth;
  const duration = action.frames / action.fps;

  const style = {
    "--pet-sheet": `url(${action.sheet})`,
    "--pet-sheet-width": `${sheetWidth}px`,
    "--pet-sheet-height": `${action.frameHeight}px`,
    "--pet-duration": `${duration}s`,
    "--pet-frames": `${action.frames}`,
  } as CSSProperties;

  const accessibility = decorative
    ? { "aria-hidden": true as const }
    : { role: "img" as const, "aria-label": label ?? `${pet.name}：${action.label}` };

  return (
    <span
      className={`pet-sprite${className ? ` ${className}` : ""}`}
      data-pet={petId}
      data-action={actionId}
      data-playback={action.playback}
      style={style}
      {...accessibility}
    />
  );
}
