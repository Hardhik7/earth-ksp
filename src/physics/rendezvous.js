import { bodyGM, bodyRadius } from './bodies.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { orbitalElements } from './orbit.js';
import { dot, cross, length, sub } from './vectors.js';

// Both conics share a primary and inertial axes. Delay advances the target
// from the observation epoch to the instantaneous burn epoch.
export function closestApproach(craft, target, delay = 0) {
  const orbit = orbitalElements(craft), other = orbitalElements(target);
  if (!orbit || !other) return null;
  const period = o => o.bound ? 2 * Math.PI * Math.sqrt(o.a ** 3 / bodyGM(craft.dominantBody)) : Infinity;
  const p = period(orbit), q = period(other);
  const searchWindow = 2 * (Number.isFinite(p) ? p : Number.isFinite(q) ? q : 86400);
  const surface = bodyRadius(craft.dominantBody);
  const horizon = Math.min(searchWindow, inboundCrossingTime(craft,surface), inboundCrossingTime(target,surface)-delay);
  if (horizon <= 0) return null;
  const slices = Math.min(2048, Math.max(128, Math.ceil(64 * horizon / Math.min(p,q))));
  const step = horizon / slices;
  function sample(t) {
    const a = propagateKepler(craft,t), b = propagateKepler(target,t + delay);
    return { time:t + delay, craft:a.position, target:b.position,
      distance:length(sub(a.position,b.position)), speed:length(sub(a.velocity,b.velocity)) };
  }
  let best = sample(0);
  function consider(s) { if (s.distance < best.distance - 1e-6) best = s; }
  let prev = best.distance, middle = prev;
  for (let i = 1; i <= slices; i++) {
    const next = sample(i * step);
    consider(next);
    const interior = i >= 2 && middle <= prev && middle <= next.distance && Math.max(prev,next.distance)-middle > 1e-6;
    const edge = (i === 1 && middle < next.distance - 1e-6) || (i === slices && next.distance < middle - 1e-6);
    if (interior || edge) {
      let lo = (edge ? i-1 : i-2)*step, hi = i*step;
      for (let j = 0; j < 80 && hi - lo > 1e-7; j++) {
        const third = (hi-lo)/3;
        if (sample(lo+third).distance <= sample(hi-third).distance) hi -= third;
        else lo += third;
      }
      consider(sample((lo+hi)/2));
    }
    prev = middle;
    middle = next.distance;
  }
  best.inclination = Math.atan2(length(cross(orbit.normal,other.normal)),dot(orbit.normal,other.normal))*180/Math.PI;
  return best;
}
