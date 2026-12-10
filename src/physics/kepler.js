import { add, dot, length, scale } from './vectors.js';

import { bodyGM } from './bodies.js';

function stumpff(z, out) {
  if (Math.abs(z) < 0.1) {
    let c = 0.5, s = 1 / 6, termC = c, termS = s;
    for (let k = 1; k <= 7; k++) {
      termC *= -z / ((2 * k + 1) * (2 * k + 2));
      termS *= -z / ((2 * k + 2) * (2 * k + 3));
      c += termC;
      s += termS;
    }
    out.c = c;
    out.s = s;
    return;
  }
  const x = Math.sqrt(Math.abs(z));
  out.c = z > 0 ? 2 * Math.sin(x / 2) ** 2 / z : 2 * Math.sinh(x / 2) ** 2 / -z;
  out.s = z > 0 ? (1 - Math.sin(x) / x) / z : (Math.sinh(x) / x - 1) / -z;
}

function universalCoefficients({ position, velocity, dominantBody }) {
  const mu = bodyGM(dominantBody);
  const rootMu = Math.sqrt(mu);
  const radius = length(position);
  const alpha = 2 / radius - dot(velocity, velocity) / mu;
  return { radius, alpha, rootMu, b: dot(position, velocity) / rootMu, a: 1 - alpha * radius };
}

function universalTerms(chi, { radius, alpha, a, b, rootMu }, out = {}) {
  const z = alpha * chi ** 2;
  stumpff(z, out);
  const { c, s } = out;
  const u1 = chi * (1 - z * s);
  const u2 = chi ** 2 * c;
  const u3 = chi ** 3 * s;
  out.u1 = u1;
  out.u2 = u2;
  out.u3 = u3;
  out.time = (radius * chi + b * u2 + a * u3) / rootMu;
  out.r = radius + b * u1 + a * u2;
  return out;
}

// Universal anomaly distributes samples around periapsis and gives each point
// on the displayed conic an exact flight time, including between vertices.
export function keplerArc(input, bound, outerRadius) {
  const state = input.relative ?? input;
  const coefficients = universalCoefficients(state);
  const { radius, alpha, b, rootMu } = coefficients;
  let end;
  if (bound) {
    end = 2 * Math.PI / Math.sqrt(alpha);
  } else {
    let low = 0;
    let high = Math.sqrt(radius);
    while (universalTerms(high, coefficients).r < outerRadius) high *= 2;
    for (let i = 0; i < 52; i++) {
      const mid = (low + high) / 2;
      if (universalTerms(mid, coefficients).r < outerRadius) low = mid;
      else high = mid;
    }
    end = high;
  }
  const terms = {};
  return (fraction, out = { position: {} }) => {
    const { u1, u2, time } = universalTerms(end * fraction, coefficients, terms);
    const g = (radius * u1 + b * u2) / rootMu;
    const f = 1 - u2 / radius;
    out.position.x = state.position.x * f + state.velocity.x * g;
    out.position.y = state.position.y * f + state.velocity.y * g;
    out.position.z = state.position.z * f + state.velocity.z * g;
    out.time = time;
    return out;
  };
}

// Both the input conic and the returned state use axes relative to the primary.
export function propagateKepler(input, duration) {
  const state = input.relative ?? input;
  const coefficients = universalCoefficients(state);
  const { radius, alpha, rootMu } = coefficients;
  const period = alpha > 0 ? 2 * Math.PI / (rootMu * alpha ** 1.5) : Infinity;
  const dt = duration % period;
  if (!dt) return { position: state.position, velocity: state.velocity, dominantBody: state.dominantBody ?? 'earth' };
  const sign = Math.sign(dt);
  const target = Math.abs(dt);
  let low = 0;
  let high = rootMu * target / radius;
  if (alpha < 0) {
    const k = Math.sqrt(-alpha);
    high = Math.log1p(k * high) / k;
  }
  while (sign * universalTerms(sign * high, coefficients).time < target) high *= 2;
  let chi = high / 2;
  for (let i = 0; i < 96; i++) {
    const terms = universalTerms(sign * chi, coefficients);
    const residual = sign * terms.time - target;
    if (Math.abs(residual) < Math.max(2e-12, target * 2e-15)) break;
    if (residual > 0 || !Number.isFinite(residual)) high = chi;
    else low = chi;
    const next = chi - residual * rootMu / terms.r;
    chi = next > low && next < high ? next : (low + high) / 2;
  }
  const { u1, u2, u3 } = universalTerms(sign * chi, coefficients);
  const position = add(scale(state.position, 1 - u2 / radius), scale(state.velocity, dt - u3 / rootMu));
  const finalRadius = length(position);
  const velocity = add(scale(state.position, -rootMu * u1 / (radius * finalRadius)),
    scale(state.velocity, 1 - u2 / finalRadius));
  return { position, velocity, dominantBody: state.dominantBody ?? 'earth' };
}

export const inboundCrossingTime = (state, radius, includeInterior = false) =>
  radiusCrossingTime(state, radius, false, includeInterior);
export const outboundCrossingTime = (state, radius) => radiusCrossingTime(state, radius, true);

function radiusCrossingTime(input, boundaryRadius, outbound, includeInterior = false) {
  const state = input.relative ?? input;
  const coefficients = universalCoefficients(state);
  const { radius, alpha, a, b } = coefficients;
  if (outbound ? radius > boundaryRadius : !includeInterior && radius <= boundaryRadius) return 0;

  // In the half-angle variable u, radius minus the boundary is a quadratic
  // divided by (1 + alpha*u²). Select the root with the requested radial direction.
  const delta = boundaryRadius - radius;
  const quadratic = 2 * a - alpha * delta;
  const discriminant = b ** 2 + quadratic * delta;
  if (discriminant <= 0) return Infinity;
  const root = Math.sqrt(discriminant) * (outbound ? -1 : 1);
  const u = (outbound ? b < 0 : b >= 0) ? (quadratic === 0 ? Infinity : (-b - root) / quadratic) : -delta / (-b + root);
  if (alpha > 0) {
    const k = Math.sqrt(alpha);
    let angle = 2 * Math.atan(k * u);
    if (angle < 0 || (angle === 0 && outbound && b < 0)) angle += 2 * Math.PI;
    return universalTerms(angle / k, coefficients).time;
  }
  if (u < 0 || !Number.isFinite(u)) return Infinity;
  if (alpha === 0) return universalTerms(2 * u, coefficients).time;
  const k = Math.sqrt(-alpha);
  return k * u < 1 ? universalTerms(2 * Math.atanh(k * u) / k, coefficients).time : Infinity;
}
