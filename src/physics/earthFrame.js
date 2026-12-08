import { EARTH_ROTATION_RATE, SIDEREAL_DAY } from './constants.js';
import { spinRate } from './bodies.js';
import { cross, length, sub, unit, vec } from './vectors.js';

export const NORTH_AXIS = Object.freeze(vec(0, 1, 0));
export const earthAngle = time => (time % SIDEREAL_DAY) * EARTH_ROTATION_RATE;

export function rotateEarth(point, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return vec(c * point.x + s * point.z, point.y, c * point.z - s * point.x);
}

export const groundVelocity = (position, body) => vec(spinRate(body) * position.z, 0, -spinRate(body) * position.x);
export const surfaceVelocity = ({ position, velocity, dominantBody }) => sub(velocity, groundVelocity(position, dominantBody));

export function localFrame(position) {
  const up = unit(position);
  const tangent = cross(NORTH_AXIS, up);
  const east = length(tangent) > 1e-12 ? unit(tangent) : vec(0, 0, -1);
  return { up, east, north: cross(up, east) };
}
