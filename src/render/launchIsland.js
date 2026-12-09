import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { smoothstep } from './atmosphereMath.js';

const APRON_GRADE_RADIUS = 45;
const SPOKES = 64;
const RINGS = 26;

function coastRadius(angle) {
  return 330 + 14 * Math.sin(angle) + 9 * Math.cos(3 * angle + 0.5)
    + 6 * Math.sin(5 * angle - 0.7);
}

function ridge(x, z, cx, cz, width, depth, height) {
  const falloff = Math.max(0, 1 - ((x - cx) / width) ** 2 - ((z - cz) / depth) ** 2);
  return height * falloff ** 2;
}

function terrainHeight(x, z, radius, shore) {
  const grade = -0.08 + 0.42 * smoothstep(APRON_GRADE_RADIUS, 105, radius);
  const hills = ridge(x, z, 125, -118, 110, 93, 4.1)
    + ridge(x, z, -91, -141, 99, 108, 5.2)
    + ridge(x, z, 129, 142, 91, 85, 4.4)
    + ridge(x, z, -142, 150, 102, 91, 3.4);
  const inland = grade + hills * (0.87 + 0.13 * Math.cos(x * 0.12 + z * 0.08));
  const beach = smoothstep(0.89, 1, radius / shore);
  // Convert height above sea level to pad-local height without subtracting large coordinates.
  const curvature = radius ** 2 / (EARTH_RADIUS + Math.sqrt(EARTH_RADIUS ** 2 - radius ** 2));
  return inland * (1 - beach) - 6 * beach
    - curvature * smoothstep(APRON_GRADE_RADIUS, shore, radius) * (1 - beach);
}

export function buildLaunchIslandGeometry() {
  const positions = [0, -0.08, 0];
  const grass = new Color(0x647053);
  const dryGrass = new Color(0x85805a);
  const sand = new Color(0xb5a581);
  const rock = new Color(0x776f5d);
  const colors = grass.toArray();
  const tint = new Color();
  const foreshore = new Color();
  const indices = [];

  for (let ring = 0; ring <= RINGS; ring++) {
    for (let spoke = 0; spoke < SPOKES; spoke++) {
      const angle = 2 * Math.PI * spoke / SPOKES;
      const shore = coastRadius(angle);
      const radius = APRON_GRADE_RADIUS + (shore - APRON_GRADE_RADIUS) * ring / RINGS;
      const x = radius * Math.cos(angle);
      const z = radius * Math.sin(angle);
      const y = terrainHeight(x, z, radius, shore);
      positions.push(x, y, z);

      const scrub = 0.5 + 0.5 * Math.sin(x * 0.058 + Math.cos(z * 0.071) * 1.7);
      const stone = 0.5 + 0.5 * Math.cos(9 * angle + 0.8 * Math.sin(5 * angle));
      const beach = smoothstep(0.85, 0.92, radius / shore);
      foreshore.copy(sand).lerp(rock, stone * 0.57);
      tint.copy(grass).lerp(dryGrass, scrub * 0.72).lerp(foreshore, beach);
      tint.toArray(colors, colors.length);

      const a = 1 + ring * SPOKES + spoke;
      const b = 1 + ring * SPOKES + (spoke + 1) % SPOKES;
      if (ring === 0) indices.push(0, b, a);
      else indices.push(a - SPOKES, b - SPOKES, a, b - SPOKES, b, a);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
