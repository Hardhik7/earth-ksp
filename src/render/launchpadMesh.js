import {
  BoxGeometry, CylinderGeometry, Euler, Group, Matrix4, Mesh, MeshStandardMaterial,
  Quaternion, RingGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PAD_RADIUS } from '../physics/state.js';

export const TOWER_X = 0;
export const TOWER_Z = -12.5;
export const HINGE_X = 2.35;
export const HINGE_Z = -9.8;
export const HINGE_TO_CENTER = Math.hypot(HINGE_X, HINGE_Z);
export const REST_YAW = -Math.atan2(HINGE_X, -HINGE_Z);
export const OPEN_YAW = 1.72;
export const ARM_SPECS = [
  { y: 8.44, delay: 0.16, duration: 0.95, crew: false },
  { y: 21.24, delay: 0.08, duration: 1.0, crew: false },
  { y: 40.44, delay: 0.0, duration: 1.1, crew: true },
];
const MAST_POSITIONS = [
  [18.5, 17.5],
  [-18.5, 17.5],
  [18.5, -17.5],
  [-18.5, -17.5],
];

function createBatcher() {
  const buckets = new Map();
  const mat = new Matrix4();
  const pos = new Vector3();
  const euler = new Euler();
  const quat = new Quaternion();
  const scl = new Vector3(1, 1, 1);
  const push = (material, geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    euler.set(rx, ry, rz);
    quat.setFromEuler(euler);
    pos.set(x, y, z);
    mat.compose(pos, quat, scl);
    geometry.applyMatrix4(mat);
    let list = buckets.get(material);
    if (!list) buckets.set(material, (list = []));
    list.push(geometry);
  };
  const box = (m, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) =>
    push(m, new BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
  const cyl = (m, rt, rb, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) =>
    push(m, new CylinderGeometry(rt, rb, h, seg), x, y, z, rx, ry, rz);
  const ring = (m, rIn, rOut, seg, y) =>
    push(m, new RingGeometry(rIn, rOut, seg), 0, y, 0, -Math.PI / 2, 0, 0);
  const buildInto = group => {
    for (const [material, list] of buckets.entries()) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (merged) group.add(new Mesh(merged, material));
    }
  };
  return { box, cyl, ring, buildInto };
}

function buildSwingArm(spec, mats) {
  const arm = new Group();
  arm.position.set(HINGE_X, spec.y, HINGE_Z);
  arm.rotation.y = REST_YAW;
  const reach = HINGE_TO_CENTER - 2.62;
  const batch = createBatcher();
  batch.cyl(mats.steelDark, 0.34, 0.38, 0.9, 12, 0, 0, 0);
  if (spec.crew) {
    batch.box(mats.whiteMark, 1.15, 1.35, reach, 0, 0.42, reach / 2);
    batch.box(mats.steelDark, 1.21, 0.32, reach * 0.78, 0, 0.62, reach * 0.50);
    batch.box(mats.amber, 1.20, 0.14, reach, 0, -0.22, reach / 2);
    batch.box(mats.steelDark, 0.85, 0.32, reach, 0, -0.45, reach / 2);
  } else {
    for (const sx of [-0.36, 0.36]) batch.box(mats.amber, 0.16, 0.56, reach, sx, 0, reach / 2);
    for (let z = 0.7; z < reach; z += 1.35) {
      batch.box(mats.steelDark, 0.88, 0.14, 0.16, 0, 0.24, z);
      batch.box(mats.steelDark, 0.88, 0.14, 0.16, 0, -0.24, z);
    }
    batch.cyl(mats.whiteMark, 0.09, 0.09, reach, 8, 0, 0.34, reach / 2, Math.PI / 2);
  }
  batch.buildInto(arm);

  const coupler = new Mesh(
    new BoxGeometry(spec.crew ? 1.05 : 0.88, spec.crew ? 1.18 : 0.76, 1.55),
    spec.crew ? mats.whiteMark : mats.steelDark,
  );
  coupler.geometry.translate(0, 0, -0.38);
  const collar = new Mesh(new BoxGeometry(spec.crew ? 1.12 : 0.94, 0.18, 0.25), mats.yellow);
  collar.position.set(0, spec.crew ? -0.35 : 0, 0.28);
  coupler.add(collar);
  coupler.position.set(0, spec.crew ? 0.40 : 0, reach - 0.40);
  arm.add(coupler);
  return { arm, coupler, spec };
}

function buildApronAndTrench(batch, mats) {
  const { concrete, asphalt, steelDark, steelBlast, amber, yellow, whiteMark } = mats;
  batch.cyl(concrete, PAD_RADIUS, PAD_RADIUS + 2, 0.9, 64, 0, -0.10, 0);
  batch.cyl(asphalt, 28.5, 29.0, 0.06, 64, 0, 0.38, 0);
  batch.ring(yellow, 42.4, 43.1, 64, 0.39);
  batch.ring(yellow, 25.3, 25.9, 64, 0.45);
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12;
    batch.box(yellow, i % 6 === 0 ? 2.4 : 1.15, 0.06, 0.42, 41.2 * Math.cos(a), 0.38, 41.2 * Math.sin(a), 0, -a);
  }
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    batch.box(whiteMark, 1.4, 0.04, 0.28, 24.0 * Math.cos(a), 0.43, 24.0 * Math.sin(a), 0, -a);
  }
  batch.box(asphalt, 6.8, 0.05, 15.5, 0, 0.375, 34.25);
  for (const x of [-3.2, 3.2]) batch.box(yellow, 0.24, 0.055, 15.5, x, 0.38, 34.25);

  batch.box(asphalt, 44, 0.08, 8.0, 0, 0.45, 0);
  batch.box(steelDark, 4.4, 0.90, 6.8, 0, 0.94, 0);
  batch.cyl(steelBlast, 0.28, 0.28, 7.2, 16, 0, 1.72, 0, Math.PI / 2);
  for (const dir of [-1, 1]) {
    batch.box(steelBlast, 4.95, 0.20, 7.2, dir * 2.4, 1.105, 0, 0, 0, -dir * 0.2508);
    for (const z of [-3.1, -1.6, 1.6, 3.1]) {
      batch.box(steelDark, 4.8, 0.24, 0.22, dir * 2.4, 1.17, z, 0, 0, -dir * 0.2508);
    }
    batch.box(concrete, 7.0, 1.05, 0.9, dir * 18.5, 0.875, -4.45);
    batch.box(concrete, 7.0, 1.05, 0.9, dir * 18.5, 0.875, 4.45);
  }
  batch.box(concrete, 30, 1.59, 7.5, 0, 1.145, 7.75);
  batch.box(concrete, 30, 1.59, 13.5, 0, 1.145, -10.75);
  batch.box(concrete, 11.0, 1.35, 5.6, 0, 0.72, 13.7, 0.28);
  for (let x = -13.5; x <= 13.5; x += 3) {
    batch.box(yellow, 1.4, 0.05, 0.36, x, 1.965, 4.25);
    batch.box(yellow, 1.4, 0.05, 0.36, x, 1.965, -4.25);
  }
  for (const x of [-4.4, 4.4]) batch.box(steelDark, 2.4, 0.34, 11.2, x, 1.83, 0);
  for (const z of [-4.4, 4.4]) batch.box(steelDark, 6.4, 0.34, 2.4, 0, 1.83, z);
  for (const [x, z, w, d] of [[0, -3.34, 6.8, 0.28], [0, 3.34, 6.8, 0.28], [-3.34, 0, 0.28, 6.4], [3.34, 0, 0.28, 6.4]]) {
    batch.box(yellow, w, 0.05, d, x, 2.025, z);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const a = Math.atan2(sx, sz);
      batch.box(steelDark, 0.95, 0.64, 0.95, sx * 2.55, 2.32, sz * 2.55, 0, a);
      batch.box(steelDark, 0.68, 0.24, 0.56, sx * 2.15, 2.12, sz * 2.15, 0, a);
      batch.box(amber, 0.55, 0.14, 0.45, sx * 2.55, 2.68, sz * 2.55, 0, a);
    }
  }
}

function buildTowerAndMasts(batch, mats) {
  const { concrete, steelDark, towerSteel, amber, whiteMark, lampLens, beacon } = mats;
  batch.box(concrete, 8.2, 1.69, 7.8, TOWER_X, 1.195, TOWER_Z);
  for (const dx of [-2.7, 2.7]) {
    for (const dz of [-2.7, 2.7]) batch.box(towerSteel, 0.68, 57.6, 0.68, TOWER_X + dx, 30.84, TOWER_Z + dz);
  }
  batch.box(steelDark, 1.5, 57.6, 1.5, TOWER_X, 30.84, TOWER_Z - 0.6);
  batch.cyl(whiteMark, 0.18, 0.18, 57.6, 8, TOWER_X - 0.95, 30.84, TOWER_Z + 0.6);
  const diagLen = Math.hypot(5.4, 6.4);
  const tilt = Math.atan2(5.4, 6.4);
  for (let b = 0; b < 9; b++) {
    const yMid = 2.04 + (b + 0.5) * 6.4;
    const yTop = 2.04 + (b + 1) * 6.4;
    batch.box(steelDark, 5.1, 0.22, 5.1, TOWER_X, yTop - 0.11, TOWER_Z);
    for (const s of [-1, 1]) {
      batch.box(towerSteel, 5.4, 0.36, 0.36, TOWER_X, yTop, TOWER_Z + s * 2.7);
      batch.box(towerSteel, 0.36, 0.36, 5.4, TOWER_X + s * 2.7, yTop, TOWER_Z);
      batch.box(towerSteel, 0.22, diagLen, 0.22, TOWER_X, yMid, TOWER_Z + s * 2.7, 0, 0, tilt);
      batch.box(towerSteel, 0.22, diagLen, 0.22, TOWER_X, yMid, TOWER_Z + s * 2.7, 0, 0, -tilt);
      batch.box(towerSteel, 0.22, diagLen, 0.22, TOWER_X + s * 2.7, yMid, TOWER_Z, tilt, 0, 0);
      batch.box(towerSteel, 0.22, diagLen, 0.22, TOWER_X + s * 2.7, yMid, TOWER_Z, -tilt, 0, 0);
    }
  }
  batch.box(towerSteel, 5.6, 0.55, 5.6, TOWER_X, 59.92, TOWER_Z);
  batch.box(amber, 1.1, 0.85, 8.6, TOWER_X, 60.75, TOWER_Z + 1.3);
  batch.cyl(towerSteel, 0.11, 0.34, 7.6, 12, TOWER_X, 63.44, TOWER_Z);
  batch.cyl(beacon, 0.26, 0.30, 0.48, 12, TOWER_X, 67.35, TOWER_Z);

  for (const [mx, mz] of MAST_POSITIONS) {
    const yaw = Math.atan2(-mx, -mz);
    batch.cyl(concrete, 0.85, 1.05, 0.45, 12, mx, 0.575, mz);
    batch.cyl(towerSteel, 0.22, 0.36, 11.4, 12, mx, 6.27, mz);
    batch.box(steelDark, 1.6, 0.32, 0.65, mx, 12.0, mz, 0, yaw);
    batch.box(lampLens, 1.35, 0.24, 0.12, mx - Math.sin(yaw) * 0.34, 11.98, mz - Math.cos(yaw) * 0.34, 0.35, yaw);
  }
}

export function buildLaunchpadModel() {
  const group = new Group();
  const mats = {
    concrete: new MeshStandardMaterial({ color: 0x566066, roughness: 0.88, metalness: 0.04 }),
    asphalt: new MeshStandardMaterial({ color: 0x2f3840, roughness: 0.84, metalness: 0.08 }),
    steelDark: new MeshStandardMaterial({ color: 0x35434d, roughness: 0.54, metalness: 0.48 }),
    steelBlast: new MeshStandardMaterial({ color: 0x4f5e68, roughness: 0.40, metalness: 0.62 }),
    towerSteel: new MeshStandardMaterial({ color: 0x9aa5ab, roughness: 0.46, metalness: 0.52 }),
    amber: new MeshStandardMaterial({ color: 0xd88732, roughness: 0.46, metalness: 0.28 }),
    yellow: new MeshStandardMaterial({ color: 0xebb348, roughness: 0.55, metalness: 0.15 }),
    whiteMark: new MeshStandardMaterial({ color: 0xcfdce0, roughness: 0.65, metalness: 0.08 }),
    lampLens: new MeshStandardMaterial({ color: 0x202a33, emissive: 0xd8ecff, emissiveIntensity: 0 }),
    beacon: new MeshStandardMaterial({ color: 0x4a1010, emissive: 0xff2b1a, emissiveIntensity: 0.35 }),
  };
  const batch = createBatcher();
  buildApronAndTrench(batch, mats);
  buildTowerAndMasts(batch, mats);
  batch.buildInto(group);
  const arms = ARM_SPECS.map(spec => {
    const entry = buildSwingArm(spec, mats);
    group.add(entry.arm);
    return entry;
  });
  return { group, mats, arms };
}
