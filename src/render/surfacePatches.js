import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { rotateEarth } from '../physics/earthFrame.js';
import { add, dot, length, scale, sub, vec } from '../physics/vectors.js';

const GRID = 16;
const MAX_LEVEL = 16;
const faces = [
  [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)],
  [vec(-1, 0, 0), vec(0, 0, 1), vec(0, 1, 0)],
  [vec(0, 1, 0), vec(0, 0, 1), vec(1, 0, 0)],
  [vec(0, -1, 0), vec(1, 0, 0), vec(0, 0, 1)],
  [vec(0, 0, 1), vec(1, 0, 0), vec(0, 1, 0)],
  [vec(0, 0, -1), vec(0, 1, 0), vec(1, 0, 0)],
];

function point(face, u, v, radius) {
  const p = add(face[0], add(scale(face[1], u), scale(face[2], v)));
  return scale(p, radius / length(p));
}

function makeTile(face, u, v, size, level, radius) {
  return { face, u, v, size, level, radius, anchor: point(face, u + size / 2, v + size / 2, radius) };
}

function patchGeometry(tile) {
  const { face, u, v, size, anchor, radius } = tile;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const centerU = Math.atan2(-anchor.z, anchor.x) / (2 * Math.PI) + 0.5;
  const cellWidth = radius * size / GRID;
  const skirt = Math.max(0.02, 2 * cellWidth ** 2 / radius);

  function vertex(i, j, depth) {
    const p = point(face, u + size * i / GRID, v + size * j / GRID, radius);
    const normal = scale(p, 1 / radius);
    const offset = sub(scale(p, 1 - depth / radius), anchor);
    const longitude = Math.hypot(normal.x, normal.z) < 1e-12
      ? centerU : Math.atan2(-normal.z, normal.x) / (2 * Math.PI) + 0.5;
    uvs.push(longitude + Math.round(centerU - longitude), Math.asin(normal.y) / Math.PI + 0.5);
    positions.push(offset.x, offset.y, offset.z);
    normals.push(normal.x, normal.y, normal.z);
    return positions.length / 3 - 1;
  }

  const gridIndex = (i, j) => j * (GRID + 1) + i;
  for (let j = 0; j <= GRID; j++) {
    for (let i = 0; i <= GRID; i++) {
      const a = vertex(i, j, 0);
      if (i < GRID && j < GRID) indices.push(a, a + 1, a + GRID + 1, a + 1, a + GRID + 2, a + GRID + 1);
    }
  }

  // Inward skirts cover the chord gaps between neighbors of different resolution.
  for (const edge of [i => [i, 0], i => [GRID, i], i => [GRID - i, GRID], i => [0, GRID - i]]) {
    let lastTop;
    let lastBottom;
    for (let i = 0; i <= GRID; i++) {
      const coord = edge(i);
      const top = gridIndex(...coord);
      const bottom = vertex(...coord, skirt);
      if (i > 0) indices.push(lastTop, bottom, top, lastTop, lastBottom, bottom);
      lastTop = top;
      lastBottom = bottom;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

export function createSurfacePatches(scene, material, radius = EARTH_RADIUS) {
  const roots = faces.map(face => makeTile(face, -1, -1, 2, 0, radius));
  let visible = new Set();
  let next = new Set();
  const cache = new Set();
  let cosAngle = 1, sinAngle = 0;

  function visit(tile, cameraPosition, cameraDirection, horizon, origin, next, angle) {
    const reach = radius * tile.size / Math.SQRT2;
    if (dot(tile.anchor, cameraDirection) + reach < horizon) return;
    const distance = Math.hypot(tile.anchor.x - cameraPosition.x, tile.anchor.y - cameraPosition.y, tile.anchor.z - cameraPosition.z);
    const threshold = radius * tile.size * (tile.split ? 2.65 : 2.3);
    tile.split = tile.level < 2 || (tile.level < MAX_LEVEL && distance < threshold);
    if (tile.split) {
      const half = tile.size / 2;
      tile.children ??= [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => (
        makeTile(tile.face, tile.u + i * half, tile.v + j * half, half, tile.level + 1, radius)
      ));
      for (const child of tile.children) visit(child, cameraPosition, cameraDirection, horizon, origin, next, angle);
      return;
    }
    if (!tile.mesh) {
      tile.mesh = new Mesh(patchGeometry(tile), material);
      cache.add(tile);
    }
    if (!visible.has(tile)) scene.add(tile.mesh);
    const { x, y, z } = tile.anchor;
    tile.mesh.position.set(cosAngle * x + sinAngle * z - origin.x, y - origin.y, cosAngle * z - sinAngle * x - origin.z);
    tile.mesh.rotation.y = angle;
    next.add(tile);
  }

  const update = (inertialCamera, origin, angle = 0) => {
    cosAngle = Math.cos(angle);
    sinAngle = Math.sin(angle);
    const cameraPosition = rotateEarth(inertialCamera, -angle);
    next.clear();
    const cameraDistance = length(cameraPosition);
    const cameraDirection = scale(cameraPosition, 1 / cameraDistance);
    const horizon = radius ** 2 / cameraDistance;
    for (const root of roots) visit(root, cameraPosition, cameraDirection, horizon, origin, next, angle);
    for (const tile of visible) {
      if (!next.has(tile)) {
        scene.remove(tile.mesh);
        cache.delete(tile);
        cache.add(tile);
      }
    }
    const previous = visible;
    visible = next;
    next = previous;
    if (cache.size > 1800) {
      for (const tile of cache) {
        if (cache.size <= 1800) break;
        if (visible.has(tile)) continue;
        tile.mesh.geometry.dispose();
        tile.mesh = null;
        cache.delete(tile);
      }
    }
  };
  update.dispose = () => {
    for (const tile of cache) {
      tile.mesh.removeFromParent();
      tile.mesh.geometry.dispose();
      tile.mesh = null;
    }
    cache.clear();
    visible.clear();
    next.clear();
  };
  return update;
}
