import { hullProfile } from '../rocket/hull.js';
import { BufferAttribute, CylinderGeometry, Group, Mesh } from 'three';


export function buildWeldedNormalAttribute(geometry) {
  if (!geometry) return null;
  const existing = geometry.getAttribute('aSmoothNormal');
  if (existing) return existing;

  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return null;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const normAttr = geometry.getAttribute('normal');
  const count = posAttr.count;

  const sums = new Map();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1e4)},${Math.round(posAttr.getY(i) * 1e4)},${Math.round(posAttr.getZ(i) * 1e4)}`;
    let acc = sums.get(key);
    if (!acc) {
      acc = [0, 0, 0];
      sums.set(key, acc);
    }
    acc[0] += normAttr.getX(i);
    acc[1] += normAttr.getY(i);
    acc[2] += normAttr.getZ(i);
  }

  const smooth = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1e4)},${Math.round(posAttr.getY(i) * 1e4)},${Math.round(posAttr.getZ(i) * 1e4)}`;
    const acc = sums.get(key);
    const sx = acc[0];
    const sy = acc[1];
    const sz = acc[2];
    const len = Math.hypot(sx, sy, sz);
    const base = i * 3;
    if (len > 1e-8) {
      smooth[base] = sx / len;
      smooth[base + 1] = sy / len;
      smooth[base + 2] = sz / len;
    } else {
      smooth[base] = normAttr.getX(i);
      smooth[base + 1] = normAttr.getY(i);
      smooth[base + 2] = normAttr.getZ(i);
    }
  }

  const attr = new BufferAttribute(smooth, 3);
  geometry.setAttribute('aSmoothNormal', attr);
  return attr;
}

function stageShellSpecs(stage, stageAbove, yOffset = 0) {
  return stage.nodes.flatMap(p => hullProfile(p).filter(() => p.height > 0).map(([top, bottom, h, y]) => ({
    x: p.x, z: p.z, rTop: p.diameter * top / 2, rBottom: p.diameter * bottom / 2,
    height: p.height * h, yCenter: p.y - stage.base + yOffset + p.height * (y - 0.5),
  })));
}

export function stageHeatingShell(stage, stageAbove, materials) {
  const matList = Array.isArray(materials) ? materials : [materials];
  const group = new Group();
  for (const spec of stageShellSpecs(stage, stageAbove, 0)) {
    const geom = new CylinderGeometry(spec.rTop, spec.rBottom, spec.height, 28, 1, false);
    buildWeldedNormalAttribute(geom);
    for (let k = 0; k < matList.length; k++) {
      const mesh = new Mesh(geom, matList[k]);
      mesh.position.set(spec.x, spec.yCenter, spec.z);
      mesh.renderOrder = 3.5 + k * 0.02;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
  return group;
}

function mirrorBranch(srcNode, dstParent, materials, pairs) {
  if (srcNode.userData.skipPlasmaMirror) return;
  const dst = new Group();
  if (srcNode.isMesh && srcNode.geometry) {
    buildWeldedNormalAttribute(srcNode.geometry);
    for (let k = 0; k < materials.length; k++) {
      const layer = new Mesh(srcNode.geometry, materials[k]);
      layer.renderOrder = 3.5 + k * 0.02;
      layer.frustumCulled = false;
      dst.add(layer);
    }
  }
  dst.visible = srcNode.visible;
  dst.position.copy(srcNode.position);
  dst.quaternion.copy(srcNode.quaternion);
  dst.scale.copy(srcNode.scale);
  dstParent.add(dst);
  pairs.push({ src: srcNode, dst });

  const children = srcNode.children;
  for (let i = 0; i < children.length; i++) {
    mirrorBranch(children[i], dst, materials, pairs);
  }
}

export function createConformalMirror(rocketGroup, materials) {
  const matList = Array.isArray(materials) ? materials : [materials];
  const group = new Group();
  const pairs = [];
  const children = rocketGroup.children;
  for (let i = 0; i < children.length; i++) {
    mirrorBranch(children[i], group, matList, pairs);
  }
  return { group, pairs };
}

export function syncConformalMirror(pairs) {
  for (let i = 0; i < pairs.length; i++) {
    const { src, dst } = pairs[i];
    dst.visible = src.visible;
    dst.position.copy(src.position);
    dst.quaternion.copy(src.quaternion);
    dst.scale.copy(src.scale);
  }
}

const extentCache = new WeakMap();

export function computeVehicleExtent(vehicle, activeStage = 0) {
  let stages = extentCache.get(vehicle);
  if (!stages) {
    stages = [];
    extentCache.set(vehicle, stages);
  }
  if (stages[activeStage]) return stages[activeStage];
  let height = 0;
  let radius = 0.5;
  for (let i = activeStage; i < vehicle.length; i++) {
    const stage = vehicle[i];
    height += stage.height;
    const r = stage.diameter * 0.5;
    radius = Math.max(radius, r);
    for (const p of stage.nodes) radius = Math.max(radius, Math.hypot(p.x, p.z) + p.diameter / 2);
  }
  const safeHeight = Math.max(1, height);
  return stages[activeStage] = { centerY: safeHeight * 0.5, radius, height: safeHeight };
}

export function buildActiveHullPrimitives(vehicle, activeStage = 0) {
  const primitives = [];
  let stackY = 0;
  for (let i = activeStage; i < vehicle.length; i++) {
    const stage = vehicle[i];
    for (const spec of stageShellSpecs(stage, vehicle[i + 1], stackY)) {
      primitives.push({
        x: spec.x, z: spec.z,
        yBase: spec.yCenter - spec.height * 0.5,
        height: spec.height,
        rBottom: spec.rBottom,
        rTop: spec.rTop,
      });
    }
    stackY += stage.height;
  }
  return primitives;
}
