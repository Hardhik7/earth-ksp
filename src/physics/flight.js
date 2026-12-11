import { bodies } from './solarSystem.js';
import { dockingTranslation } from './docking.js';
import { rcsSegment } from './rcs.js';
import { poweredSegment } from '../rocket/feeds.js';
import { dragDiameter, massProperties, supportDepth } from '../rocket/massProperties.js';
import { igniteOnThrottle } from '../rocket/staging.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { steeringRate, thrustAxis } from './attitude.js';
import { integratedSoiCrossing } from './encounter.js';
import { switchPrimary, spinRate } from './bodies.js';
import { groundVelocity, rotateEarth } from './earthFrame.js';
import { contactTime, impactPosition } from './events.js';
import { gravity } from './gravity.js';
import { recordImpulse } from './maneuver.js';
import { integrate } from './rk4.js';
import { destroyVehicle, canopyArea, inflationAfter, packStageIndex, updateChute, recordFlight, resolveContact, updateThermal } from './recovery.js';
import { add, dot, length, rotate, rotateLocal, scale, unit } from './vectors.js';

export function followGround(body, dt) {
  rotateGround(body, spinRate(body.dominantBody) * dt);
}

export function rotateGround(body, rotation) {
  body.position = rotateEarth(body.position, rotation);
  body.velocity = groundVelocity(body.position, body.dominantBody);
  const angle = rotation / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { x, y, z, w } = body.attitude;
  body.attitude = { x: c * x + s * z, y: c * y + s * w, z: c * z - s * x, w: c * w - s * y };
}

export function advanceFlight(state, dt, commands = {}) {
  const primary = bodies[state.dominantBody ?? 'earth'];
  if (primary.isGasGiant && length(state.position) <= primary.radius) {
    destroyVehicle(state, 'Atmospheric Crush');
    return 0;
  }
  const diameter = dragDiameter(state);
  const cheats = state.cheats ?? {};
  const infiniteFuel = Boolean(cheats.infiniteFuel);
  const gravMult = cheats.gravityMultiplier ?? 1;
  const siteId = state.selectedLaunchSiteId;
  igniteOnThrottle(state);
  function split(duration, segment, epoch, jets) {
    updateChute(state, 0);
    const packStage = state.chute.phase === 'packed' ? null : state.vehicle[packStageIndex(state)];
    const chuteArea = offset => canopyArea(packStage, state.chute, inflationAfter(state.chute, offset));
    const interval = duration;
    const predicted = steeringRate(state, commands, duration, segment.engines);
    const rateAt = t => add(scale(state.angularVelocity, 1 - t / interval), scale(predicted, t / interval));
    const midpointRate = t => scale(add(state.angularVelocity, rateAt(t)), 0.5);
    const attitudeAt = t => rotateLocal(state.attitude, midpointRate(t), t);
    const start = { position: state.position, velocity: state.velocity, fuel: state.wetMass };
    const sample = time => integrate(start, time, (point, offset) => {
      const mass = point.fuel;
      const drag = dragAcceleration({ ...point, dominantBody: state.dominantBody }, diameter, mass, chuteArea(offset));
      const acceleration = add(gravity(point.position, state.dominantBody, gravMult), drag);
      const attitude = attitudeAt(offset);
      const force = jets ? add(scale(thrustAxis, segment.thrust), jets.force) : scale(thrustAxis, segment.thrust);
      return {
        position: point.velocity,
        velocity: add(acceleration, scale(rotate(force, attitude), 1 / mass)),
        fuel: infiniteFuel ? 0 : -(segment.flow + (jets?.flow ?? 0)),
      };
    });
    let end = sample(duration);
    const crossing = integratedSoiCrossing(state.dominantBody, start, end, epoch, duration, sample);
    if (crossing !== null) {
      duration = crossing;
      end = sample(duration);
    }
    const contact = contactTime(start, end, duration, sample, epoch, state.dominantBody,
      primary.isGasGiant ? undefined : (position, t) => supportDepth(state, position, attitudeAt(t)), siteId);
    const final = contact === null ? end : sample(contact);
    const flown = contact ?? duration;
    const finalRate = rateAt(flown);
    const finalAttitude = attitudeAt(flown);
    if (state.maneuver && segment.thrust) {
      const midpoint = attitudeAt(flown / 2);
      state.maneuver = recordImpulse(state.maneuver, segment, rotate(thrustAxis, midpoint), start.fuel, flown);
    }
    if (!infiniteFuel) { segment.consume(flown); jets?.consume(flown); }
    state.position = final.position;
    state.velocity = final.velocity;
    state.attitude = finalAttitude;
    state.angularVelocity = finalRate;
    state.maxQ = Math.max(state.maxQ, dynamicPressure(state));
    const mass = final.fuel;
    const drag = dragAcceleration(state, diameter, mass, chuteArea(flown));
    state.chute.inflation = inflationAfter(state.chute, flown);
    recordFlight(state, length(add(drag, scale(rotate(thrustAxis, state.attitude), segment.thrust / mass))));
    updateThermal(state, flown);
    // The RK4 velocity is the mass-weighted rigid-body velocity. Removing mass
    // reassigns the reference point within the surviving hull, also during a burn.
    const priorCenter = state.comY;
    Object.assign(state, massProperties(state));
    const shiftedPosition = add(state.position, scale(rotate(thrustAxis, finalAttitude), state.comY - priorCenter));
    if (contact !== null && primary.isGasGiant) {
      destroyVehicle(state, 'Atmospheric Crush');
    } else if (contact !== null && !state.crashed) {
      resolveContact(state, epoch + contact);
      state.position = impactPosition(shiftedPosition, epoch + contact, state.dominantBody, supportDepth(state, shiftedPosition), siteId);
      if (state.landed) {
        state.angularVelocity = scale(state.angularVelocity, 0);
        state.velocity = groundVelocity(state.position, state.dominantBody);
      }
    } else state.position = shiftedPosition;
    if (crossing !== null && contact === null && !state.crashed) {
      switchPrimary(state, epoch + flown);
      state.maneuver = null;
      if (state.sasMode === 'maneuver') state.sasMode = 'stability';
    }
    return flown;
  }

  let elapsed = 0;
  while (elapsed < dt && !state.crashed) {
    const segment = poweredSegment(state, state.throttle, dt - elapsed, false, infiniteFuel);
    const translation = state.dockingMode
      ? dockingTranslation(commands.translation, state.attitude, commands.cameraBasis)
      : commands.translation;
    const jets = rcsSegment(state, translation, infiniteFuel);
    const duration = Math.min(segment.duration, jets?.duration ?? Infinity);
    state.rcsFiring = jets?.input ?? null;
    const thrust = segment.thrust;
    if (state.landed) {
      const axis = rotate(thrustAxis, state.attitude);
      const radial = unit(state.position);
      const support = length(gravity(state.position, state.dominantBody, gravMult)) + dot(groundVelocity(state.velocity, state.dominantBody), radial);
      const lift = jets ? dot(rotate(jets.force, state.attitude), radial) : 0;
      if (thrust * dot(axis, radial) + lift > state.wetMass * support) {
        state.landed = false;
        state.lunarTouchdown = false;
        state.mission.result = null;
      }
    }
    if (state.landed) {
      if (commands.pitch || commands.yaw || commands.roll) {
        state.angularVelocity = steeringRate(state, commands, duration, segment.engines);
        state.attitude = rotateLocal(state.attitude, state.angularVelocity, duration);
      } else state.angularVelocity = scale(state.angularVelocity, 0);
      if (!infiniteFuel) { segment.consume(duration); jets?.consume(duration); }
      Object.assign(state, massProperties(state));
      state.position = impactPosition(state.position, state.time + elapsed, state.dominantBody, supportDepth(state), siteId);
      followGround(state, duration);
    } else {
      elapsed += split(duration, segment, state.time + elapsed, jets);
      continue;
    }
    elapsed += duration;
  }
  return elapsed;
}
