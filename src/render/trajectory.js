import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, LineSegments } from 'three';
import { bodies, earthCenteredBody } from '../physics/solarSystem.js';
import { bodyRadius, moonAt } from '../physics/bodies.js';
import { MOON_ORBIT_RADIUS, MOON_SOI } from '../physics/constants.js';
import { predictEncounter } from '../physics/encounter.js';
import { orbitalElements } from '../physics/orbit.js';
import { add, length, vec } from '../physics/vectors.js';
import { pickArc } from './mapPicking.js';
import { createNodeMarker } from './nodeMarker.js';
import { createMapArc } from './mapArc.js';

export function mapFrame(snapshot, active, focus = 'Rocket') {
  const relative = snapshot.relative;
  const moon = moonAt(snapshot.time);
  const primary = relative.dominantBody ?? 'earth';
  const lunar = primary === 'moon';
  const center = earthCenteredBody(relative.dominantBody, snapshot.time).position;
  const radius = bodyRadius(relative.dominantBody);
  const inFlight = active && !snapshot.landed;
  const orbit = inFlight ? orbitalElements(relative) : null;
  const node = inFlight ? snapshot.maneuver : null;
  const encounter = orbit && predictEncounter(relative, snapshot.time);
  const openRadius = Math.max(radius * 3, length(relative.position) * 1.16,
    encounter || node?.encounter ? MOON_ORBIT_RADIUS * 1.5 : 0);
  const pathExtent = orbit?.bound ? orbit.apo : orbit ? openRadius : length(relative.position);
  const predictedExtent = node?.predicted?.bound ? node.predicted.apo : node ? openRadius : 0;
  const frameLimit = primary === 'earth' ? MOON_ORBIT_RADIUS * 1.5 : bodies[primary].soi;
  const shipExtent = Math.max(radius, Math.min(Math.max(pathExtent, predictedExtent), frameLimit));
  const focused = bodies[focus.toLowerCase()];
  let extent = shipExtent;
  if (focus === 'Sun') extent = bodies.neptune.a * 1.15;
  else if (focused?.isGasGiant) extent = focused.soi * 1.15;
  else if (focus === 'Earth') extent = MOON_ORBIT_RADIUS * 1.14;
  else if (focus === 'Moon') extent = lunar ? shipExtent : MOON_SOI * 1.15;
  else if (focused) extent = bodies.mars.a * 1.15;
  const focusPosition = focus === 'Rocket' ? snapshot.position : earthCenteredBody(focus.toLowerCase(), snapshot.time).position;
  return { active, orbit, node, openRadius, extent, encounter, relative, center, moon, focus, focusPosition };
}

function makeLine(scene, count, color, dashed) {
  const geometry = new BufferGeometry();
  const vertices = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', vertices);
  const material = new LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: true, depthWrite: false });
  const line = dashed ? new LineSegments(geometry, material) : new Line(geometry, material);
  line.frustumCulled = false;
  line.renderOrder = dashed ? 4.1 : 4;
  scene.add(line);
  return (points, origin) => {
    line.visible = Boolean(points);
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
  let arc, points, epoch;

  function draw(map, snapshot, markerScale, origin = snapshot.position) {
    const { orbit, node, openRadius } = map;
    arc = orbit && createMapArc(map.relative, orbit, openRadius, map.center,
      (map.encounter?.epoch ?? Infinity) - snapshot.time);
    points = arc && sampleCurrent(arc.sample);
    epoch = snapshot.time;
    current(points, origin);
    const burnArc = node?.predicted && createMapArc(node.postBurn, node.predicted, openRadius, map.center,
      (node.encounter?.epoch ?? Infinity) - node.epoch);
    predicted(burnArc && samplePredicted(burnArc.sample), origin);
    marker(node && { position: add(map.center, node.position) }, origin, markerScale);
  }

  function pick(project, x, y) {
    if (!points) return null;
    const fraction = pickArc(points, project, x, y);
    if (fraction === null) return null;
    const dt = arc.sample(fraction === 0 && arc.closed ? 1 : fraction).time;
    return dt > 0 ? epoch + dt : null;
  }
  return { draw, pick };
}
