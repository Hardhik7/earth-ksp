import { EARTH_GM } from './constants.js';
import { add, dot, length, scale } from './vectors.js';

const rootMu = Math.sqrt(EARTH_GM);

function stumpff(z) {
  if (Math.abs(z) < 0.1) {
    let c = 0.5, s = 1 / 6, termC = c, termS = s;
    for (let k = 1; k <= 7; k++) {
      termC *= -z / ((2 * k + 1) * (2 * k + 2));
      termS *= -z / ((2 * k + 2) * (2 * k + 3));
      c += termC;
      s += termS;
    }
    return [c, s];
  }
  const x = Math.sqrt(Math.abs(z));
  return z > 0
    ? [2 * Math.sin(x / 2) ** 2 / z, (1 - Math.sin(x) / x) / z]
    : [2 * Math.sinh(x / 2) ** 2 / -z, (Math.sinh(x) / x - 1) / -z];
}

function universalCoefficients({ position, velocity }) {
  const radius = length(position);
  const alpha = 2 / radius - dot(velocity, velocity) / EARTH_GM;
  return { radius, alpha, b: dot(position, velocity) / rootMu, a: 1 - alpha * radius };
}

function universalTerms(chi, { radius, alpha, a, b }) {
  const z = alpha * chi ** 2;
  const [c, s] = stumpff(z);
  const u1 = chi * (1 - z * s);
  const u2 = chi ** 2 * c;
  const u3 = chi ** 3 * s;
  return { u1, u2, u3, time: (radius * chi + b * u2 + a * u3) / rootMu, r: radius + b * u1 + a * u2 };
}

// Universal anomaly distributes samples around periapsis and gives each point
// on the displayed conic an exact flight time, including between vertices.
export function keplerArc(state, bound, outerRadius) {
  const coefficients = universalCoefficients(state);
  const { radius, alpha, b } = coefficients;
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
  return fraction => {
    const { u1, u2, time } = universalTerms(end * fraction, coefficients);
    const g = (radius * u1 + b * u2) / rootMu;
    return { position: add(scale(state.position, 1 - u2 / radius), scale(state.velocity, g)), time };
  };
}

export function propagateKepler(state, duration) {
  const coefficients = universalCoefficients(state);
  const { radius, alpha } = coefficients;
  const period = alpha > 0 ? 2 * Math.PI / (rootMu * alpha ** 1.5) : Infinity;
  const dt = duration % period;
  if (!dt) return { position: state.position, velocity: state.velocity };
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
  return { position, velocity };
}

export function inboundCrossingTime(state, boundaryRadius) {
  const coefficients = universalCoefficients(state);
  const { radius, alpha, a, b } = coefficients;
  if (radius <= boundaryRadius) return 0;

  // In the half-angle variable u, radius minus the boundary is a quadratic
  // divided by (1 + alpha*u²). Its negative-slope root is the inbound crossing.
  const delta = boundaryRadius - radius;
  const quadratic = 2 * a - alpha * delta;
  const discriminant = b ** 2 + quadratic * delta;
  if (discriminant <= 0) return Infinity;
  const root = Math.sqrt(discriminant);
  const u = b >= 0 ? (quadratic === 0 ? Infinity : (-b - root) / quadratic) : -delta / (-b + root);
  if (alpha > 0) {
    const k = Math.sqrt(alpha);
    let angle = 2 * Math.atan(k * u);
    if (angle < 0) angle += 2 * Math.PI;
    return universalTerms(angle / k, coefficients).time;
  }
  if (u < 0 || !Number.isFinite(u)) return Infinity;
  if (alpha === 0) return universalTerms(2 * u, coefficients).time;
  const k = Math.sqrt(-alpha);
  return k * u < 1 ? universalTerms(2 * Math.atanh(k * u) / k, coefficients).time : Infinity;
}
