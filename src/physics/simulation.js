import { burnSegment } from '../rocket/propulsion.js';
import { separate } from '../rocket/staging.js';
import { burnSchedule } from '../rocket/burnTime.js';
import { attachedDryMass } from '../rocket/vehicle.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { referenceVelocity, steeringRate, thrustAxis, velocityModeOf } from './attitude.js';
import { ATMOSPHERE_TOP, EARTH_RADIUS, EARTH_ROTATION_RATE, PHYSICS_STEP, RAILS_WARP_THRESHOLD } from './constants.js';
import { groundVelocity, rotateEarth, surfaceVelocity } from './earthFrame.js';
import { contactTime, impactPosition } from './events.js';
import { gravity } from './gravity.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { integrate } from './rk4.js';
import { editNode, placeNode, recordImpulse } from './maneuver.js';
import { altitudeOf, createState, elevation } from './state.js';
import { add, dot, length, rotate, rotateLocal, scale, unit } from './vectors.js';

const clamp01 = n => Math.max(0, Math.min(1, n));
const boundary = EARTH_RADIUS + ATMOSPHERE_TOP;

function followGround(body, dt) {
  body.position = rotateEarth(body.position, EARTH_ROTATION_RATE * dt);
  body.velocity = groundVelocity(body.position);
  const angle = EARTH_ROTATION_RATE * dt / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { x, y, z, w } = body.attitude;
  body.attitude = { x: c * x + s * z, y: c * y + s * w, z: c * z - s * x, w: c * w - s * y };
}

function advanceFlight(state, dt) {
  const i = state.activeStage;
  const stage = state.vehicle[i];
  const baseMass = attachedDryMass(i, state.fuel, state.vehicle, state.solids);
  if (state.throttle > 0 && state.solids[i] > 0) state.solidLit = true;
  const axis = rotate(thrustAxis, state.attitude);
  function split(duration, segment, epoch) {
    const start = { position: state.position, velocity: state.velocity, fuel: state.fuel[i] + state.solids[i] };
    const sample = time => integrate(start, time, (point, offset) => {
      const mass = baseMass + Math.max(0, point.fuel);
      const acceleration = add(gravity(point.position), dragAcceleration(point, stage.dragArea ?? stage.diameter, mass));
      const attitude = rotateLocal(state.attitude, state.angularVelocity, offset);
      return {
        position: point.velocity,
        velocity: add(acceleration, scale(rotate(thrustAxis, attitude), segment.thrust / mass)),
        fuel: -segment.flow,
      };
    });
    const end = sample(duration);
    const contact = contactTime(start, end, duration, sample, epoch);
    const final = contact === null ? end : sample(contact);
    const remaining = segment.remaining(contact ?? duration);
    if (state.maneuver && segment.thrust) {
      const burnTime = contact ?? duration;
      const midpoint = rotateLocal(state.attitude, state.angularVelocity, burnTime / 2);
      state.maneuver = recordImpulse(state.maneuver, segment, rotate(thrustAxis, midpoint), baseMass + start.fuel, burnTime);
    }
    state.fuel[i] = remaining.fuel;
    state.solids[i] = remaining.solidFuel;
    state.position = final.position;
    state.velocity = final.velocity;
    state.attitude = rotateLocal(state.attitude, state.angularVelocity, contact ?? duration);
    state.maxQ = Math.max(state.maxQ, dynamicPressure(state));
    if (contact !== null) {
      state.position = impactPosition(state.position, epoch + contact);
      state.velocity = groundVelocity(state.position);
      state.throttle = 0;
      state.crashed = true;
      followGround(state, duration - contact);
    }
  }

  let elapsed = 0;
  while (elapsed < dt && !state.crashed) {
    const segment = burnSegment(stage, state.throttle, state.fuel[i], state.solids[i], state.solidLit, dt - elapsed);
    const { duration, thrust } = segment;
    if (state.landed) {
      const radial = unit(state.position);
      const support = length(gravity(state.position)) + dot(groundVelocity(state.velocity), radial);
      const supportedMass = baseMass + state.fuel[i] + state.solids[i];
      if (thrust * dot(axis, radial) > supportedMass * support) state.landed = false;
    }
    if (state.landed) {
      const remaining = segment.remaining(duration);
      state.fuel[i] = remaining.fuel;
      state.solids[i] = remaining.solidFuel;
      followGround(state, duration);
    } else {
      split(duration, segment, state.time + elapsed);
    }
    elapsed += duration;
  }
  if (elapsed < dt) followGround(state, dt - elapsed);
}

function advanceDebris(debris, dt, epoch, vehicle) {
  if (debris.landed) return followGround(debris, dt);
  const stage = vehicle[debris.stage];
  const diameter = stage.dragArea ?? stage.diameter;
  const mass = debris.dryMass + debris.fuel;
  const start = { position: debris.position, velocity: debris.velocity, fuel: debris.fuel };
  const sample = time => integrate(start, time, point => ({
    position: point.velocity,
    velocity: add(gravity(point.position), dragAcceleration(point, diameter, mass)),
    fuel: 0,
  }));
  const end = sample(dt);
  const contact = contactTime(start, end, dt, sample, epoch);
  Object.assign(debris, end);
  if (contact !== null) {
    debris.position = impactPosition(sample(contact).position, epoch + contact);
    debris.landed = true;
    followGround(debris, dt - contact);
  }
}

function coastDebris(debris, duration, epoch, vehicle) {
  let elapsed = 0;
  if (!debris.landed && length(debris.position) > boundary) {
    elapsed = Math.min(duration, inboundCrossingTime(debris, boundary));
    Object.assign(debris, propagateKepler(debris, elapsed));
  }
  while (elapsed < duration && !debris.landed) {
    const dt = Math.min(PHYSICS_STEP, duration - elapsed);
    advanceDebris(debris, dt, epoch + elapsed, vehicle);
    elapsed += dt;
  }
  if (elapsed < duration) followGround(debris, duration - elapsed);
}

export function createSimulation(orbit = false, vehicle) {
  const state = { ...createState(orbit, vehicle), maxQ: 0, maneuver: null };
  let rails = null;
  let enteredAtmosphere = false;
  let burnWarpStop = null;

  function armBurnWarp() {
    const schedule = burnSchedule(state);
    if (!schedule || schedule.remaining < 1e-8 || schedule.warpStop <= state.time || warpLimit() !== Infinity) return false;
    burnWarpStop = schedule.warpStop;
    return true;
  }

  function applyCommands(commands) {
    if ('nodeEpoch' in commands || commands.editNode || commands.deleteNode || commands.stage) burnWarpStop = null;
    if ('nodeEpoch' in commands) state.maneuver = placeNode(state, commands.nodeEpoch) ?? state.maneuver;
    if (state.maneuver && commands.editNode) state.maneuver = editNode(state.maneuver, commands.editNode);
    if (commands.deleteNode) {
      state.maneuver = null;
      if (state.sasMode === 'maneuver') state.sasMode = 'stability';
    }
    if (commands.toggleSas) state.sas = !state.sas;
    if (commands.sasMode && (commands.sasMode !== 'maneuver' || state.maneuver)) {
      state.sas = true;
      state.sasMode = commands.sasMode;
    }
    if (commands.velocityMode) state.velocityMode = commands.velocityMode;
    if (commands.stage) {
      separate(state);
      rails = null;
    }
    if (!state.crashed && commands.throttle !== undefined) state.throttle = clamp01(commands.throttle);
  }

  function step(commands = {}, dt = PHYSICS_STEP) {
    rails = null;
    enteredAtmosphere = false;
    applyCommands(commands);
    if (!state.crashed) {
      state.throttle = clamp01(commands.throttle ?? state.throttle + (commands.throttleAxis ?? 0) * 0.52 * dt);
      state.angularVelocity = steeringRate(state, commands, dt);
      advanceFlight(state, dt);
    } else followGround(state, dt);
    for (const debris of state.debris) advanceDebris(debris, dt, state.time, state.vehicle);
    state.time += dt;
  }

  function warpLimit(input = {}) {
    const i = state.activeStage;
    const stage = state.vehicle[i];
    const throttle = input.throttleAxis > 0 ? 1 : state.throttle;
    const powered = burnSegment(stage, throttle, state.fuel[i], state.solids[i], state.solidLit || throttle > 0);
    return powered.thrust > 0 || state.throttle > 0 || input.throttleAxis > 0 || length(state.position) <= boundary + 1e-7
      || enteredAtmosphere || state.landed || state.crashed ? RAILS_WARP_THRESHOLD : Infinity;
  }

  function advanceRails(duration, input = {}) {
    if (duration <= 0 || warpLimit(input) === RAILS_WARP_THRESHOLD) return 0;
    if (!rails) {
      rails = { position: state.position, velocity: state.velocity, epoch: state.time };
      rails.entry = inboundCrossingTime(rails, boundary);
    }
    const entry = rails.epoch + rails.entry;
    const end = Math.min(state.time + duration, entry, burnWarpStop ?? Infinity);
    const dt = end - state.time;
    Object.assign(state, propagateKepler(rails, end - rails.epoch));
    if (dt > 0) {
      state.angularVelocity = steeringRate(state, input, dt);
      state.attitude = rotateLocal(state.attitude, state.angularVelocity, dt);
      for (const debris of state.debris) coastDebris(debris, dt, state.time, state.vehicle);
    }
    state.time = end;
    if (end === burnWarpStop || end === entry) burnWarpStop = null;
    if (end === entry) {
      enteredAtmosphere = true;
      rails = null;
    }
    return dt;
  }

  function snapshot() {
    const i = state.activeStage;
    const fuel = state.fuel[i];
    const stage = state.vehicle[i];
    const axis = rotate(thrustAxis, state.attitude);
    const speed = length(state.velocity);
    const solidFuel = state.solids[i];
    const maxThrust = state.crashed ? 0 : burnSegment(stage, 1, fuel, solidFuel, true).thrust;
    const { liquidThrust, solidThrust } = burnSegment(stage, state.throttle, fuel, solidFuel, state.solidLit);
    const capacity = stage.tank.capacity + (stage.booster?.capacity ?? 0);
    return {
      ...state,
      burn: burnSchedule(state),
      position: { ...state.position },
      velocity: { ...state.velocity },
      attitude: { ...state.attitude },
      angularVelocity: { ...state.angularVelocity },
      fuel: [...state.fuel],
      solids: [...state.solids],
      liquidThrust: state.crashed ? 0 : liquidThrust,
      solidThrust: state.crashed ? 0 : solidThrust,
      debris: state.debris.map(item => ({
        ...item, position: { ...item.position }, velocity: { ...item.velocity }, attitude: { ...item.attitude },
      })),
      telemetry: {
        altitude: altitudeOf(state.position),
        surfaceSpeed: length(surfaceVelocity(state)),
        orbitalSpeed: speed,
        velocityMode: velocityModeOf(state),
        referenceVelocity: referenceVelocity(state),
        fuelRatio: capacity ? (fuel + solidFuel) / capacity : 0,
        peakTwr: maxThrust / ((attachedDryMass(i, state.fuel, state.vehicle, state.solids) + fuel + solidFuel) * length(gravity(state.position))),
        pitch: elevation(state.position, axis),
        dynamicPressure: dynamicPressure(state),
      },
    };
  }

  return { applyCommands, step, advanceRails, warpLimit, snapshot, armBurnWarp,
    get burnWarpArmed() { return burnWarpStop !== null; },
    cancelBurnWarp() { burnWarpStop = null; },
  };
}


