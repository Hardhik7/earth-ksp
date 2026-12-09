import {
  BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, IcosahedronGeometry,
  InstancedMesh, MeshStandardMaterial, Object3D, RepeatWrapping, SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EARTH_RADIUS } from '../physics/constants.js';

const TAU = 2 * Math.PI;
const PAD_UNDER = 0.22;
const PAD_GRADE = 0.26;
const PLATEAU_GRADE = 0.50;
const SEGMENTS = 144;
const FLAT_AREAS = [
  [-8.5, 8.5, 51, 264],   // Crawlerway
  [-306, -51, 36, 44],    // Service road
  [62, 98, 2, 13],        // Propellant pipe corridor
  [96, 124, -6, 42],      // Tank farm pad
  [-187, -161, 40, 58],   // Bunker pad
  [-43, 43, 261, 323],    // VAB and staging lot
];

function smoothstep(lo, hi, value) {
  const t = Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function curvatureDrop(radius) {
  return (radius * radius) / (EARTH_RADIUS + Math.sqrt(EARTH_RADIUS * EARTH_RADIUS - radius * radius));
}

function coastline(angle) {
  return 403 + 29 * Math.sin(angle) + 22 * Math.cos(3 * angle + 0.7)
    + 13 * Math.sin(5 * angle + 0.8) + 8 * Math.cos(9 * angle - 1.1)
    + 5 * Math.sin(14 * angle + 0.4);
}

function facilityClearance(x, z, radius) {
  let clearance = radius - 67;
  for (const [left, right, front, back] of FLAT_AREAS) {
    clearance = Math.min(clearance, Math.max(left - x, x - right, front - z, z - back));
  }
  return clearance;
}

function surfaceHeight(x, z, radius, inset, clearance) {
  const grade = PAD_UNDER
    + (PAD_GRADE - PAD_UNDER) * smoothstep(56, 65, radius)
    + (PLATEAU_GRADE - PAD_GRADE) * smoothstep(70, 92, radius);
  const beach = -6 + 7.2 * smoothstep(0, 30, inset);
  const relief = 2.6 + 0.85 * Math.sin(x * 0.033 + z * 0.021)
    + 0.65 * Math.cos(z * 0.052 - x * 0.017 + 0.8 * Math.sin(x * 0.034));
  const dune = smoothstep(34, 70, inset);
  const natural = beach + dune * (PLATEAU_GRADE + relief - beach);
  const flatten = (1 - smoothstep(12, 36, clearance)) * smoothstep(30, 46, inset);
  return natural + (grade - natural) * flatten - curvatureDrop(radius);
}

const SCRUB = new Color(0x515b36);
const OLIVE = new Color(0x858752);
const CLEARING = new Color(0xb5a477);
const SHOULDER = new Color(0x9b927b);
const BEACH = new Color(0xc9ac7a);
const WET_SAND = new Color(0x665b4e);
const FOAM = new Color(0xe6e1cf);

function surfaceColor(color, x, z, inset, height, clearance) {
  const patch = Math.sin(x * 0.051 + Math.sin(z * 0.028)) * Math.cos(z * 0.065 - x * 0.013)
    + 0.43 * Math.cos(x * 0.112 + z * 0.078);
  color.copy(SCRUB).lerp(OLIVE, smoothstep(-0.95, 0.38, patch));
  color.lerp(CLEARING, smoothstep(0.30, 1.12, patch) * 0.91);
  const shoulder = (1 - smoothstep(4, 22, clearance + patch * 3.5)) * smoothstep(32, 50, inset);
  color.lerp(SHOULDER, shoulder * (0.68 + 0.16 * smoothstep(-0.6, 0.8, patch)));
  color.lerp(BEACH, 1 - smoothstep(43, 80, inset + patch * 9));
  color.lerp(WET_SAND, 1 - smoothstep(25, 35, inset));
  const foam = (1 - smoothstep(0.10, 0.85, Math.abs(inset - 23.5)))
    * smoothstep(-0.02, 0.16, height);
  return color.lerp(FOAM, foam * (0.32 + 0.15 * Math.sin(x * 0.29 + z * 0.41)));
}

export function buildIslandGeometry() {
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const color = new Color();
  const shoreRadii = Array.from({ length: SEGMENTS }, (_, i) => coastline(i * TAU / SEGMENTS));
  const innerRings = 56;
  const shoreInsets = [61, 52, 43, 35, 30, 27, 25, 24.4, 23.5, 22.6, 21, 17, 11, 5, 0];

  function addVertex(angle, radius, shoreRadius) {
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const inset = shoreRadius - radius;
    const clearance = facilityClearance(x, z, radius);
    const height = surfaceHeight(x, z, radius, inset, clearance);
    positions.push(x, height, z);
    uvs.push(x / 960 + 0.5, z / 960 + 0.5);
    surfaceColor(color, x, z, inset, height, clearance);
    colors.push(color.r, color.g, color.b);
  }

  addVertex(0, 0, shoreRadii[0]);
  for (let ring = 0; ring < innerRings + shoreInsets.length; ring++) {
    const start = 1 + ring * SEGMENTS;
    for (let i = 0; i < SEGMENTS; i++) {
      const shoreRadius = shoreRadii[i];
      const radius = ring < innerRings ? (shoreRadius - 70) * (ring + 1) / innerRings
        : shoreRadius - shoreInsets[ring - innerRings];
      addVertex(i * TAU / SEGMENTS, radius, shoreRadius);
      const outer = start + i;
      const next = start + (i + 1) % SEGMENTS;
      if (ring === 0) indices.push(0, next, outer);
      else {
        const inner = outer - SEGMENTS;
        const innerNext = next - SEGMENTS;
        indices.push(inner, innerNext, outer, innerNext, next, outer);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function grainPixel(u, v, random) {
  const mottling = Math.sin(TAU * 3 * u + 2 * Math.sin(TAU * 4 * v)) * Math.cos(TAU * 5 * v);
  const grain = 221 + 13 * mottling + 42 * (random() - 0.5);
  return [grain + 3, grain + 1, grain - 1];
}

function concretePixel(u, v, random) {
  // A neutral sample for the untextured structures sharing the pavement batch.
  if (Math.abs(u - 0.25) < 0.015 && Math.abs(v - 0.75) < 0.015) return [255, 255, 255];
  const joint = Math.min(Math.abs(u - Math.round(u)), Math.abs(2 * v - Math.round(2 * v)) / 2);
  const seam = 1 - smoothstep(0.001, 0.013, joint);
  const track = 1 - smoothstep(0.014, 0.092, Math.min(Math.abs(u - 0.34), Math.abs(u - 0.66)));
  const stain = 0.5 + 0.5 * Math.cos(TAU * v + Math.sin(TAU * u));
  const grain = 242 + 18 * (random() - 0.5) - 29 * seam - track * (5 + 9 * stain);
  return [grain + 1, grain, grain - 2];
}

function makeTexture(pixel, repeat, seed) {
  const canvas = document.createElement('canvas');
  const size = 128;
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const image = context.createImageData(size, size);
  const random = seededRandom(seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = 4 * (y * size + x);
      const [r, g, b] = pixel((x + 0.5) / size, (y + 0.5) / size, random);
      image.data.set([r, g, b, 255], offset);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

let textureCache;
let textureUsers = 0;

export function retainGroundTextures() {
  if (typeof document === 'undefined') return { terrain: null, concrete: null, release() {} };
  textureCache ??= {
    terrain: makeTexture(grainPixel, 28, 5801),
    concrete: makeTexture(concretePixel, 1, 8203),
  };
  textureUsers++;
  let retained = true;
  return {
    ...textureCache,
    release() {
      if (!retained) return;
      retained = false;
      if (--textureUsers !== 0) return;
      textureCache.terrain?.dispose();
      textureCache.concrete?.dispose();
      textureCache = undefined;
    },
  };
}

function scrubGeometry() {
  const crowns = [[-0.58, 0.69, -0.16, 0.80], [0.09, 1.24, 0.12, 1], [0.68, 0.62, -0.29, 0.68]];
  const pieces = crowns.map(([x, y, z, size]) => new IcosahedronGeometry(1, 0)
    .scale(size, size * 1.23, size * 0.82).rotateY(x * 1.2).translate(x, y, z));
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return geometry;
}

function scatter(geometry, name, count, seed, shore, darkTint, lightTint) {
  const material = new MeshStandardMaterial({ roughness: 0.97, flatShading: true });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = name;
  const random = seededRandom(seed);
  const transform = new Object3D();
  const tint = new Color();
  const dark = new Color(darkTint);
  const light = new Color(lightTint);

  for (let i = 0; i < count;) {
    const angle = random() * TAU;
    const edge = coastline(angle);
    const radius = shore ? edge - 31 - 69 * random() : Math.sqrt(random()) * (edge - 58);
    const x = radius * Math.cos(angle);
    const z = radius * Math.sin(angle);
    const clearance = facilityClearance(x, z, radius);
    if (clearance < 11) continue;

    const size = shore ? 0.55 + 2.35 * random() ** 2 : 0.55 + 0.95 * random();
    const height = surfaceHeight(x, z, radius, edge - radius, clearance);
    transform.position.set(x, height - 0.10, z);
    transform.rotation.set(0, random() * TAU, 0);
    transform.scale.set(size * (0.85 + 0.3 * random()), size, size * (0.8 + 0.4 * random()));
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    mesh.setColorAt(i, tint.copy(dark).lerp(light, random()));
    i++;
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function buildCoastalScatter() {
  const rock = new IcosahedronGeometry(1, 0).scale(1.38, 0.64, 0.91).rotateZ(0.24);
  return [
    scatter(scrubGeometry(), 'Coastal scrub', 100, 7219, false, 0x3b4b2a, 0x808755),
    scatter(rock, 'Shoreline outcrops', 58, 9211, true, 0x6b6553, 0xaa9d88),
  ];
}
