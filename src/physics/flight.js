import { burnSegment } from '../rocket/propulsion.js';
import { attachedDryMass } from '../rocket/vehicle.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { thrustAxis } from './attitude.js';
import { integratedSoiCrossing } from './encounter.js';
import { switchPrimary, spinRate } from './bodies.js';
import { groundVelocity, rotateEarth } from './earthFrame.js';
import { contactTime, impactPosition } from './events.js';
import { gravity } from './gravity.js';
import { recordImpulse } from './maneuver.js';
import { integrate } from './rk4.js';
import { canopyArea, inflationAfter, packStageIndex, updateChute, recordFlight, resolveContact, updateThermal } from './recovery.js';
import { add, dot, length, rotate, rotateLocal, scale, unit } from './vectors.js';

export function followGround(body, dt) {
  body.position = rotateEarth(body.position, spinRate(body.dominantBody) * dt);
  body.velocity = groundVelocity(body.position, body.dominantBody);
  const angle = spinRate(body.dominantBody) * dt / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { x, y, z, w } = body.attitude;
  body.attitude = { x: c * x + s * z, y: c * y + s * w, z: c * z - s * x, w: c * w - s * y };
}

export function advanceFlight(state, dt) {
  const i = state.activeStage;
  const stage = state.vehicle[i];
  const baseMass = attachedDryMass(i, state.fuel, state.vehicle, state.solids, state.ablator);
  const cheats = state.cheats ?? {};
  const infiniteFuel = Boolean(cheats.infiniteFuel);
  const gravMult = cheats.gravityMultiplier ?? 1;
  if (state.throttle > 0 && state.solids[i] > 0) state.solidLit = true;
  const axis = rotate(thrustAxis, state.attitude);
  function split(duration, segment, epoch) {
    updateChute(state, 0);
    const packStage = state.chute.phase === 'packed' ? null : state.vehicle[packStageIndex(state)];
    const chuteArea = offset => canopyArea(packStage, state.chute, inflationAfter(state.chute, offset));
    const start = { position: state.position, velocity: state.velocity, fuel: state.fuel[i] + state.solids[i] };
    const sample = time => integrate(start, time, (point, offset) => {
      const mass = baseMass + Math.max(0, point.fuel);
      const drag = dragAcceleration({ ...point, dominantBody: state.dominantBody }, stage.dragArea ?? stage.diameter, mass, chuteArea(offset));
      const acceleration = add(gravity(point.position, state.dominantBody, gravMult), drag);
      const attitude = rotateLocal(state.attitude, state.angularVelocity, offset);
      return {
        position: point.velocity,
        velocity: add(acceleration, scale(rotate(thrustAxis, attitude), segment.thrust / mass)),
        fuel: infiniteFuel ? 0 : -segment.flow,
      };
    });
    let end = sample(duration);
    const crossing = integratedSoiCrossing(state.dominantBody, start, end, epoch, duration, sample);
    if (crossing !== null) {
      duration = crossing;
      end = sample(duration);
    }
    const contact = contactTime(start, end, duration, sample, epoch, state.dominantBody);
    const final = contact === null ? end : sample(contact);
    const flown = contact ?? duration;
    const remaining = segment.remaining(flown);
    if (state.maneuver && segment.thrust) {
      const midpoint = rotateLocal(state.attitude, state.angularVelocity, flown / 2);
      state.maneuver = recordImpulse(state.maneuver, segment, rotate(thrustAxis, midpoint), baseMass + start.fuel, flown);
    }
    if (!infiniteFuel) {
      state.fuel[i] = remaining.fuel;
      state.solids[i] = remaining.solidFuel;
    }
    state.position = final.position;
    state.velocity = final.velocity;
    state.attitude = rotateLocal(state.attitude, state.angularVelocity, flown);
    state.maxQ = Math.max(state.maxQ, dynamicPressure(state));
    const mass = baseMass + final.fuel;
    const drag = dragAcceleration(state, stage.dragArea ?? stage.diameter, mass, chuteArea(flown));
    state.chute.inflation = inflationAfter(state.chute, flown);
    recordFlight(state, length(add(drag, scale(rotate(thrustAxis, state.attitude), segment.thrust / mass))));
    updateThermal(state, flown);
    if (contact !== null && !state.mission.result) {
      resolveContact(state, epoch + contact);
      state.position = impactPosition(state.position, epoch + contact, state.dominantBody);
      state.velocity = groundVelocity(state.position, state.dominantBody);
    }
    if (crossing !== null && contact === null) {
      switchPrimary(state, epoch + flown);
      state.maneuver = null;
      if (state.sasMode === 'maneuver') state.sasMode = 'stability';
    }
    return flown;
  }

  let elapsed = 0;
  while (elapsed < dt && !state.mission.result) {
    const segment = burnSegment(stage, state.throttle, state.fuel[i], state.solids[i], state.solidLit, dt - elapsed);
    const { duration, thrust } = segment;
    if (state.landed) {
      const radial = unit(state.position);
      const support = length(gravity(state.position, state.dominantBody, gravMult)) + dot(groundVelocity(state.velocity, state.dominantBody), radial);
      const supportedMass = baseMass + state.fuel[i] + state.solids[i];
      if (thrust * dot(axis, radial) > supportedMass * support) {
        state.landed = false;
        state.lunarTouchdown = false;
      }
    }
    if (state.landed) {
      const remaining = segment.remaining(duration);
      if (!infiniteFuel) {
        state.fuel[i] = remaining.fuel;
        state.solids[i] = remaining.solidFuel;
      }
      followGround(state, duration);
    } else {
      elapsed += split(duration, segment, state.time + elapsed);
      continue;
    }
    elapsed += duration;
  }
  return elapsed;
}

