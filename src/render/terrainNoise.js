import { IcosahedronGeometry } from 'three';

export const TERRAIN_BIOMES = {
  mars: {
    dustColor: [0.58, 0.25, 0.13],
    rockColor: [0.27, 0.12, 0.075],
    pebbleColor: [0.10, 0.08, 0.075],
    hazeDay: [0.78, 0.43, 0.27],
    hazeTwilight: [0.42, 0.56, 0.74],
    boulderColors: [[0.20, 0.11, 0.08], [0.13, 0.10, 0.09], [0.34, 0.16, 0.10]],
    swellAmp: 7.5, ridgeAmp: 4.2, detailAmp: 1.6, craterAmp: 3.8, hazeDensity: 1.0,
  },
};

export const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function hash3(ix, iy, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  const c0 = l(l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux), l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux), uy);
  const c1 = l(l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux), l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux), uy);
  return l(c0, c1, uz);
}

export function sampleElevation(px, py, pz, b) {
  const swell = (noise3(px * 0.0011, py * 0.0011, pz * 0.0011) - 0.5) * 2 * b.swellAmp;
  const rRaw = Math.abs(noise3(px * 0.0042 + 13.7, py * 0.0042 - 7.1, pz * 0.0042 + 4.3) - 0.5) * 2;
  const ridge = (1 - rRaw) * (1 - rRaw) * b.ridgeAmp;
  const detail = (noise3(px * 0.015 - 3.2, py * 0.015 + 9.4, pz * 0.015) - 0.5) * 2 * b.detailAmp;
  const cs = 680;
  const cx = Math.floor(px / cs), cy = Math.floor(py / cs), cz = Math.floor(pz / cs);
  const rx = (px / cs - cx) - (0.2 + 0.6 * hash3(cx, cy, cz));
  const ry = (py / cs - cy) - (0.2 + 0.6 * hash3(cx + 19, cy, cz));
  const rz = (pz / cs - cz) - (0.2 + 0.6 * hash3(cx, cy + 31, cz));
  const d = Math.hypot(rx, ry, rz) / (0.18 + 0.16 * hash3(cx, cy, cz + 47));
  const crater = d < 1.35 ? (d < 0.78 ? (d * d / 0.6084 - 1) * b.craterAmp : Math.exp(-Math.pow((d - 0.96) / 0.18, 2)) * b.craterAmp * 0.72) : 0;
  return swell + ridge + detail + crater;
}

export function createRockGeometry() {
  const src = new IcosahedronGeometry(1, 1);
  const p = src.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.76 + 0.36 * hash3(Math.round(x * 17), Math.round(y * 17), Math.round(z * 17));
    p.setXYZ(i, x * n, y * n * 0.68, z * n);
  }
  const faceted = src.toNonIndexed();
  src.dispose();
  faceted.computeVertexNormals();
  return faceted;
}
