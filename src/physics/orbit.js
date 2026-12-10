import { bodyGM, bodyRadius } from './bodies.js';
import { cross, dot, length, scale, sub, unit } from './vectors.js';

const tau = 2 * Math.PI;
const wrap = angle => ((angle % tau) + tau) % tau;

export function orbitalElements(state) {
  const { position, velocity, dominantBody } = state.relative ?? state;
  const mu = bodyGM(dominantBody);
  const surface = bodyRadius(dominantBody);
  const radius = length(position);
  const momentum = cross(position, velocity);
  const p = dot(momentum, momentum) / mu;
  if (p < 1e-8) return null;
  const normal = unit(momentum);
  const eccentric = sub(scale(cross(velocity, momentum), 1 / mu), unit(position));
  const e = length(eccentric);
  const circular = e < 1e-8;
  const major = circular ? unit(position) : unit(eccentric);
  const minor = cross(normal, major);
  const anomaly = Math.atan2(dot(position, minor), dot(position, major));
  const peri = p / (1 + e);
  const alpha = 2 / radius - dot(velocity, velocity) / mu;
  const parabolic = Math.abs(alpha * radius) < 1e-12;
  const bound = alpha > 0 && !parabolic;
  const a = 1 / Math.abs(alpha);
  const apo = bound ? 2 * a - peri : Infinity;
  let toPe = null;
  let toAp = null;
  if (!circular && bound) {
    const E = Math.atan2(Math.sqrt(p / a) * Math.sin(anomaly), e + Math.cos(anomaly));
    const M = E - e * Math.sin(E);
    const secondsPerRadian = a * Math.sqrt(a / mu);
    toPe = wrap(-M) * secondsPerRadian;
    toAp = wrap(Math.PI - M) * secondsPerRadian;
  } else if (!bound && anomaly <= 0) {
    if (parabolic) {
      const D = Math.tan(anomaly / 2);
      toPe = -0.5 * p * Math.sqrt(p / mu) * (D + D ** 3 / 3);
    } else {
      const H = Math.asinh(dot(position, velocity) / (e * Math.sqrt(mu * a)));
      toPe = -(e * Math.sinh(H) - H) * a * Math.sqrt(a / mu);
    }
  }
  return {
    a, p, e, peri, apo, bound, circular, normal, major, minor,
    pe: { altitude: peri - surface, position: circular ? null : scale(major, peri), eta: toPe },
    ap: bound ? { altitude: apo - surface, position: circular ? null : scale(major, -apo), eta: toAp } : null,
  };
}

export function trajectoryPoint(orbit, fraction, openRadius, out = {}) {
  const { a, p, e, major, minor, peri, bound } = orbit;
  let x, y;
  if (bound) {
    const E = tau * fraction;
    x = peri - 2 * a * Math.sin(E / 2) ** 2;
    y = Math.sqrt(p * a) * Math.sin(E);
  } else {
    const limit = Math.acos(Math.max(-1, Math.min(1, (p / openRadius - 1) / e)));
    const angle = limit * Math.sin(Math.PI * (fraction - 0.5));
    const r = p / (1 + e * Math.cos(angle));
    x = r * Math.cos(angle);
    y = r * Math.sin(angle);
  }
  out.x = major.x*x + minor.x*y;
  out.y = major.y*x + minor.y*y;
  out.z = major.z*x + minor.z*y;
  return out;
}
