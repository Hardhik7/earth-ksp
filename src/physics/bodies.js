import { EARTH_GM, EARTH_RADIUS, EARTH_ROTATION_RATE, MOON_GM, MOON_MEAN_MOTION,
  MOON_ORBIT_RADIUS, MOON_RADIUS } from './constants.js';
import { add, sub, vec } from './vectors.js';

export const bodyGM = body => body === 'moon' ? MOON_GM : EARTH_GM;
export const bodyRadius = body => body === 'moon' ? MOON_RADIUS : EARTH_RADIUS;
export const spinRate = body => body === 'moon' ? MOON_MEAN_MOTION : EARTH_ROTATION_RATE;

export function moonAt(time) {
  const tau = 2 * Math.PI;
  const angle = ((time * MOON_MEAN_MOTION) % tau + tau) % tau;
  const x = MOON_ORBIT_RADIUS * Math.cos(angle);
  const z = -MOON_ORBIT_RADIUS * Math.sin(angle);
  return { angle, position: vec(x, 0, z), velocity: vec(z * MOON_MEAN_MOTION, 0, -x * MOON_MEAN_MOTION) };
}

// Integrators use nonrotating axes translated to the current primary. Scene
// snapshots and SOI handoffs use Earth-centred inertial positions and velocities.
export function inertialState(state, time) {
  if (state.dominantBody !== 'moon') return { position: { ...state.position }, velocity: { ...state.velocity } };
  const moon = moonAt(time);
  return { position: add(state.position, moon.position), velocity: add(state.velocity, moon.velocity) };
}

export function switchPrimary(state, time) {
  const moon = moonAt(time);
  const leaving = state.dominantBody === 'moon';
  const transform = leaving ? add : sub;
  state.position = transform(state.position, moon.position);
  state.velocity = transform(state.velocity, moon.velocity);
  state.dominantBody = leaving ? 'earth' : 'moon';
}
