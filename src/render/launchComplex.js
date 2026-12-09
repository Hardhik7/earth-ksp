import {
  BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLaunchIslandGeometry } from './launchIsland.js';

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

  function add(geometry, color, x, y, z) {
    geometry.translate(x, y, z);
    const rgb = new Color(color);
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) rgb.toArray(colors, i * 3);
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    pieces.push(geometry);
  }

  function box(color, width, height, depth, x, y, z) {
    add(new BoxGeometry(width, height, depth), color, x, y, z);
  }

  function cylinder(color, top, base, height, x, y, z, segments = 10) {
    add(new CylinderGeometry(top, base, height, segments), color, x, y, z);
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

  return { add, box, cylinder, sphere, beam, mesh };
}

function buildApronAndRoads(site) {
  // The existing round pad extends above this outer apron.
  site.cylinder(CONCRETE, 65, 67, 0.9, 0, -0.19, 0, 64);
  site.box(GRAVEL, 15, 0.70, 224.6, 0, 0.10, 164.5);
  site.box(CONCRETE, 12, 0.76, 225, 0, 0.10, 164.5);
  for (const x of [-4.1, 4.1]) {
    site.box(0xb1ad9d, 1.35, 0.025, 212, x, 0.49, 165);
  }

  site.box(GRAVEL, 152, 0.72, 7, -128, 0.10, 40);
  site.box(CONCRETE, 101, 2.1, 7, -254.5, -0.59, 40);
  for (const z of [36.65, 43.35]) {
    site.box(CONCRETE, 48, 0.52, 0.30, -281, 0.68, z);
  }
}

function buildHangar(site, lamps) {
  const z = 287;
  site.box(CONCRETE, 49, 1.1, 37, 0, 0.25, z);
  site.box(IVORY, 43, 56, 31, 0, 28.75, z);
  site.box(STEEL, 44, 1.4, 32, 0, 57.2, z);
  site.box(DOOR, 23, 45, 0.45, 0, 23.4, z - 15.5);
  for (const x of [-11.6, -5.8, 0, 5.8, 11.6]) {
    site.box(STEEL, 0.40, 45, 0.56, x, 23.45, z - 15.56);
  }
  site.box(IVORY, 24, 1.2, 0.75, 0, 46.3, z - 15.6);
  for (const x of [-18, 18]) {
    site.box(CONCRETE, 3.1, 50, 0.40, x, 25.75, z - 15.5);
    lamps.box(WARM_LIGHT, 1.55, 0.65, 0.28, x, 8, z - 15.83);
  }
  lamps.box(WARM_LIGHT, 12, 0.18, 0.30, 0, 0.92, z - 15.82);
  site.box(IVORY, 13, 9.8, 17, 26, 5.1, z + 4);
  site.box(STEEL, 13.4, 0.6, 17.4, 26, 10, z + 4);
  site.cylinder(STEEL, 0.11, 0.22, 2.6, 16, 59, z, 8);
  lamps.sphere(RED_LIGHT, 0.27, 16, 60.45, z);
}

function buildTankFarm(site) {
  site.box(CONCRETE, 24, 0.78, 45, 110, 0.13, 18);
  for (const z of [7, 29]) {
    site.sphere(IVORY, 8.2, 110, 10.8, z);
    for (const dx of [-4.8, 4.8]) {
      for (const dz of [-4.8, 4.8]) {
        site.cylinder(STEEL, 0.30, 0.42, 6.4, 110 + dx, 3.55, z + dz, 8);
      }
    }
  }
  for (const x of [64, 75, 86, 97, 103]) {
    site.box(STEEL, 0.34, 3.4, 0.34, x, 1.72, 6);
    site.box(STEEL, 0.34, 3.4, 0.34, x, 1.72, 9);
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
  site.box(CONCRETE, 20, 4.5, 12, x, 2.35, z);
  site.box(0x848578, 20.6, 0.6, 12.6, x, 4.8, z);
  site.box(DOOR, 2.7, 2.8, 0.25, x + 5, 1.8, z - 6);
  site.box(DOOR, 7.5, 0.75, 0.24, x - 3, 3.2, z - 6);
  lamps.box(WARM_LIGHT, 0.72, 0.26, 0.22, x + 5, 3.65, z - 6.13);

  site.cylinder(STEEL, 0.21, 0.34, 2.5, x - 5, 6.25, z);
  const profile = [[0, 0], [0.9, 0.13], [1.85, 0.57], [1.85, 0.65], [0.9, 0.22], [0, 0.09]];
  const dish = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 12);
  dish.rotateX(-0.70);
  site.add(dish, IVORY, x - 5, 8, z);
  site.beam(STEEL, 0.075, 0.075, new Vector3(x - 5, 8, z), new Vector3(x - 5, 8.8, z - 1));
}

export function createLaunchComplex() {
  const group = new Group();
  group.name = 'Coastal launch complex';
  const groundMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  const siteMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.83 });
  const lampMaterial = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const island = new Mesh(buildLaunchIslandGeometry(), groundMaterial);
  island.name = 'Coastal island';

  const site = createBatch();
  const lamps = createBatch();
  buildApronAndRoads(site);
  buildHangar(site, lamps);
  buildTankFarm(site);
  buildLightningMasts(site, lamps);
  buildBunker(site, lamps);
  group.add(island, site.mesh(siteMaterial, 'Spaceport structures'), lamps.mesh(lampMaterial, 'Spaceport lamps'));

  return {
    group,
    update(nightFactor) {
      lampMaterial.color.setScalar(0.04 + 0.96 * nightFactor);
    },
    dispose() {
      groundMaterial.dispose();
      siteMaterial.dispose();
      lampMaterial.dispose();
    },
  };
}
