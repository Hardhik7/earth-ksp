import {
  BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCoastalScatter, buildIslandGeometry, retainGroundTextures } from './launchGround.js';

const CONCRETE = 0x9d9a8b;
const GRAVEL = 0x797568;
const STEEL = 0x79858a;
const IVORY = 0xe3dfd4;
const DOOR = 0x39464c;
const RED_LIGHT = 0xff1707;
const WARM_LIGHT = 0xffa951;
const UP = new Vector3(0, 1, 0);

function createBatch() {
  const pieces = [];

  function add(geometry, color, x, y, z, paved = false) {
    geometry.translate(x, y, z);
    const rgb = new Color(color);
    const positions = geometry.getAttribute('position');
    const { count } = positions;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) rgb.toArray(colors, i * 3);
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    const uv = geometry.getAttribute('uv');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < count; i++) {
      if (paved && normals.getY(i) > 0.5) uv.setXY(i, positions.getX(i) / 12, positions.getZ(i) / 12);
      else uv.setXY(i, 0.25, 0.25);
    }
    pieces.push(geometry);
  }

  function box(color, width, height, depth, x, y, z, paved) {
    add(new BoxGeometry(width, height, depth), color, x, y, z, paved);
  }

  function rampZ(color, width, thickness, x, z1, top1, z2, top2, paved) {
    const dz = z2 - z1;
    const dy = top2 - top1;
    const angle = Math.atan2(dy, dz);
    const geometry = new BoxGeometry(width, thickness, Math.hypot(dz, dy));
    geometry.rotateX(-angle);
    add(geometry, color, x, (top1 + top2) / 2 - (thickness / 2) * Math.cos(angle), (z1 + z2) / 2, paved);
  }

  function rampX(color, depth, thickness, z, x1, top1, x2, top2, paved) {
    const dx = x2 - x1;
    const dy = top2 - top1;
    const angle = Math.atan2(dy, dx);
    const geometry = new BoxGeometry(Math.hypot(dx, dy), thickness, depth);
    geometry.rotateZ(angle);
    add(geometry, color, (x1 + x2) / 2, (top1 + top2) / 2 - (thickness / 2) * Math.cos(angle), z, paved);
  }

  function cylinder(color, top, base, height, x, y, z, segments = 10, paved) {
    add(new CylinderGeometry(top, base, height, segments), color, x, y, z, paved);
  }

  function sphere(color, radius, x, y, z) {
    add(new SphereGeometry(radius, 16, 10), color, x, y, z);
  }

  function beam(color, base, top, start, end) {
    const direction = new Vector3().subVectors(end, start);
    const geometry = new CylinderGeometry(top, base, direction.length(), 6);
    geometry.applyQuaternion(new Quaternion().setFromUnitVectors(UP, direction.normalize()));
    const midpoint = start.clone().lerp(end, 0.5);
    add(geometry, color, midpoint.x, midpoint.y, midpoint.z);
  }

  function mesh(material, name) {
    const geometry = mergeGeometries(pieces);
    for (const piece of pieces) piece.dispose();
    const result = new Mesh(geometry, material);
    result.name = name;
    return result;
  }

  return { add, box, rampZ, rampX, cylinder, sphere, beam, mesh };
}

function buildApronAndRoads(site) {
  // The existing round pad (top y = +0.35) extends cleanly above this outer apron (top y = +0.31).
  site.cylinder(CONCRETE, 65.5, 67.5, 0.90, 0, -0.14, 0, 64, true);
  site.box(GRAVEL, 16, 0.90, 197, 0, 0.10, 164);
  site.box(CONCRETE, 12, 0.92, 206.5, 0, 0.13, 168.75, true);
  site.rampZ(CONCRETE, 12, 0.90, 0, 51.5, 0.31, 65.5, 0.59, true);
  for (const x of [-4.1, 4.1]) {
    site.box(0xb1ad9d, 1.35, 0.025, 204, x, 0.603, 168, true);
  }

  site.box(GRAVEL, 142, 0.90, 7.6, -133, 0.12, 40);
  site.rampX(GRAVEL, 7.6, 0.90, 40, -62, 0.57, -51, 0.31);
  site.box(CONCRETE, 101, 1.20, 7.0, -254.5, -0.02, 40, true);
  for (const z of [36.65, 43.35]) {
    site.box(CONCRETE, 48, 0.52, 0.30, -281, 0.80, z);
  }
}

function buildHangar(site, lamps) {
  const z = 287;
  site.box(CONCRETE, 84, 0.90, 60, 0, 0.12, 292, true);
  site.box(CONCRETE, 49, 1.1, 37, 0, 0.35, z, true);
  site.box(IVORY, 43, 56, 31, 0, 28.85, z);
  site.box(STEEL, 44, 1.4, 32, 0, 57.3, z);
  site.box(DOOR, 23, 45, 0.45, 0, 23.5, z - 15.5);
  for (const x of [-11.6, -5.8, 0, 5.8, 11.6]) {
    site.box(STEEL, 0.40, 45, 0.56, x, 23.55, z - 15.56);
  }
  site.box(IVORY, 24, 1.2, 0.75, 0, 46.4, z - 15.6);
  for (const x of [-18, 18]) {
    site.box(CONCRETE, 3.1, 50, 0.40, x, 25.85, z - 15.5);
    lamps.box(WARM_LIGHT, 1.55, 0.65, 0.28, x, 8.1, z - 15.83);
  }
  lamps.box(WARM_LIGHT, 12, 0.18, 0.30, 0, 1.02, z - 15.82);
  site.box(IVORY, 13, 9.8, 17, 26, 5.4, z + 4);
  site.box(STEEL, 13.4, 0.6, 17.4, 26, 10.3, z + 4);
  site.cylinder(STEEL, 0.11, 0.22, 2.6, 16, 59.1, z, 8);
  lamps.sphere(RED_LIGHT, 0.27, 16, 60.55, z);
}

function buildTankFarm(site) {
  site.box(CONCRETE, 24, 0.90, 45, 110, 0.14, 18, true);
  for (const z of [7, 29]) {
    site.sphere(IVORY, 8.2, 110, 10.9, z);
    for (const dx of [-4.8, 4.8]) {
      for (const dz of [-4.8, 4.8]) {
        site.cylinder(STEEL, 0.30, 0.42, 6.4, 110 + dx, 3.65, z + dz, 8);
      }
    }
  }
  for (const x of [64, 75, 86, 97, 103]) {
    site.box(STEEL, 0.34, 3.6, 0.34, x, 1.65, 6);
    site.box(STEEL, 0.34, 3.6, 0.34, x, 1.65, 9);
    site.box(STEEL, 0.42, 0.28, 3.65, x, 3.35, 7.5);
  }
  for (const [z, color] of [[6.7, IVORY], [8.25, STEEL]]) {
    site.beam(color, 0.27, 0.27, new Vector3(63, 3.75, z), new Vector3(110, 3.75, z));
  }
}

function buildLightningMasts(site, lamps) {
  const offset = 45 / Math.SQRT2;
  const corners = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
  for (const x of [-offset, offset]) {
    for (const z of [-offset, offset]) {
      site.box(CONCRETE, 4.7, 0.45, 4.7, x, 0.4, z);
      const tiers = [0.57, 8, 16, 24, 32, 39].map(y => {
        const width = 1.57 - y * 0.032;
        return corners.map(([dx, dz]) => new Vector3(x + dx * width, y, z + dz * width));
      });
      for (let i = 0; i < corners.length; i++) {
        const next = (i + 1) % corners.length;
        site.beam(STEEL, 0.20, 0.08, tiers[0][i], tiers.at(-1)[i]);
        for (let tier = 1; tier < tiers.length; tier++) {
          site.beam(STEEL, 0.09, 0.09, tiers[tier][i], tiers[tier][next]);
          site.beam(STEEL, 0.075, 0.075, tiers[tier - 1][i], tiers[tier][next]);
        }
      }
      site.cylinder(STEEL, 0.08, 0.24, 3.4, x, 40.5, z, 8);
      lamps.sphere(RED_LIGHT, 0.23, x, 42.35, z);
    }
  }
}

function buildBunker(site, lamps) {
  const x = -174, z = 49;
  site.box(CONCRETE, 24, 0.90, 16, x, 0.13, z, true);
  site.box(CONCRETE, 20, 4.5, 12, x, 2.80, z);
  site.box(0x848578, 20.6, 0.6, 12.6, x, 5.25, z);
  site.box(DOOR, 2.7, 2.8, 0.25, x + 5, 2.00, z - 6);
  site.box(DOOR, 7.5, 0.75, 0.24, x - 3, 3.65, z - 6);
  lamps.box(WARM_LIGHT, 0.72, 0.26, 0.22, x + 5, 4.10, z - 6.13);

  site.cylinder(STEEL, 0.21, 0.34, 2.5, x - 5, 6.70, z);
  const profile = [[0, 0], [0.9, 0.13], [1.85, 0.57], [1.85, 0.65], [0.9, 0.22], [0, 0.09]];
  const dish = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 12);
  dish.rotateX(-0.70);
  site.add(dish, IVORY, x - 5, 8.45, z);
  site.beam(STEEL, 0.075, 0.075, new Vector3(x - 5, 8.45, z), new Vector3(x - 5, 9.25, z - 1));
}

export function createLaunchComplex(quality) {
  const group = new Group();
  group.name = 'Coastal launch complex';
  const textures = retainGroundTextures();
  const groundMaterial = new MeshStandardMaterial({
    vertexColors: true, roughness: 1, map: textures.terrain, bumpMap: textures.terrain, bumpScale: 0.13,
  });
  const siteMaterial = new MeshStandardMaterial({
    vertexColors: true, roughness: 0.83, map: textures.concrete, bumpMap: textures.concrete, bumpScale: 0.075,
  });
  const lampMaterial = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const island = new Mesh(buildIslandGeometry(), groundMaterial);
  island.name = 'Coastal island';

  const site = createBatch();
  const lamps = createBatch();
  buildApronAndRoads(site);
  buildHangar(site, lamps);
  buildTankFarm(site);
  buildLightningMasts(site, lamps);
  buildBunker(site, lamps);
  group.add(island, site.mesh(siteMaterial, 'Spaceport structures'), lamps.mesh(lampMaterial, 'Spaceport lamps'));
  let scatter;
  function setQuality({ scatter: density }) {
    if (density && !scatter) {
      scatter = buildCoastalScatter();
      group.add(...scatter);
    }
    for (const mesh of scatter ?? []) {
      mesh.count = Math.round(mesh.instanceMatrix.count * density);
      mesh.visible = mesh.count > 0;
    }
  }
  setQuality(quality ?? { scatter: 1 });

  return {
    group,
    setQuality,
    update(nightFactor) {
      lampMaterial.color.setScalar(0.04 + 0.96 * nightFactor);
    },
    dispose() {
      for (const mesh of group.children) {
        mesh.geometry.dispose();
        mesh.material.dispose();
        if (mesh.isInstancedMesh) mesh.dispose();
      }
      textures.release();
    },
  };
}
