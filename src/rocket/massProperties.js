import { hullProfile } from './hull.js';
import { dot, rotate, unit, vec } from '../physics/vectors.js';
import { attachedParts } from './feeds.js';

const vertical = vec(0, 1);

export const partMass = (state, p) => p.dryMass + (state.propellant[p.key] ?? 0)
  + (p.type === 'shield' ? state.ablator[p.section] : 0);

export function massProperties(state, parts = attachedParts(state), base = state.vehicle[state.activeStage].base) {
  let wetMass = 0, first = 0, bottom = Infinity;
  const inertia = vec();
  for (const p of parts) {
    const m = partMass(state, p);
    wetMass += m;
    bottom = Math.min(bottom, lowestAlong(p, vertical, state.legsDeployed) - base);
    first += m * (p.y - base);
  }
  const comY = wetMass ? first / wetMass : 0;
  for (const p of parts) {
    const m = partMass(state, p), radius = p.diameter / 2;
    const dy = p.y - base - comY;
    const transverse = (3 * radius ** 2 + p.height ** 2) / 12 + dy ** 2;
    inertia.x += m * (transverse + p.z ** 2);
    inertia.z += m * (transverse + p.x ** 2);
    inertia.y += m * (radius ** 2 / 2 + p.x ** 2 + p.z ** 2);
  }
  return { wetMass, comY, bottomY: wetMass ? bottom - comY : 0, inertia };
}

// Support distance along the local vertical. Cylinders, inverted capsules and
// extended feet all use the same part placements as the rendering hierarchy.
export function supportDepth(state, position = state.position, attitude = state.attitude) {
  const pivot = vec(0, state.vehicle[state.activeStage].base + state.comY);
  return hullDepth(attachedParts(state), pivot, position, attitude, state.legsDeployed);
}

export function hullDepth(parts, pivot, position, attitude, legsDeployed) {
  const q = attitude;
  const n = rotate(unit(position), { x: -q.x, y: -q.y, z: -q.z, w: q.w });
  let lowest = Infinity;
  for (const part of parts) lowest = Math.min(lowest, lowestAlong(part, n, legsDeployed));
  return dot(n, pivot) - lowest;
}

function lowestAlong(p, n, deployed) {
  const offset = dot(n, p);
  const lateral = Math.hypot(n.x, n.z);
  if (p.type === 'landing_legs') {
    const angle = deployed ? Math.acos(0.8) : 2.95;
    const along = Math.sin(angle) * dot(n, p.outward) - Math.cos(angle) * n.y;
    const across = Math.sqrt(Math.max(0, 1 - along ** 2));
    return offset + Math.min(-0.085 * across, (p.reach + 0.08) * along - 0.33 * across,
      (p.reach - 0.08) * along - 0.23 * across);
  }
  if (p.type === 'radial_decoupler' || p.type === 'fin') {
    const along = dot(n, p.outward), across = n.x * p.outward.z - n.z * p.outward.x;
    const fin = p.type === 'fin';
    return offset + (fin ? Math.min(0, along * p.diameter) : -Math.abs(along) * 0.165)
      - Math.abs(n.y) * p.height / 2 - Math.abs(across) * (fin ? 0.04 : 0.25);
  }
  let low = Infinity;
  for (const [top, bottom, h, center] of hullProfile(p)) {
    const y = offset + n.y * p.height * (center - 0.5);
    low = Math.min(low, y + n.y * h * p.height / 2 - lateral * top * p.diameter / 2,
      y - n.y * h * p.height / 2 - lateral * bottom * p.diameter / 2);
  }
  return Number.isFinite(low) ? low : offset;
}

// Equivalent frontal diameter of the attached core and its radial branches.
export function dragDiameter(state) {
  let core = 0, radial = 0;
  for (let i = state.activeStage; i < state.vehicle.length; i++) {
    const stage = state.vehicle[i];
    core = Math.max(core, stage.diameter);
    radial += stage.radialArea;
  }
  return Math.sqrt(core * core + radial);
}
