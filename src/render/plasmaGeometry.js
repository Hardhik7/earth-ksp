import { BufferAttribute, CylinderGeometry, Group, Mesh } from 'three';

const PART_ORDER = ['engine', 'tank', 'shield', 'pod', 'chutes', 'nose', 'decoupler'];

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

function layoutParts(stage) {
  if (stage.parts) return stage.parts;
  const upper = !stage.decoupler;
  return [
    { id: upper ? 'vacuum' : 'sea-level', type: 'engine', height: 2.6 },
    { id: 'kerolox-large', type: 'tank', height: stage.height - (upper ? 9.6 : 3.15) },
    upper ? { type: 'pod', height: 7 } : { type: 'decoupler', height: 0.55 },
  ].map(part => ({ ...part, diameter: stage.diameter }));
}

function stageShellSpecs(stage, stageAbove, yOffset = 0) {
  const specs = [];
  const parts = layoutParts(stage);
  let y = yOffset;
  for (const type of PART_ORDER) {
    for (const part of parts.filter(item => item.type === type)) {
      const r = (type === 'decoupler'
        ? Math.min(stage.diameter, stageAbove?.diameter ?? stage.diameter)
        : type === 'nose'
          ? Math.min(stage.diameter, parts.find(item => item.type === 'pod')?.diameter ?? stage.diameter) * 0.45
          : part.diameter) / 2;
      if (type === 'nose') {
        specs.push({ x: 0, rTop: 0.05, rBottom: r, height: part.height, yCenter: y + part.height * 0.5 });
      } else if (type === 'pod') {
        specs.push({ x: 0, rTop: r * 0.49, rBottom: r, height: part.height * 0.78, yCenter: y + part.height * 0.44 });
        specs.push({ x: 0, rTop: r * 0.36, rBottom: r * 0.49, height: part.height * 0.18, yCenter: y + part.height * 0.91 });
      } else if (type === 'shield') {
        specs.push({ x: 0, rTop: r, rBottom: r * 0.89, height: part.height, yCenter: y + part.height * 0.5 });
      } else if (type === 'chutes') {
        specs.push({ x: 0, rTop: r * 0.81, rBottom: r, height: part.height, yCenter: y + part.height * 0.5 });
      } else if (type === 'tank' || type === 'decoupler') {
        specs.push({ x: 0, rTop: r, rBottom: r, height: part.height, yCenter: y + part.height * 0.5 });
      } else if (type === 'engine') {
        specs.push({ x: 0, rTop: r * 0.92, rBottom: r * 0.92, height: part.height * 0.34, yCenter: y + part.height * 0.83 });
        specs.push({
          x: 0,
          rTop: r * 0.38,
          rBottom: r * (part.id === 'vacuum' ? 0.9 : 0.71),
          height: part.height * 0.68,
          yCenter: y + part.height * 0.35,
        });
      }
      y += part.height;
    }
  }
  if (stage.booster) {
    const { height: h, diameter } = stage.booster;
    const r = diameter / 2;
    const offset = stage.diameter / 2 + diameter * 0.43;
    for (const x of [-offset, offset]) {
      specs.push({ x, rTop: 0.04, rBottom: r, height: h * 0.14, yCenter: yOffset + h * 0.93 });
      specs.push({ x, rTop: r, rBottom: r, height: h * 0.77, yCenter: yOffset + h * 0.48 });
    }
  }
  return specs;
}

export function stageHeatingShell(stage, stageAbove, materials) {
  const matList = Array.isArray(materials) ? materials : [materials];
  const group = new Group();
  for (const spec of stageShellSpecs(stage, stageAbove, 0)) {
    const geom = new CylinderGeometry(spec.rTop, spec.rBottom, spec.height, 28, 1, false);
    buildWeldedNormalAttribute(geom);
    for (let k = 0; k < matList.length; k++) {
      const mesh = new Mesh(geom, matList[k]);
      mesh.position.set(spec.x, spec.yCenter, 0);
      mesh.renderOrder = 3.5 + k * 0.02;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
  return group;
}

function mirrorBranch(srcNode, dstParent, materials, pairs) {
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

export function computeVehicleExtent(vehicle, activeStage = 0) {
  let height = 0;
  let radius = 0.5;
  for (let i = activeStage; i < vehicle.length; i++) {
    const stage = vehicle[i];
    height += stage.height;
    const r = stage.diameter * 0.5;
    radius = Math.max(radius, r);
    if (stage.booster) {
      radius = Math.max(radius, r + stage.booster.diameter * 0.93);
    }
  }
  const safeHeight = Math.max(1, height);
  return { centerY: safeHeight * 0.5, radius, height: safeHeight };
}

export function buildActiveHullPrimitives(vehicle, activeStage = 0) {
  const primitives = [];
  let stackY = 0;
  for (let i = activeStage; i < vehicle.length; i++) {
    const stage = vehicle[i];
    for (const spec of stageShellSpecs(stage, vehicle[i + 1], stackY)) {
      primitives.push({
        x: spec.x,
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
