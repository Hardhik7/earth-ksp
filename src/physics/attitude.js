import { attachedParts, poweredSegment } from '../rocket/feeds.js';
import { dynamicPressure } from './atmosphere.js';
import { moonAt } from './bodies.js';
import { ORBIT_VELOCITY_ALTITUDE } from './constants.js';
import { targetDirection } from './navSphereMath.js';
import { localFrame, surfaceVelocity } from './earthFrame.js';
import { altitudeOf } from './state.js';
import { add, cross, dot, length, rotate, scale, sub, unit, vec } from './vectors.js';

export const thrustAxis = Object.freeze(vec(0, 1, 0));
export function velocityModeOf(state) {
  if (state.velocityMode !== 'auto') return state.velocityMode;
  if (state.targetRelative?.distance < 25_000) return 'target';
  return altitudeOf(state.position,state.dominantBody) > ORBIT_VELOCITY_ALTITUDE ? 'orbit' : 'surface';
}

export function referenceVelocity(state) {
  const mode = velocityModeOf(state);
  if (mode === 'target' && state.targetRelative) return state.targetRelative.velocity;
  return mode === 'orbit' ? state.velocity : surfaceVelocity(state);
}

const inverse = q => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

export function sasTargetVector(state) {
  const mode = state.sasMode;
  if (mode === 'navsphere' && state.navTarget) {
    return targetDirection(localFrame(state.position), state.navTarget.headingRad, state.navTarget.pitchRad);
  }
  if (mode === 'stability') return unit(rotate(thrustAxis, state.holdAttitude ?? state.attitude));
  if (mode === 'maneuver') {
    const rem = state.maneuver?.remaining;
    return rem && length(rem) >= 1e-8 ? unit(rem) : vec();
  }
  if (mode === 'target' || mode === 'antitarget') {
    const raw = state.targetRelative?.position ?? (state.dominantBody === 'moon'
      ? scale(add(state.position, moonAt(state.time).position), -1)
      : sub(moonAt(state.time).position, state.position));
    if (!raw || length(raw) < 1e-8) return vec();
    return scale(unit(raw), mode === 'antitarget' ? -1 : 1);
  }
  const v = referenceVelocity(state);
  const speed = length(v);
  if (mode === 'prograde' || mode === 'retrograde') {
    return speed >= 1e-8 ? scale(unit(v), mode === 'retrograde' ? -1 : 1) : vec();
  }
  const h = cross(state.position, v);
  const hLen = length(h);
  if (mode === 'normal' || mode === 'antinormal') {
    return speed >= 1e-8 && hLen >= 1e-8 ? scale(unit(h), mode === 'antinormal' ? -1 : 1) : vec();
  }
  if (mode === 'radialOut' || mode === 'radialIn') {
    let radial;
    if (speed >= 1e-8 && hLen >= 1e-8) radial = unit(cross(unit(v), unit(h)));
    else if (length(state.position) >= 1e-8) radial = unit(state.position);
    else return vec();
    return scale(radial, mode === 'radialIn' ? -1 : 1);
  }
  return vec();
}

function holdError(state) {
  const q = inverse(state.attitude);
  if (state.sasMode === 'stability') {
    const hold = state.holdAttitude ?? state.attitude;
    const v = add(add(scale(q, hold.w), scale(hold, q.w)), cross(q, hold));
    const w = q.w * hold.w - dot(q, hold);
    return scale(unit(v), 2 * Math.atan2(length(v), Math.abs(w)) * (w < 0 ? -1 : 1));
  }
  const target = sasTargetVector(state);
  if (!target || length(target) < 1e-8) return vec();
  const local = rotate(target, q);
  const axis = cross(thrustAxis, local);
  return scale(length(axis) > 1e-10 ? unit(axis) : vec(1), Math.atan2(length(axis), local.y));
}

export function steeringRate(state, commands, dt, engines = poweredSegment(state, state.throttle).engines) {
  const input = vec(commands.pitch ?? 0, commands.roll ?? 0, commands.yaw ?? 0);
  const center = state.vehicle[state.activeStage].base + state.comY;
  let wheel = 0, finLever = 0, finRoll = 0;
  for (const p of attachedParts(state)) {
    wheel += p.wheelTorque ?? 0;
    if (p.type === 'fin') {
      const load = dynamicPressure(state) * p.diameter * p.height;
      finLever += load * (center - p.y);
      finRoll += load * Math.hypot(p.x, p.z);
    }
  }
  let tilt = wheel + 0.3 * Math.abs(finLever), roll = wheel + 0.3 * finRoll;
  for (const { part, thrust } of engines) {
    const lateral = (state.throttle > 0 ? thrust : 0) * Math.sin(part.gimbal ?? 0);
    tilt += lateral * Math.abs(center - part.y);
    roll += lateral * Math.hypot(part.x, part.z);
  }
  const limit = vec(tilt, roll, tilt);
  const aero = finLever ? scale(cross(thrustAxis, rotate(unit(surfaceVelocity(state)), inverse(state.attitude))), finLever) : vec();
  const manual = length(input) > 0;
  if (manual || !state.sas || state.landed) state.holdAttitude = null;
  else state.holdAttitude ??= state.attitude;
  const error = state.sas && !manual ? holdError(state) : vec();
  const torque = vec();
  for (const axis of ['x', 'y', 'z']) {
    const w = state.angularVelocity[axis];
    const I = Math.max(1, state.inertia[axis]);
    const authority = limit[axis] / I;
    let acceleration = input[axis] * authority;
    if (state.sas) {
      const e = error[axis];
      const rate = manual ? input[axis] * 0.52 : clamp(4 * e, Math.sqrt(1.65 * authority * Math.abs(e)));
      acceleration = clamp((rate - w) * Math.min(12, 1 / dt), authority);
    }
    torque[axis] = acceleration * I + aero[axis];
  }
  // Euler's equation in principal body axes. The midpoint keeps free precession
  // stable without damping a coasting craft when SAS is disengaged.
  const I = state.inertia;
  const derivative = w => {
    const momentum = vec(I.x * w.x, I.y * w.y, I.z * w.z);
    const net = sub(torque, cross(w, momentum));
    return vec(net.x / Math.max(1, I.x), net.y / Math.max(1, I.y), net.z / Math.max(1, I.z));
  };
  const w = state.angularVelocity;
  const midpoint = add(w, scale(derivative(w), dt / 2));
  return add(w, scale(derivative(midpoint), dt));
}
