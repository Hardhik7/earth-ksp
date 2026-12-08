import { BufferAttribute, BufferGeometry, CylinderGeometry, Group, Mesh } from 'three';

function buildRevolvedGeometry(rings, radialSegments) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const cols = radialSegments + 1;

  for (let j = 0; j < rings.length; j++) {
    const prev = rings[Math.max(0, j - 1)];
    const next = rings[Math.min(rings.length - 1, j + 1)];
    const dr = next.r - prev.r;
    const dy = next.y - prev.y;
    const nLen = Math.hypot(dy, dr) || 1;
    const nr = rings[j].r <= 1e-5 ? 0 : -dy / nLen;
    const ny = rings[j].r <= 1e-5 ? 1 : dr / nLen;

    for (let i = 0; i <= radialSegments; i++) {
      const u = i / radialSegments;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(ca * rings[j].r, rings[j].y, sa * rings[j].r);
      normals.push(ca * nr, ny, sa * nr);
      uvs.push(u, rings[j].t);
    }
  }

  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < radialSegments; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(indices);
  return geometry;
}

export function createBowCapGeometry(radialSegments = 48, axialSegments = 28) {
  const domeEnd = 0.56;
  const rings = Array.from({ length: axialSegments + 1 }, (_, j) => {
    const t = j / axialSegments;
    if (t <= domeEnd) {
      const u = t / domeEnd;
      const theta = u * Math.PI * 0.5;
      return { y: 0.58 * Math.cos(theta), r: Math.sin(theta), t };
    }
    const w = (t - domeEnd) / (1 - domeEnd);
    return { y: -1.18 * w, r: 1.0 + 0.36 * Math.pow(w, 1.35), t };
  });
  return buildRevolvedGeometry(rings, radialSegments);
}

export function createWakeGeometry(radialSegments = 44, axialSegments = 38) {
  const rings = Array.from({ length: axialSegments + 1 }, (_, j) => {
    const t = j / axialSegments;
    return { y: -t, r: 0.96 + 1.55 * Math.pow(t, 0.72), t };
  });
  return buildRevolvedGeometry(rings, radialSegments);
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

function addShell(group, top, bottom, height, y, material, x = 0) {
  const mesh = new Mesh(new CylinderGeometry(top, bottom, height, 28, 1, true), material);
  mesh.position.set(x, y, 0);
  mesh.renderOrder = 3.5;
  group.add(mesh);
}

export function stageHeatingShell(stage, stageAbove, material) {
  const group = new Group();
  const parts = layoutParts(stage);
  let y = 0;
  for (const type of ['engine', 'tank', 'shield', 'pod', 'chutes', 'nose', 'decoupler']) {
    for (const part of parts.filter(item => item.type === type)) {
      const pad = 0.05;
      const r = (type === 'decoupler'
        ? Math.min(stage.diameter, stageAbove?.diameter ?? stage.diameter)
        : type === 'nose'
          ? Math.min(stage.diameter, parts.find(item => item.type === 'pod')?.diameter ?? stage.diameter) * 0.45
          : part.diameter) / 2;
      if (type === 'nose') addShell(group, 0.08, r * 1.03 + pad, part.height * 1.02, y + part.height * 0.5, material);
      else if (type === 'pod') {
        addShell(group, r * 0.51 + pad, r * 1.03 + pad, part.height * 0.80, y + part.height * 0.44, material);
        addShell(group, r * 0.38 + pad, r * 0.51 + pad, part.height * 0.20, y + part.height * 0.91, material);
      } else if (['tank', 'decoupler', 'shield', 'chutes'].includes(type)) {
        addShell(group, r * 1.025 + pad, r * 1.025 + pad, part.height, y + part.height * 0.5, material);
      } else if (type === 'engine') {
        addShell(group, r * 0.78 + pad, r * 0.88 + pad, part.height * 0.68, y + part.height * 0.35, material);
      }
      y += part.height;
    }
  }
  if (stage.booster) {
    const { height: h, diameter } = stage.booster;
    const r = diameter / 2;
    const offset = stage.diameter / 2 + diameter * 0.43;
    for (const x of [-offset, offset]) {
      addShell(group, 0.06, r * 1.04 + 0.03, h * 0.16, h * 0.92, material, x);
      addShell(group, r * 1.03 + 0.03, r * 1.03 + 0.03, h * 0.76, h * 0.48, material, x);
    }
  }
  return group;
}
