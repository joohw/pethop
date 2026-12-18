"use client";

import { useEffect, useState } from "react";
import { PETS, type PetActionId, type PetId } from "../lib/pets";
import SpritePet from "./SpritePet";

export default function PetTheatre() {
  const [petId, setPetId] = useState<PetId>("orange-owl");
  const [actionId, setActionId] = useState<PetActionId>("idle");
  const [replay, setReplay] = useState(0);

  const pet = PETS.find((candidate) => candidate.id === petId) ?? PETS[0];
  const action = pet.actions.find((candidate) => candidate.id === actionId) ?? pet.actions[0];
  const isOneShot = action.playback === "once";

  useEffect(() => {
    if (!isOneShot) return;
    // One-shot actions (such as the happy interaction pose) play once and then
    // settle back into the idle loop, just like the desktop pet does.
    const timeout = window.setTimeout(() => {
      setActionId("idle");
      setReplay((value) => value + 1);
    }, (action.frames / action.fps) * 1000 + 260);
    return () => window.clearTimeout(timeout);
  }, [action.frames, action.fps, isOneShot, replay, petId]);

  function choosePet(nextPetId: PetId) {
    setPetId(nextPetId);
    setActionId("idle");
    setReplay((value) => value + 1);
  }

  function chooseAction(nextActionId: PetActionId) {
    setActionId(nextActionId);
    setReplay((value) => value + 1);
  }

  return (
    <div className="preview" id="pets">
      <button type="button" className="pet-demo" aria-label={`逗逗${pet.name}`} onClick={() => chooseAction("interact")}>
        <SpritePet key={`${pet.id}-${action.id}-${replay}`} petId={pet.id} actionId={action.id} decorative />
      </button>
      <div role="group" aria-label="选择宠物">
        {PETS.map(({ id, name }) => (
          <button key={id} aria-pressed={id === pet.id} onClick={() => choosePet(id)}>{name}</button>
        ))}
      </div>
      <div role="group" aria-label="预览动作">
        {pet.actions.map(({ id, label }) => (
          <button key={id} aria-pressed={id === action.id} onClick={() => chooseAction(id)}>{label}</button>
        ))}
      </div>
    </div>
  );
}
