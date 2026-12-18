import petAnimations from "./pet-animations.json";

export type PetId = "orange-owl" | "sparkle-mouse" | "delivery-penguin";
export type PetTone = "butter" | "lilac" | "sky";
export type PetActionId = "idle" | "walk" | "run" | "interact" | "sleep";

type RawAnimation = {
  sourceAction: string;
  frames: number;
  fps: number;
  playback: string;
  frameWidth: number;
  frameHeight: number;
};

type RawPet = {
  name: string;
  manifest: string;
  actions: Record<string, RawAnimation>;
};

const animations = petAnimations as unknown as Record<PetId, RawPet>;

export type PetAction = {
  id: PetActionId;
  label: string;
  bubble: string;
  frames: number;
  fps: number;
  playback: string;
  frameWidth: number;
  frameHeight: number;
  /** Public path of the generated sprite sheet. */
  sheet: string;
};

export type PetProfile = {
  id: PetId;
  name: string;
  role: string;
  tone: PetTone;
  description: string;
  facts: string[];
  actions: PetAction[];
};

type ActionCopy = { label: string; bubble: string };

const ACTION_COPY: Record<PetId, Record<string, ActionCopy>> = {
  "orange-owl": {
    idle: { label: "发呆", bubble: "我先在这儿待一会儿。" },
    walk: { label: "散步", bubble: "去桌角那边看看。" },
    interact: { label: "贴贴", bubble: "嘿嘿，是你呀！" },
    sleep: { label: "打盹", bubble: "嘘……打个盹。" },
  },
  "sparkle-mouse": {
    idle: { label: "待机", bubble: "随时可以出发！" },
    walk: { label: "溜达", bubble: "慢慢逛一圈。" },
    run: { label: "冲刺", bubble: "让一让，我赶时间！" },
    interact: { label: "击掌", bubble: "啪！击个掌。" },
  },
  "delivery-penguin": {
    idle: { label: "歇会儿", bubble: "您的快乐已送达。" },
    walk: { label: "出发", bubble: "下一站，桌角！" },
    interact: { label: "击掌", bubble: "击掌！货已签收。" },
    sleep: { label: "午休", bubble: "午休中，勿扰。" },
  },
};

const PROFILES: Record<
  PetId,
  { role: string; tone: PetTone; description: string; facts: string[] }
> = {
  "orange-owl": {
    role: "好奇的橘色团子",
    tone: "butter",
    description:
      "自带的主角，软乎乎的一团橘色。好奇时会到处逛逛，走到屏幕边上还会贴着；困了就找个角落打盹。鼠标从它身上划过，它会很开心地回应你。",
    facts: ["爱散步", "会贴边", "好脾气"],
  },
  "sparkle-mouse": {
    role: "精力满格的小电光",
    tone: "lilac",
    description:
      "个头小小，精力却像刚充好电。平时安安静静待着，兴致来了就突然冲刺；被敲一下之后，还会晕乎乎地找不着北。",
    facts: ["会冲刺", "反应快", "闲不住"],
  },
  "delivery-penguin": {
    role: "风风火火的快递企鹅",
    tone: "sky",
    description:
      "走路带风的快递企鹅，前、后、左、右四个方向都有自己的步子。被锤了会晕乎乎地退开，忙完了也能安安静静睡上一觉。",
    facts: ["四向行走", "自带节奏", "能屈能伸"],
  },
};

export const PETS: PetProfile[] = (
  ["orange-owl", "sparkle-mouse", "delivery-penguin"] as const
).map((id) => {
  const raw = animations[id];
  const profile = PROFILES[id];
  const actions = Object.entries(raw.actions).map(([actionId, animation]) => {
    const copy = ACTION_COPY[id][actionId];
    if (!copy) throw new Error(`Missing copy for ${id}/${actionId}`);
    return {
      id: actionId as PetActionId,
      label: copy.label,
      bubble: copy.bubble,
      frames: animation.frames,
      fps: animation.fps,
      playback: animation.playback,
      frameWidth: animation.frameWidth,
      frameHeight: animation.frameHeight,
      sheet: `/pets/${id}/${actionId}.webp`,
    };
  });

  return { id, name: raw.name, ...profile, actions };
});

export function getPet(petId: PetId): PetProfile {
  const pet = PETS.find((candidate) => candidate.id === petId);
  if (!pet) throw new Error(`Unknown pet: ${petId}`);
  return pet;
}

export function getPetAction(petId: PetId, actionId: string): PetAction {
  const pet = getPet(petId);
  const action = pet.actions.find((candidate) => candidate.id === actionId);
  if (!action) throw new Error(`Unknown action for ${petId}: ${actionId}`);
  return action;
}
