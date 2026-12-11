import { bodies, earthCenteredBody, parentState } from './solarSystem.js';
import { add } from './vectors.js';
export { switchPrimary } from './soi.js';
export const bodyGM = (id = 'earth') => bodies[id].mu;
export const bodyRadius = (id = 'earth') => bodies[id].radius;
export const spinRate = (id = 'earth') => 2 * Math.PI / bodies[id].rotationPeriod;
export const moonAt = time => parentState('moon', time);
export function inertialState(state, time) {
  const center = earthCenteredBody(state.dominantBody, time);
  return { position: add(state.position, center.position), velocity: add(state.velocity, center.velocity) };
}
