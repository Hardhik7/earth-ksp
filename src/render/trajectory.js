import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, LineSegments } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { keplerArc } from '../physics/kepler.js';
import { orbitalElements } from '../physics/orbit.js';
import { length } from '../physics/vectors.js';
import { pickArc } from './mapPicking.js';
import { createNodeMarker } from './nodeMarker.js';

export function mapFrame(snapshot, active) {
  const orbit = active ? orbitalElements(snapshot) : null;
  const node = active ? snapshot.maneuver : null;
  const openRadius = Math.max(EARTH_RADIUS * 3, length(snapshot.position) * 1.16);
  const extent = orbit?.bound ? orbit.apo : orbit ? openRadius : length(snapshot.position);
  const predictedExtent = node?.predicted?.bound ? node.predicted.apo : node ? openRadius : 0;
  return { active, orbit, node, openRadius, extent: Math.max(EARTH_RADIUS, extent, Math.min(predictedExtent, extent * 3)) };
}

function makeLine(scene, count, color, dashed) {
  const geometry = new BufferGeometry();
  const vertices = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', vertices);
  const material = new LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false });
  const line = dashed ? new LineSegments(geometry, material) : new Line(geometry, material);
  line.frustumCulled = false;
  line.renderOrder = dashed ? 4.1 : 4;
  const ghost = line.clone();
  ghost.material = material.clone();
  ghost.material.depthTest = false;
  ghost.material.opacity = 0.23;
  scene.add(ghost, line);
  return (points, origin) => {
    line.visible = ghost.visible = Boolean(points);
    if (!points) return;
    for (const [i, p] of points.entries()) vertices.setXYZ(i, p.x - origin.x, p.y - origin.y, p.z - origin.z);
    vertices.needsUpdate = true;
  };
}

const sample = (arc, count) => Array.from({ length: count }, (_, i) => arc(i / (count - 1)).position);

export function createTrajectory(scene) {
  const current = makeLine(scene, 385, 0x83eadb, false);
  const predicted = makeLine(scene, 192, 0xffbf75, true);
  const marker = createNodeMarker(scene);
  let arc, points, epoch, closed;
  let cachedBurn, burnPoints;

  function draw(map, snapshot, markerScale) {
    const { orbit, node, openRadius } = map;
    const origin = snapshot.position;
    closed = orbit?.bound;
    arc = orbit && keplerArc(snapshot, closed, openRadius);
    points = arc && sample(arc, 385);
    epoch = snapshot.time;
    current(points, origin);
    if (node?.postBurn !== cachedBurn) {
      cachedBurn = node?.postBurn;
      const radius = node && Math.max(EARTH_RADIUS * 3, length(node.position) * 1.16);
      burnPoints = node?.predicted && sample(keplerArc(cachedBurn, node.predicted.bound, radius), 192);
    }
    predicted(burnPoints, origin);
    marker(node, origin, markerScale);
  }

  function pick(project, x, y) {
    if (!points) return null;
    const fraction = pickArc(points, project, x, y);
    if (fraction === null) return null;
    const dt = arc(fraction === 0 && closed ? 1 : fraction).time;
    return dt > 0 ? epoch + dt : null;
  }
  return { draw, pick };
}
