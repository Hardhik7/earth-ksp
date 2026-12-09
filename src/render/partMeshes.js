import { hullProfile } from '../rocket/hull.js';
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, TorusGeometry } from 'three';

const paint = (color, metalness = 0.15) => new MeshStandardMaterial({ color, metalness, roughness: 0.48 });
const ivory = paint(0xe3ece8);
const graphite = paint(0x20303c);
const steel = paint(0x889da7, 0.55);
const amber = paint(0xe88a3b);
const teal = paint(0x358d87);
const windowPaint = paint(0x315a75, 0.6);

function cylinder(group, top, bottom, height, y, material, x = 0) {
  const mesh = new Mesh(new CylinderGeometry(top, bottom, height, 32), material);
  mesh.position.set(x, y, 0);
  group.add(mesh);
  return mesh;
}

const finishes = { ivory, graphite, steel, amber, window: windowPaint };

export function partMeshes(parts, pivot) {
  const group = new Group();
  group.userData.legs = [];
  for (const part of parts) {
    if (part.height === 0 && part.type !== 'landing_legs' && part.id !== 'capsule-mount') continue;
    const node = new Group();
    node.name = part.key;
    node.position.set(part.x - pivot.x, part.y - pivot.y, part.z - pivot.z);
    if (part.outward) node.rotation.y = -Math.atan2(part.outward.z, part.outward.x);
    const r = part.diameter / 2, h = part.height;
    group.add(node);
    if (part.id === 'capsule-mount') {
      const ring = new Mesh(new TorusGeometry(r, 0.065, 8, 32), amber);
      ring.rotation.x = Math.PI / 2;
      node.add(ring);
    } else if (part.type === 'radial_decoupler' || part.type === 'fin') {
      const fin = part.type === 'fin';
      const mesh = new Mesh(new BoxGeometry(fin ? part.diameter : 0.33, h, fin ? 0.08 : 0.50), fin ? steel : amber);
      if (fin) mesh.position.x = r;
      node.add(mesh);
    } else if (part.type === 'landing_legs') {
      const hinge = new Group();
      node.add(hinge);
      cylinder(hinge, 0.085, 0.07, part.reach, -part.reach / 2, steel);
      cylinder(hinge, 0.23, 0.33, 0.16, -part.reach, graphite);
      hinge.rotation.z = 2.95;
      group.userData.legs.push(hinge);
    } else {
      for (const [top, bottom, size, center, finish] of hullProfile(part)) {
        const material = finish === 'stripe' ? (part.fuelType === 'methalox' ? teal : amber) : finishes[finish];
        cylinder(node, r * top, r * bottom, h * size, h * (center - 0.5), material);
      }
    }
    node.traverse(item => { item.userData.partKey = part.key; });
  }
  return group;
}
