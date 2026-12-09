import { partMeshes } from '../render/partMeshes.js';
import { disposeRocket } from '../render/rocketView.js';
import { mountIndex } from './placement.js';
import { tween } from './tween.js';

const origin = { x: 0, y: 0, z: 0 };

export function vabMeshes(parts) {
  return partMeshes(parts, origin);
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
        if (bright.emissive) bright.emissive.setHex(0x39e9a0);
        else bright.color.setHex(0xabffd7);
        tint.set(material, bright);
      }
      meshes.push({ mesh, material });
    });
    return { part, host, node, index: core.indexOf(host), meshes, y: tween(node.position.y) };
  });
  const coreViews = views.filter(({ part }) => !part.branch);
  function advance(now) {
    for (const { node, y } of views) {
      y.advance(now);
      node.position.y = y.value;
    }
    group.updateMatrixWorld(true);
  }
  return {
    group, parts, advance,
    get moving() { return views.some(({ y }) => y.moving); },
    intersect(ray) {
      const hit = ray.intersectObject(group)[0];
      return hit && { part: owners.get(hit.object), point: hit.point, normal: hit.face.normal };
    },
    positions() {
      return new Map(coreViews.map(({ part, node }) => [part.key, node.position.y]));
    },
    restorePositions(positions) {
      for (const { host, node, part, y } of views) {
        const previous = positions.get(host.key);
        if (previous !== undefined) node.position.y = part.y + previous - host.y;
        y.reset(node.position.y);
      }
    },
    openSlot(slot, height, now) {
      for (const { index, part, y } of views) {
        const next = part.y + (slot != null && index >= slot ? height : 0);
        if (now === undefined) y.reset(next);
        else y.aim(next, now);
      }
      if (now === undefined) advance(0);
    },
    liftAt(index) {
      const view = coreViews[Math.min(index, coreViews.length - 1)];
      return view ? view.y.value - view.part.y : 0;
    },
    highlight(hover, selected, stageKeys) {
      for (const { part, meshes } of views) {
        const active = stageKeys?.size ? stageKeys.has(part.key) : part === hover || (selected?.index != null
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
