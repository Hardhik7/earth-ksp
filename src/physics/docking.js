import { attachedParts } from '../rocket/feeds.js';
import { add, cross, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from './vectors.js';

export const STATION_FACE_Y = 2.6;
const normal = Object.freeze(vec(0, 1, 0));
const inward = Object.freeze(vec(0, -1, 0));
const radians = Math.PI / 180;
const inverse = q => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function canUseDockingMode(state) {
  return !!state.target && !state.crashed;
}

export function toggleDockingMode(state) {
  state.dockingMode = canUseDockingMode(state) && !state.dockingMode;
  if (state.dockingMode) state.rcs = true;
}

export function dockingScreenBasis(attitude, cameraBasis) {
  if (!cameraBasis?.camUp || !cameraBasis?.camRight || !cameraBasis?.camForward) return null;
  const nose = unit(rotate(normal, attitude));
  const { camUp, camRight, camForward } = cameraBasis;
  let u = sub(camUp, scale(nose, dot(camUp, nose)));
  if (length(u) < 1e-3) {
    const negFwd = scale(camForward, -1);
    u = sub(negFwd, scale(nose, dot(negFwd, nose)));
  }
  const up = unit(u);
  let right = unit(cross(nose, up));
  if (dot(right, camRight) < -1e-3) right = scale(right, -1);
  return { right, up, nose };
}

export function dockingTranslation(translation, attitude, cameraBasis) {
  if (!translation) return null;
  const basis = dockingScreenBasis(attitude, cameraBasis);
  if (!basis) return translation;
  const world = add(
    add(scale(basis.right, translation.x), scale(basis.nose, translation.y)),
    scale(basis.up, translation.z),
  );
  return rotate(world, inverse(attitude));
}

export function craftPort(state) {
  const part = attachedParts(state).findLast(p => !p.branch);
  if (part?.type !== 'port') return null;
  const arm = vec(0, part.y + part.height / 2 - state.vehicle[state.activeStage].base - state.comY);
  return { arm, position: add(state.position, rotate(arm, state.attitude)),
    normal: rotate(normal, state.attitude),
    velocity: add(state.velocity, rotate(cross(state.angularVelocity, arm), state.attitude)) };
}

export function stationPort(target) {
  if (!target?.station) return null;
  return { position: add(target.position, scale(normal, STATION_FACE_Y)), normal, velocity: { ...target.velocity } };
}

export function dockingGeometry(state) {
  if (state.crashed || state.dominantBody !== 'earth') return null;
  const station = stationPort(state.docked ? state.station : state.target);
  const craft = station && craftPort(state);
  if (!craft) return null;
  const offset = sub(station.position, craft.position);
  const velocity = sub(craft.velocity, station.velocity);
  const lateral = sub(offset, scale(normal, dot(offset, normal)));
  const local = rotate(lateral, inverse(state.attitude));
  return { station, craft, offset, velocity, distance: length(offset), speed: length(velocity),
    closure: dot(velocity, unit(offset)), x: local.x, y: local.z,
    angle: Math.atan2(length(cross(craft.normal, inward)), dot(craft.normal, inward)) };
}

function align(state, arm, station) {
  const local = rotate(inward, inverse(state.attitude));
  const axis = cross(normal, local);
  state.attitude = rotateLocal(state.attitude, unit(axis), Math.atan2(length(axis), dot(normal, local)));
  state.position = sub(station.position, rotate(arm, state.attitude));
  state.velocity = { ...station.velocity };
  state.angularVelocity = vec();
  state.rcsFiring = null;
  state.throttle = 0;
  state.sas = false;
  state.holdAttitude = null;
}

export function followDock(state) {
  if (!state.docked) return;
  const port = stationPort(state.station), craft = craftPort(state);
  if (!port || !craft) { state.docked = false; return; }
  align(state, craft.arm, port);
}

export function undock(state) {
  if (!state.docked) return;
  state.docked = false;
  state.velocity = add(state.velocity, scale(normal, 0.5));
  state.cooldownUntil = state.time + 5;
}

export function dockingStep(state, dt) {
  const g = dockingGeometry(state);
  if (!g || state.landed) return;
  if (g.distance > 3 || state.time >= state.cooldownUntil) state.cooldownUntil = 0;
  if (state.cooldownUntil || g.distance >= 5) return;
  const front = g.offset.y <= 0;
  if (front && g.distance < 0.25 && g.speed < 0.8 && g.angle < 12 * radians) {
    state.docked = true;
    align(state, g.craft.arm, g.station);
  } else if (front && g.distance < 2 && g.speed < 1.5 && g.angle < 22 * radians) {
    // Damped linear and angular springs at the two collar faces.
    const pull = sub(scale(g.offset, 0.85), scale(g.velocity, 1.7));
    state.velocity = add(state.velocity, scale(pull, dt));
    const torqueAxis = cross(normal, rotate(inward, inverse(state.attitude)));
    state.angularVelocity = add(scale(state.angularVelocity, Math.exp(-3 * dt)), scale(torqueAxis, 3 * dt));
    // The capture ring can compress to the face but cannot pull through it.
    const tipRate = rotate(cross(state.angularVelocity, g.craft.arm), state.attitude);
    const axialRate = state.velocity.y - g.station.velocity.y + tipRate.y;
    if (g.distance < 0.25 && axialRate * dt <= g.offset.y) {
      state.velocity.y -= axialRate;
    }
    state.holdAttitude = null;
  } else if (g.distance < 0.6 && g.closure > 0 && (g.speed >= 2 || g.angle >= 30 * radians)) {
    state.velocity = sub(state.velocity, scale(unit(g.offset), g.closure + 0.35));
    state.cooldownUntil = state.time + 5;
  }
}
