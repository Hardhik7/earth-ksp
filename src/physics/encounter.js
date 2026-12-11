import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS } from './constants.js';
import { bodies, parentState } from './solarSystem.js';
import { childrenOf } from './soi.js';
import { bodyRadius } from './bodies.js';
import { inboundCrossingTime, outboundCrossingTime, propagateKepler } from './kepler.js';
import { orbitalElements } from './orbit.js';
import { dot, length, sub } from './vectors.js';

export const SOI_WARP_LEAD = 30;
const day = 86_400;


function relativePoint(state, epoch, t, child) {
  const ship = propagateKepler(state, t);
  const center = parentState(child, epoch + t);
  const position = sub(ship.position, center.position);
  const velocity = sub(ship.velocity, center.velocity);
  return { t, ship, position, velocity, distance: length(position), slope: dot(position, velocity) };
}

// Fixed-step trajectories can be under thrust. Locate their crossing using
// the RK4 sampler itself, including a grazing extremum between endpoints.
export function integratedSoiCrossing(body, start, end, epoch, dt, sample) {
  body ??= 'earth';
  const times = childrenOf(body).map(child => integratedBoundary(child, false, start, end, epoch, dt, sample));
  if (bodies[body].parent) times.push(integratedBoundary(body, true, start, end, epoch, dt, sample));
  const first = Math.min(...times);
  return Number.isFinite(first) ? first : null;
}
function integratedBoundary(child, leaving, start, end, epoch, dt, sample) {
  function probe(state, t) {
    const center = leaving ? null : parentState(child, epoch + t);
    const offset = leaving ? state.position : sub(state.position, center.position);
    const velocity = leaving ? state.velocity : sub(state.velocity, center.velocity);
    const sign = leaving ? 1 : -1;
    return { t, clearance: sign * (length(offset) - bodies[child].soi), slope: sign * dot(offset, velocity) };
  }
  const at = t => probe(sample(t), t);
  let high = probe(end, dt);
  if (high.clearance <= 0) {
    const startSpeed = length(start.velocity) + (leaving ? 0 : bodies[child].a * 2 * Math.PI / bodies[child].orbitalPeriod);
    if (-high.clearance > (startSpeed + length(end.velocity) + 1) * dt) return Infinity;
    if (high.slope >= 0 || probe(start, 0).slope <= 0) return Infinity;
    high = bisect(at, 0, dt, point => point.slope <= 0);
    if (high.clearance <= 0) return Infinity;
  }
  return bisect(at, 0, high.t, point => point.clearance > 0).t;
}

function bisect(sample, low, high, past) {
  for (let i = 0; i < 48 && high - low > 1e-8; i++) {
    const mid = (low + high) / 2;
    if (past(sample(mid))) high = mid;
    else low = mid;
  }
  return sample(high);
}

// Skip intervals using the maximum possible relative speed above the primary's
// surface. Near the SOI, bracket the distance minimum
// as well as sign changes, so an entire grazing passage can lie inside a step.
function scan(state, epoch, duration, sampleInterval, child = 'moon') {
  const sample = t => relativePoint(state, epoch, t, child);
  const primary = bodies[state.dominantBody ?? 'earth'];
  const satellite = bodies[child];
  const energy2 = dot(state.velocity, state.velocity) - 2 * primary.mu / length(state.position);
  const speedBound = Math.sqrt(Math.max(0, energy2 + 2 * primary.mu / primary.radius)) + satellite.a * 2 * Math.PI / satellite.orbitalPeriod;
  let left = sample(0);
  let best = left;
  let entry = null;
  while (left.t < duration) {
    const safe = Math.max(0, (left.distance - satellite.soi) / speedBound);
    const span = sampleInterval ?? Math.max(safe, 1800);
    const right = sample(Math.min(duration, left.t + span));
    let minimum = right;
    if (left.slope < 0 && right.slope >= 0) {
      minimum = bisect(sample, left.t, right.t, p => p.slope >= 0);
    }
    if (minimum.distance < best.distance) best = minimum;
    if (minimum.distance <= satellite.soi) {
      entry = bisect(sample, left.t, minimum.t, p => p.distance <= satellite.soi);
      break;
    }
    left = right;
  }
  return { entry, best };
}

export function soiCrossingTime(state, epoch, duration) {
  const id = state.dominantBody ?? 'earth';
  let first = bodies[id].parent ? outboundCrossingTime(state, bodies[id].soi) : Infinity;
  const orbit = orbitalElements(state);
  for (const child of childrenOf(id)) {
    const { a, soi } = bodies[child];
    if (orbit?.apo < a - soi || orbit?.peri > a + soi) continue;
    const entry = scan(state, epoch, Math.min(duration, first), undefined, child).entry;
    if (entry) first = Math.min(first, entry.t);
  }
  return first;
}

export function predictEncounter(state, epoch) {
  if ((state.dominantBody ?? 'earth') !== 'earth') return null;
  const orbit = orbitalElements(state);
  if (!orbit) return null;
  const period = orbit.bound ? 2 * Math.PI * Math.sqrt(orbit.a ** 3 / EARTH_GM) : Infinity;
  const duration = Math.min(14 * day, period, inboundCrossingTime(state, EARTH_RADIUS + ATMOSPHERE_TOP));
  if (!(duration > 0)) return null;
  const { entry, best } = scan(state, epoch, duration, Math.min(3600, period / 24));
  if (!entry) return { closest: best.distance };
  const lunar = { position: entry.position, velocity: entry.velocity, dominantBody: 'moon' };
  const peri = orbitalElements(lunar)?.peri ?? 0;
  return { epoch: epoch + entry.t, position: entry.ship.position, lunar, closest: Math.max(peri, bodyRadius('moon')),
    periapsis: peri - bodyRadius('moon') };
}
