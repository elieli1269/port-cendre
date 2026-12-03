export type BlockStyle = "skyscraper" | "hotel" | "villa" | "hangar" | "grandstand";

export type Block = {
  x: number;
  z: number;
  hw: number;
  hd: number;
  h: number;
  style: BlockStyle;
};

/** Café Vice City : bâtiment entrable avec porte ouvrante, musique, barman, chaises et bots */
export const CAFE = {
  x: -28,
  z: 62,
  hw: 6,
  hd: 5,
  h: 4.8,
  doorX: -28,
  doorZ: 57,
  doorWidth: 2.2,
  barmanX: -28,
  barmanZ: 65.8,
};

export const CAFE_SEATS = [
  { x: -31.4, z: 60.2, yaw: 0 },
  { x: -24.6, z: 60.2, yaw: 0 },
  { x: -24.8, z: 63.4, yaw: Math.PI },
];

/** Commissariat de Police Vice PD : bâtiment entrable où on peut porter plainte */
export const POLICE_STATION = {
  x: 22,
  z: 82,
  hw: 7,
  hd: 5,
  h: 5.2,
  doorX: 22,
  doorZ: 77,
  doorWidth: 2.4,
  officerX: 22,
  officerZ: 85.6,
  carX: 11,
  carZ: 75,
};

/** Villa / Maison interactive avec salon, canapé, TV, télécommande & piscine à eau réaliste */
export const HOUSE = {
  x: -72,
  z: 64,
  doorX: -72,
  doorZ: 56,
  sofaX: -72,
  sofaZ: 61.5,
  sofaYaw: Math.PI,
  tvX: -72,
  tvZ: 65.2,
  poolX: -85,
  poolZ: 64,
};

/** Half-extent of the modern Vice City district, in meters (210m x 210m). */
export const WORLD = 105;

/** Airport runway definition: Long straight for aircraft takeoff & landing */
export const AIRPORT = {
  x: 54,
  z: 0,
  length: 120,
  width: 18,
  planeSpawn: { x: 54, y: 0.1, z: 46, yaw: 0 },
};

/** Circuit Grand Prix / Racetrack Checkpoints (Loop) */
export const RACETRACK_CHECKPOINTS = [
  { x: -44, z: 35, r: 8, label: "Ligne de Départ / Arrivée" },
  { x: -44, z: -10, r: 8, label: "Virage 1" },
  { x: -28, z: -46, r: 8, label: "Épingle Nord" },
  { x: -10, z: -35, r: 8, label: "S-Bends" },
  { x: -14, z: 5, r: 8, label: "Chicane du Port" },
  { x: -25, z: 45, r: 8, label: "Virage de la Plage" },
];

/** Racetrack center line spline points for rendering track tarmac & curbs */
export const RACETRACK_PATH = [
  { x: -44, z: 45 },
  { x: -44, z: 25 },
  { x: -44, z: 0 },
  { x: -44, z: -25 },
  { x: -40, z: -45 },
  { x: -25, z: -48 },
  { x: -12, z: -35 },
  { x: -10, z: -15 },
  { x: -16, z: 5 },
  { x: -16, z: 25 },
  { x: -22, z: 45 },
  { x: -35, z: 48 },
];

/** GTA 6 Map Layout: Skyscraper Downtown, Luxury Villas, Racetrack Pits & Airport */
export const BLOCKS: Block[] = [
  // Centre-Ville Gratte-Ciels (Downtown Skyscrapers)
  { x: 12, z: -38, hw: 9, hd: 9, h: 42, style: "skyscraper" },
  { x: 30, z: -38, hw: 8, hd: 8, h: 36, style: "skyscraper" },
  { x: 12, z: -18, hw: 8, hd: 9, h: 32, style: "skyscraper" },
  { x: 28, z: -18, hw: 9, hd: 8, h: 28, style: "hotel" },

  // Hôtels & Résidences Modernes Vue Mer / Avenue
  { x: 8, z: 12, hw: 10, hd: 7, h: 18, style: "hotel" },
  { x: 28, z: 12, hw: 9, hd: 8, h: 20, style: "hotel" },
  { x: 8, z: 38, hw: 9, hd: 7, h: 16, style: "hotel" },
  { x: 26, z: 38, hw: 8, hd: 8, h: 15, style: "hotel" },

  // Quartier Résidentiel / Luxury Villas bord de mer
  { x: -12, z: 62, hw: 7, hd: 6, h: 7, style: "villa" },
  { x: 8, z: 62, hw: 7, hd: 6, h: 7, style: "villa" },
  { x: 26, z: 62, hw: 7, hd: 6, h: 7, style: "villa" },

  // Stands / Paddock Circuit de Course
  { x: -58, z: 18, hw: 5, hd: 16, h: 8, style: "grandstand" },
  { x: -58, z: -18, hw: 5, hd: 14, h: 8, style: "grandstand" },

  // Hangars & Terminal Aéroport
  { x: 68, z: -35, hw: 5, hd: 14, h: 9, style: "hangar" },
  { x: 68, z: 25, hw: 5, hd: 14, h: 9, style: "hangar" },
];
