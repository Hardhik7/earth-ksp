import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS, MOON_MEAN_MOTION, MOON_ORBIT_RADIUS, MOON_SOI } from './constants.js';
import { bodyRadius, moonAt } from './bodies.js';
import { inboundCrossingTime, outboundCrossingTime, propagateKepler } from './kepler.js';
import { orbitalElements } from './orbit.js';
import { dot, length, sub } from './vectors.js';

export const SOI_WARP_LEAD = 30;
const day = 86_400;
const inner = MOON_ORBIT_RADIUS - MOON_SOI;

function relativePoint(state, epoch, t) {
  const ship = propagateKepler(state, t);
  const moon = moonAt(epoch + t);
  const position = sub(ship.position, moon.position);
  const velocity = sub(ship.velocity, moon.velocity);
  return { t, ship, position, velocity, distance: length(position), slope: dot(position, velocity) };
}

// Fixed-step trajectories can be under thrust. Locate their crossing using
// the RK4 sampler itself, including a grazing extremum between endpoints.
export function integratedSoiCrossing(body, start, end, epoch, dt, sample) {
  const lunar = body === 'moon';
  function probe(state, t) {
    const moon = lunar ? null : moonAt(epoch + t);
    const offset = lunar ? state.position : sub(state.position, moon.position);
    const velocity = lunar ? state.velocity : sub(state.velocity, moon.velocity);
    const sign = lunar ? 1 : -1;
    return { t, clearance: sign * (length(offset) - MOON_SOI), slope: sign * dot(offset, velocity) };
  }
  const at = t => probe(sample(t), t);
  let high = probe(end, dt);
  if (high.clearance <= 0) {
    const startSpeed = length(start.velocity) + MOON_ORBIT_RADIUS * MOON_MEAN_MOTION;
    if (-high.clearance > (startSpeed + length(end.velocity) + 1) * dt) return null;
    if (high.slope >= 0 || probe(start, 0).slope <= 0) return null;
    high = bisect(at, 0, dt, point => point.slope <= 0);
    if (high.clearance <= 0) return null;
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

// Away from the Moon, skip intervals using the maximum possible relative
// speed above Earth's surface. Near the SOI, bracket the distance minimum
// as well as sign changes, so an entire grazing passage can lie inside a step.
function scan(state, epoch, duration, sampleInterval) {
  const sample = t => relativePoint(state, epoch, t);
  const energy2 = dot(state.velocity, state.velocity) - 2 * EARTH_GM / length(state.position);
  const speedBound = Math.sqrt(Math.max(0, energy2 + 2 * EARTH_GM / EARTH_RADIUS)) + MOON_ORBIT_RADIUS * MOON_MEAN_MOTION;
  let left = sample(0);
  let best = left;
  let entry = null;
  while (left.t < duration) {
    const safe = Math.max(0, (left.distance - MOON_SOI) / speedBound);
    const span = sampleInterval ?? Math.max(safe, 1800);
    const right = sample(Math.min(duration, left.t + span));
    let minimum = right;
    if (left.slope < 0 && right.slope >= 0) {
      minimum = bisect(sample, left.t, right.t, p => p.slope >= 0);
    }
    if (minimum.distance < best.distance) best = minimum;
    if (minimum.distance <= MOON_SOI) {
      entry = bisect(sample, left.t, minimum.t, p => p.distance <= MOON_SOI);
      break;
    }
    left = right;
  }
  return { entry, best };
}

export function soiCrossingTime(state, epoch, duration) {
  if (state.dominantBody === 'moon') return outboundCrossingTime(state, MOON_SOI);
  const orbit = orbitalElements(state);
  if (orbit?.apo < inner) return Infinity;
  return scan(state, epoch, duration).entry?.t ?? Infinity;
}

export function predictEncounter(state, epoch) {
  if (state.dominantBody === 'moon') return null;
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
