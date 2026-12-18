"use client";

import { useEffect, useState } from "react";
import { PETS, type PetActionId, type PetId } from "../lib/pets";
import SpritePet from "./SpritePet";
import { SparkleIcon } from "./icons";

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
    <div className="theatre">
      <div className="theatre-tabs" role="group" aria-label="选择内置宠物">
        {PETS.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            className={`pet-tab tone-${candidate.tone}${candidate.id === pet.id ? " is-active" : ""}`}
            aria-pressed={candidate.id === pet.id}
            onClick={() => choosePet(candidate.id)}
          >
            <span className="pet-tab-dot" aria-hidden="true" />
            <span className="pet-tab-text">
              <strong>{candidate.name}</strong>
              <small>{candidate.role}</small>
            </span>
          </button>
        ))}
      </div>

      <div className="theatre-main">
        <div
          className={`theatre-stage tone-${pet.tone}`}
          role="region"
          aria-label={`${pet.name}的动画展示：${action.label}`}
        >
          <div className="stage-blob" aria-hidden="true" />
          <span className="stage-tag">
            <i />
            实机帧动画
          </span>
          <span className="stage-bubble" aria-hidden="true">
            {action.bubble}
          </span>
          <div className="stage-pet">
            <SpritePet
              key={`${pet.id}-${action.id}-${replay}`}
              petId={pet.id}
              actionId={action.id}
              label={`${pet.name}正在${action.label}`}
            />
          </div>
          <span className="stage-caption">
            {action.frames} 帧 / {action.fps} fps
          </span>
        </div>

        <div className="theatre-panel">
          <span className="theatre-meta">MEET / {pet.id.toUpperCase()}</span>
          <h3>
            {pet.name}
            <small>{pet.role}</small>
          </h3>
          <p className="theatre-desc">{pet.description}</p>

          <div className="action-picker" role="group" aria-label={`让${pet.name}做什么`}>
            {pet.actions.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                className={`action-chip${candidate.id === action.id ? " is-active" : ""}`}
                aria-pressed={candidate.id === action.id}
                onClick={() => chooseAction(candidate.id)}
              >
                {candidate.label}
              </button>
            ))}
          </div>

          <ul className="pet-facts" aria-label={`${pet.name}的特点`}>
            {pet.facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>

          <p className="theatre-hint">
            <SparkleIcon size={16} />
            <span>点上面的按钮逗逗它。在应用里，这些动作会跟着它的状态自己切换。</span>
          </p>
        </div>
      </div>
    </div>
  );
}
