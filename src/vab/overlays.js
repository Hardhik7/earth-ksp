import { AdditiveBlending, Group, Mesh, MeshBasicMaterial, MeshPhongMaterial, SphereGeometry, Vector3 } from 'three';
import { disposeRocket } from '../render/rocketView.js';
import { vabMeshes } from './model.js';

const ink = (color, opacity) => new MeshBasicMaterial({
  color, transparent: true, opacity, depthWrite: false, depthTest: false,
});
const idle = ink(0x54f3a4, 0.7), lit = ink(0xb1ff95, 0.98);
const halo = ink(0x57ffac, 0.13);
halo.blending = AdditiveBlending;
const sphere = new SphereGeometry(1, 16, 12);

export function nodeMarkers(scene, nodes) {
  const group = new Group();
  scene.add(group);
  const markers = nodes.map(node => {
    const mesh = new Mesh(sphere, idle);
    const glow = new Mesh(sphere, halo);
    glow.scale.setScalar(1.6);
    glow.renderOrder = 21;
    mesh.add(glow);
    mesh.renderOrder = 22;
    group.add(mesh);
    return { ...node, mesh };
  });
  const position = new Vector3(), right = new Vector3();
  function project(camera, width, height, slot, liftAt, upperFace) {
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    return markers.map((node, i) => {
      const { mesh } = node;
      const face = node.index === nodes.length - 1 || (node.index === slot && !upperFace)
        ? node.index - 1 : node.index;
      mesh.position.set(0, node.y + (face >= 0 ? liftAt(face) : 0), 0);
      const depth = -position.copy(mesh.position).applyMatrix4(camera.matrixWorldInverse).z;
      const pixel = 2 * depth * Math.tan(camera.fov * Math.PI / 360) / height;
      // A massless capsule release has two coincident faces. Fan their handles
      // apart on screen so both blueprint slots are reachable.
      let first = i;
      while (first && Math.abs(nodes[first - 1].y - node.y) < 1e-7) first--;
      mesh.position.addScaledVector(right, (i - first) * 14 * pixel);
      mesh.scale.setScalar(pixel * (node.index === slot ? 6 : 4));
      mesh.material = node.index === slot ? lit : idle;
      position.copy(mesh.position).project(camera);
      return { index: node.index, x: (position.x + 1) * width / 2, y: (1 - position.y) * height / 2 };
    });
  }
  return { group, project, dispose() { group.removeFromParent(); } };
}

export function placementGhost(scene) {
  const material = new MeshPhongMaterial({ transparent: true, opacity: 0.48, shininess: 32,
    depthTest: false, depthWrite: false, emissiveIntensity: 0.55 });
  let model, signature;
  function show(parts, identity, translation, valid) {
    if (!model || signature !== identity) {
      if (model) disposeRocket(model);
      signature = identity;
      model = vabMeshes(parts);
      model.traverse(mesh => {
        if (mesh.isMesh) { mesh.material = material; mesh.renderOrder = 20; }
      });
      scene.add(model);
    }
    const byKey = new Map(parts.map(part => [part.key, part]));
    for (const node of model.children) {
      const part = byKey.get(node.name);
      node.position.set(part.x, part.y, part.z);
      if (part.outward) node.rotation.y = -Math.atan2(part.outward.z, part.outward.x);
    }
    material.color.setHex(valid ? 0x7affc1 : 0xff9288);
    material.emissive.copy(material.color);
    model.position.copy(translation);
    model.visible = true;
  }
  return { show, hide() { if (model) model.visible = false; }, dispose() {
    if (model) disposeRocket(model);
    material.dispose();
  } };
}
