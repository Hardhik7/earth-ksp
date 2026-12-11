import { bodyRadius } from '../physics/bodies.js';
import { bodies } from '../physics/solarSystem.js';
import { inboundCrossingTime, keplerArc, outboundCrossingTime } from '../physics/kepler.js';
import { dot, length } from '../physics/vectors.js';

export function createMapArc(state, orbit, outerRadius, center, limit = Infinity) {
  const radius = bodyRadius(state.dominantBody);
  const inside = length(state.position) <= radius;
  if (orbit.apo <= radius || (inside && dot(state.position, state.velocity) < 0)) return null;

  // A rising craft can start at or below the reference sphere. Begin its
  // visible arc at the outbound crossing and end it at the first impact.
  const entersView = inside && orbit.peri < radius ? outboundCrossingTime(state, radius) : 0;
  const impact = orbit.peri < radius ? inboundCrossingTime(state, radius, true) : Infinity;
  const soiExit = state.dominantBody === 'sun' ? Infinity : outboundCrossingTime(state, bodies[state.dominantBody ?? 'earth'].soi);
  const stop = Math.min(limit, impact, soiExit);
  if (stop <= entersView) return null;

  const arc = keplerArc(state, orbit.bound, outerRadius);
  const duration = arc(1).time;
  if (duration <= entersView) return null;
  function fractionAt(time) {
    let low = 0, high = 1;
    for (let i = 0; i < 45; i++) {
      const mid = (low + high) / 2;
      if (arc(mid).time < time) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  }
  const start = entersView > 0 ? fractionAt(entersView) : 0;
  const end = stop < duration ? fractionAt(stop) : 1;

  function sample(fraction, out) {
    const point = arc(start + (end - start) * fraction, out);
    const position = point.position;
    // Snap surface endpoints in body-relative coordinates before translation.
    const atSurface = (fraction === 0 && inside) || (fraction === 1 && stop === impact && stop <= duration);
    const scale = atSurface ? radius / length(position) : 1;
    position.x = position.x * scale + center.x;
    position.y = position.y * scale + center.y;
    position.z = position.z * scale + center.z;
    return point;
  }
  return { sample, closed: orbit.bound && start === 0 && end === 1 };
}
