import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, LineSegments } from 'three';
import { bodyRadius, moonAt } from '../physics/bodies.js';
import { MOON_ORBIT_RADIUS, MOON_SOI } from '../physics/constants.js';
import { predictEncounter } from '../physics/encounter.js';
import { inboundCrossingTime, keplerArc, outboundCrossingTime } from '../physics/kepler.js';
import { orbitalElements } from '../physics/orbit.js';
import { add, length, vec } from '../physics/vectors.js';
import { pickArc } from './mapPicking.js';
import { createNodeMarker } from './nodeMarker.js';

export function mapFrame(snapshot, active, focus = 'Rocket') {
  const relative = snapshot.relative;
  const moon = moonAt(snapshot.time);
  const lunar = relative.dominantBody === 'moon';
  const center = lunar ? moon.position : vec();
  const radius = bodyRadius(relative.dominantBody);
  const orbit = active ? orbitalElements(relative) : null;
  const node = active ? snapshot.maneuver : null;
  const encounter = active && predictEncounter(relative, snapshot.time);
  const openRadius = Math.max(radius * 3, length(relative.position) * 1.16,
    encounter || node?.encounter ? MOON_ORBIT_RADIUS * 1.5 : 0);
  const pathExtent = orbit?.bound ? orbit.apo : orbit ? openRadius : length(relative.position);
  const predictedExtent = node?.predicted?.bound ? node.predicted.apo : node ? openRadius : 0;
  const shipExtent = Math.max(radius, Math.min(Math.max(pathExtent, predictedExtent),
    lunar ? MOON_SOI : MOON_ORBIT_RADIUS * 1.5));
  const extent = focus === 'Earth' ? MOON_ORBIT_RADIUS * 1.14 : focus === 'Moon'
    ? (lunar ? shipExtent : MOON_SOI * 1.15) : shipExtent;
  const focusPosition = focus === 'Rocket' ? snapshot.position : focus === 'Moon' ? moon.position : vec();
  return { active, orbit, node, openRadius, extent, encounter, relative, center, moon, focus, focusPosition };
}

// Trim the displayed patch at the same encounter epoch used by navigation.
// Each visible sample retains its original Kepler flight time for picking.
function mapArc(state, orbit, outer, center, limit) {
  const arc = keplerArc(state, orbit.bound, outer);
  if (state.dominantBody === 'moon') limit = Math.min(limit, outboundCrossingTime(state, MOON_SOI),
    inboundCrossingTime(state, bodyRadius('moon')));
  let end = 1;
  if (arc(1).time > limit) {
    let low = 0;
    for (let i = 0; i < 45; i++) {
      const mid = (low + end) / 2;
      if (arc(mid).time > limit) end = mid;
      else low = mid;
    }
  }
  return (fraction, out) => {
    const point = arc(fraction * end, out);
    point.position.x += center.x;
    point.position.y += center.y;
    point.position.z += center.z;
    return point;
  };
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
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      vertices.setXYZ(i, p.x - origin.x, p.y - origin.y, p.z - origin.z);
    }
    vertices.needsUpdate = true;
  };
}

function sampler(count) {
  const points = Array.from({ length: count }, () => vec());
  const result = { position: null };
  return arc => {
    for (let i = 0; i < count; i++) {
      result.position = points[i];
      arc(i / (count - 1), result);
    }
    return points;
  };
}

export function createTrajectory(scene) {
  const current = makeLine(scene, 385, 0x83eadb, false);
  const predicted = makeLine(scene, 192, 0xffbf75, true);
  const marker = createNodeMarker(scene);
  const sampleCurrent = sampler(385), samplePredicted = sampler(192);
  let arc, points, epoch, closed;

  function draw(map, snapshot, markerScale, origin = snapshot.position) {
    const { orbit, node, openRadius } = map;
    closed = orbit?.bound;
    arc = orbit && mapArc(map.relative, orbit, openRadius, map.center,
      (map.encounter?.epoch ?? Infinity) - snapshot.time);
    points = arc && sampleCurrent(arc);
    epoch = snapshot.time;
    current(points, origin);
    const burnArc = node?.predicted && mapArc(node.postBurn, node.predicted, openRadius, map.center,
      (node.encounter?.epoch ?? Infinity) - node.epoch);
    predicted(burnArc && samplePredicted(burnArc), origin);
    marker(node && { position: add(map.center, node.position) }, origin, markerScale);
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
