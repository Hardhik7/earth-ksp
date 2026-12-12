import { add, cross, dot, length, scale } from './vectors.js';

const TAU = Math.PI * 2;
const SNAP = 5 * Math.PI / 180;
export const wrapHeading = a => (a % TAU + TAU) % TAU;

export function targetDirection(frame, headingRad, pitchRad = 0) {
  const horizontal = add(scale(frame.north, Math.cos(headingRad)), scale(frame.east, Math.sin(headingRad)));
  return add(scale(horizontal, Math.cos(pitchRad)), scale(frame.up, Math.sin(pitchRad)));
}

export function targetAngles(frame, dir, previousHeading = 0) {
  const east = dot(dir, frame.east), north = dot(dir, frame.north);
  const horizontal = Math.hypot(east, north);
  return {
    headingRad: horizontal > 1e-10 ? wrapHeading(Math.atan2(east, north)) : previousHeading,
    pitchRad: Math.atan2(dot(dir, frame.up), horizontal),
  };
}

// The ray and the plane origin are both in rocket-local rendering coordinates.
export function planeDrag(kind, frame, angles, origin, ray, radius) {
  const normal = kind === 'heading' ? frame.up : cross(frame.up, targetDirection(frame, angles.headingRad));
  const denominator = dot(ray, normal);
  if (Math.abs(denominator) < 1e-8) return null;
  const distance = -dot(origin, normal) / denominator;
  if (distance <= 0) return null;
  const point = add(origin, scale(ray, distance));
  const r = length(point);
  // Near edge-on, an imperceptible screen movement can cross the plane's vanishing line.
  if (r < radius * 0.08 || r > radius * 4) return null;
  const next = targetAngles(frame, scale(point, 1 / r), angles.headingRad);
  return kind === 'heading' ? next.headingRad : next.pitchRad;
}

export function snapTarget(kind, frame, angles, velocity) {
  const direction = targetDirection(frame, angles.headingRad, angles.pitchRad);
  if (length(velocity) > 1e-8) {
    const alignment = dot(direction, velocity) / length(velocity);
    if (Math.abs(alignment) >= Math.cos(SNAP)) {
      return { ...targetAngles(frame, scale(velocity, Math.sign(alignment) / length(velocity)), angles.headingRad), snapped: true };
    }
  }
  const tick = Math.round(angles.pitchRad / (Math.PI / 4)) * Math.PI / 4;
  if (kind === 'pitch' && Math.abs(tick - angles.pitchRad) <= SNAP) return { ...angles, pitchRad: tick, snapped: true };
  return { ...angles, snapped: false };
}
