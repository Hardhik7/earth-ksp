import { ORBIT_VELOCITY_ALTITUDE } from './constants.js';
import { surfaceVelocity } from './earthFrame.js';
import { altitudeOf } from './state.js';
import { add, cross, dot, length, rotate, scale, unit, vec } from './vectors.js';

export const thrustAxis = Object.freeze(vec(0, 1, 0));
export const velocityModeOf = state => state.velocityMode === 'auto'
  ? (altitudeOf(state.position, state.dominantBody) > ORBIT_VELOCITY_ALTITUDE ? 'orbit' : 'surface') : state.velocityMode;
export const referenceVelocity = state => velocityModeOf(state) === 'orbit' ? state.velocity : surfaceVelocity(state);

export function steeringRate(state, commands, dt) {
  const input = vec(commands.pitch ?? 0, commands.roll ?? 0, commands.yaw ?? 0);
  if (!state.sas) {
    const rate = add(state.angularVelocity, scale(input, 0.8 * dt));
    return scale(rate, Math.min(1, 1.2 / (length(rate) || 1)));
  }
  if (length(input) || state.sasMode === 'stability') return scale(input, 0.52);

  const maneuver = state.sasMode === 'maneuver';
  const velocity = maneuver ? state.maneuver?.remaining : referenceVelocity(state);
  if (!velocity || length(velocity) < (maneuver ? 1e-8 : 0.1)) return vec();
  const target = scale(unit(velocity), state.sasMode === 'retrograde' ? -1 : 1);
  const { attitude: q } = state;
  const localTarget = rotate(target, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
  const offset = cross(thrustAxis, localTarget);
  const error = Math.atan2(length(offset), dot(thrustAxis, localTarget));
  const axis = length(offset) > 1e-10 ? unit(offset) : vec(1, 0, 0);
  return scale(axis, Math.min(error / dt, 0.52));
}
