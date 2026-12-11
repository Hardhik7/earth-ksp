import { TERRAIN_BIOMES as BASE_BIOMES } from '../physics/terrainBiomes.js';

const RENDER_BIOMES = {
  mars: {
    dustColor: [0.58, 0.27, 0.14],
    rockColor: [0.30, 0.16, 0.10],
    pebbleColor: [0.46, 0.24, 0.14],
    hazeDay: [0.66, 0.40, 0.25],
    hazeTwilight: [0.24, 0.28, 0.42],
    hazeDensity: 0.00014,
    ambientBoost: 0.10,
    rippleWeight: 0.75,
    boulderColors: [
      [0.34, 0.18, 0.12], [0.42, 0.22, 0.14],
      [0.24, 0.14, 0.10], [0.48, 0.26, 0.16],
    ],
  },
  venus: {
    dustColor: [0.34, 0.21, 0.10],
    rockColor: [0.19, 0.12, 0.07],
    pebbleColor: [0.28, 0.18, 0.09],
    hazeDay: [0.76, 0.50, 0.18],
    hazeTwilight: [0.38, 0.20, 0.06],
    hazeDensity: 0.00032,
    ambientBoost: 0.26,
    rippleWeight: 0.25,
    boulderColors: [
      [0.22, 0.14, 0.08], [0.16, 0.10, 0.06],
      [0.28, 0.18, 0.10], [0.13, 0.09, 0.06],
    ],
  },
  moon: {
    dustColor: [0.42, 0.41, 0.39],
    rockColor: [0.26, 0.26, 0.25],
    pebbleColor: [0.50, 0.49, 0.47],
    hazeDay: [0.0, 0.0, 0.0],
    hazeTwilight: [0.0, 0.0, 0.0],
    hazeDensity: 0.0,
    ambientBoost: 0.0,
    rippleWeight: 0.05,
    boulderColors: [
      [0.36, 0.36, 0.35], [0.28, 0.28, 0.27],
      [0.46, 0.45, 0.43], [0.22, 0.22, 0.22],
    ],
  },
};

export const TERRAIN_BIOMES = Object.fromEntries(
  Object.entries(BASE_BIOMES).map(([id, biome]) => [
    id,
    RENDER_BIOMES[id] ? { ...biome, ...RENDER_BIOMES[id] } : biome,
  ]),
);
