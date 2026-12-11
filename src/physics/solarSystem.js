import { EARTH_GM, EARTH_RADIUS, SIDEREAL_DAY, MOON_GM, MOON_RADIUS, MOON_SOI,
  MOON_ORBIT_RADIUS, MOON_MEAN_MOTION, ATMOSPHERE_TOP, SEA_LEVEL_DENSITY,
  ATMOSPHERE_SCALE_HEIGHT, KARMAN_ALTITUDE } from './constants.js';
import { add, sub, vec } from './vectors.js';
import { outerPlanets } from './outerPlanets.js';

export const AU = 149_597_870_700;
const tau = 2 * Math.PI;
const solarGM = 1.3271244e20;
function body(parent, radius, mu, rotationPeriod, a, phase, atmosphere = null) {
  const primaryGM = parent === 'earth' ? EARTH_GM : solarGM;
  const orbitalPeriod = a ? tau * Math.sqrt(a ** 3 / primaryGM) : Infinity;
  const soi = parent === 'earth' ? MOON_SOI : a ? a * (mu / primaryGM) ** 0.4 : Infinity;
  return Object.freeze({ parent, radius, mu, rotationPeriod, a, phase, atmosphere, orbitalPeriod, soi });
}

// Circular, coplanar ephemerides. Epoch zero puts the launch meridian in daylight.
export const bodies = Object.freeze({
  sun: body(null, 6.9634e8, solarGM, 25.38 * 86400, 0, 0),
  earth: body('sun', EARTH_RADIUS, EARTH_GM, SIDEREAL_DAY, AU, Math.PI,
    { density: SEA_LEVEL_DENSITY, scale: ATMOSPHERE_SCALE_HEIGHT, fade: KARMAN_ALTITUDE, top: ATMOSPHERE_TOP }),
  moon: body('earth', MOON_RADIUS, MOON_GM, tau / MOON_MEAN_MOTION, MOON_ORBIT_RADIUS, 0),
  mars: body('sun', 3_389_500, 4.282837e13, 88642.7, 1.523679 * AU, Math.PI + 0.77,
    { density: 0.02, scale: 11100, fade: 100000, top: 125000 }),
  venus: body('sun', 6_051_800, 3.24858592e14, -243.025 * 86400, 0.723332 * AU, Math.PI - 0.94,
    { density: 65, scale: 15900, fade: 200000, top: 250000 }),
  ...outerPlanets(body, AU),
});
export const planets = Object.freeze(Object.keys(bodies).filter(id => bodies[id].parent === 'sun')
  .sort((a, b) => bodies[a].a - bodies[b].a));
export function parentState(id, time) {
  const { a, phase, orbitalPeriod } = bodies[id];
  if (!a) return { position: vec(), velocity: vec(), angle: 0 };
  const n = tau / orbitalPeriod;
  const angle = ((phase + (time % orbitalPeriod) * n) % tau + tau) % tau;
  const x = a * Math.cos(angle), z = -a * Math.sin(angle);
  return { angle, position: vec(x, 0, z), velocity: vec(z * n, 0, -x * n) };
}
export function heliocentricState(id, time) {
  const local = parentState(id, time);
  if (id !== 'moon') return local;
  const earth = parentState('earth', time);
  return { position: add(earth.position, local.position), velocity: add(earth.velocity, local.velocity) };
}
export function earthCenteredBody(id = 'earth', time) {
  if (id === 'earth') return { position: vec(), velocity: vec() };
  if (id === 'moon') return parentState(id, time);
  const origin = parentState('earth', time), target = parentState(id, time);
  return { position: sub(target.position, origin.position), velocity: sub(target.velocity, origin.velocity) };
}
export function atmosphereDensity(id = 'earth', altitude) {
  const air = bodies[id].atmosphere;
  if (!air || altitude >= air.top) return 0;
  const h = Math.max(0, altitude);
  const t = Math.max(0, (h - air.fade) / (air.top - air.fade));
  return air.density * Math.exp(-h / air.scale) * (1 - t * t * (3 - 2 * t));
}
export function transferPhase(id, time) {
  const { a, orbitalPeriod } = bodies[id];
  const current = parentState(id, time).angle - parentState('earth', time).angle;
  const transit = Math.PI * Math.sqrt(((AU + a) / 2) ** 3 / solarGM);
  return { current: Math.atan2(Math.sin(current), Math.cos(current)), ideal: Math.PI - tau * transit / orbitalPeriod };
}
