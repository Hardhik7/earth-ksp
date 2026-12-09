import { Group, Mesh, MeshBasicMaterial, TorusGeometry } from 'three';
import { partMeshes } from '../render/partMeshes.js';
import { disposeRocket } from '../render/rocketView.js';
import { mountIndex } from './placement.js';

const origin = { x: 0, y: 0, z: 0 };
const releaseInk = new MeshBasicMaterial({ color: 0xe0ab62 });

export function vabMeshes(parts) {
  const group = partMeshes(parts, origin);
  for (const part of parts.filter(p => p.id === 'capsule-mount')) {
    const node = new Group();
    node.name = part.key;
    node.position.set(part.x, part.y, part.z);
    const ring = new Mesh(new TorusGeometry(part.diameter / 2, 0.065, 8, 32), releaseInk);
    ring.rotation.x = Math.PI / 2;
    node.add(ring);
    group.add(node);
  }
  return group;
}

export function craftModel(vehicle) {
  const parts = vehicle.flatMap(stage => stage.nodes);
  const byKey = new Map(parts.map(part => [part.key, part]));
  const core = parts.filter(part => !part.branch);
  const group = vabMeshes(parts);
  const owners = new Map(), tint = new Map();
  const views = group.children.map(node => {
    const part = byKey.get(node.name);
    let host = part;
    while (host.branch) host = byKey.get(host.parent);
    const meshes = [];
    node.traverse(mesh => {
      if (!mesh.isMesh) return;
      owners.set(mesh, part);
      const material = mesh.material;
      if (!tint.has(material)) {
        const bright = material.clone();
        if (bright.emissive) bright.emissive.setHex(0x416457);
        else bright.color.setHex(0xabffd7);
        tint.set(material, bright);
      }
      meshes.push({ mesh, material });
    });
    return { part, node, index: core.indexOf(host), meshes };
  });
  return {
    group, parts,
    intersect(ray) {
      const hit = ray.intersectObject(group)[0];
      return hit && { part: owners.get(hit.object), point: hit.point, normal: hit.face.normal };
    },
    openSlot(slot, height) {
      for (const { index, node, part } of views) node.position.y = part.y + (slot != null && index >= slot ? height : 0);
      group.updateMatrixWorld(true);
    },
    highlight(hover, selected) {
      for (const { part, meshes } of views) {
        const active = part === hover || (selected?.index != null
          ? mountIndex(part) === selected.index : part.key === selected?.key);
        for (const { mesh, material } of meshes) mesh.material = active ? tint.get(material) : material;
      }
    },
    dispose() {
      for (const material of tint.values()) material.dispose();
      disposeRocket(group);
    },
  };
}
