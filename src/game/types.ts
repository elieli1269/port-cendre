export type BlipKind = "h" | "c" | "m" | "p" | "plane" | "car" | "cafe" | "police" | "house";

export type Blip = { x: number; z: number; k: BlipKind };

export type DialogueChoice = {
  id: string;
  label: string;
};

export type DialogueState = {
  npcId: number;
  speaker: string;
  role: string;
  text: string;
  choices: DialogueChoice[];
  hasInput?: boolean;
  loading?: boolean;
};

export type HudSnapshot = {
  ready: boolean;
  mode: "menu" | "play" | "pause" | "dead";
  health: number;
  money: number;
  wanted: number;
  arrested: boolean;
  falling: boolean;
  parachuteOpen: boolean;
  weaponOut: boolean;
  seated: boolean;
  holdingRemote: boolean;
  nearTv: boolean;
  tvChannel: number;
  tvChannelName: string;
  dialogue: DialogueState | null;
  mag: number;
  magSize: number;
  reserve: number;
  weapon: string;
  weaponIndex: number;
  score: number;
  best: number;
  wave: number;
  hostiles: number;
  civils: number;
  hit: number;
  damage: number;
  message: string;
  reloading: number;
  spread: number;
  px: number;
  pz: number;
  pyaw: number;
  blips: Blip[];
  muted: boolean;
  locked: boolean;
  coarse: boolean;
  riding: boolean;
  vehicle: "none" | "car" | "plane";
  kmh: number;
  altitude: number;
  nearCar: boolean;
  nearPlane: boolean;
  vehiclePrompt: string;
  lapTime: number;
  bestLap: number;
  lapNumber: number;
  onTrack: boolean;
};

export const INITIAL_HUD: HudSnapshot = {
  ready: false,
  mode: "menu",
  health: 100,
  money: 50,
  wanted: 0,
  arrested: false,
  falling: false,
  parachuteOpen: false,
  weaponOut: false,
  seated: false,
  holdingRemote: false,
  nearTv: false,
  tvChannel: 0,
  tvChannelName: "Veille",
  dialogue: null,
  mag: 12,
  magSize: 12,
  reserve: 60,
  weapon: "Vesper",
  weaponIndex: 0,
  score: 0,
  best: 0,
  wave: 1,
  hostiles: 0,
  civils: 0,
  hit: 0,
  damage: 0,
  message: "",
  reloading: 0,
  spread: 0,
  px: 0,
  pz: 36,
  pyaw: 0,
  blips: [],
  muted: false,
  locked: false,
  coarse: false,
  riding: false,
  vehicle: "none",
  kmh: 0,
  altitude: 0,
  nearCar: false,
  nearPlane: false,
  vehiclePrompt: "",
  lapTime: 0,
  bestLap: 0,
  lapNumber: 1,
  onTrack: false,
};
