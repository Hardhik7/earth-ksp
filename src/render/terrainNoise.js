import { IcosahedronGeometry } from 'three';
export { TERRAIN_BIOMES } from './terrainBiomes.js';

import { hash3 } from '../physics/terrainNoise.js';
export { hash3, paddedElevation, sampleElevation, smoothstep } from '../physics/terrainNoise.js';

export function createRockGeometry() {
  const src = new IcosahedronGeometry(1, 1);
  const p = src.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.76 + 0.36 * hash3(Math.round(x * 17), Math.round(y * 17), Math.round(z * 17));
    p.setXYZ(i, x * n, y * n * 0.68, z * n);
  }
  src.computeVertexNormals();
  return src;
}
