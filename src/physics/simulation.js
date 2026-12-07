import { advanceFlight, followGround } from './flight.js';
import { recordFlight, updateThermal } from './recovery.js';
import { orbitalElements } from './orbit.js';
import { burnSegment } from '../rocket/propulsion.js';
import { separate } from '../rocket/staging.js';
import { burnSchedule } from '../rocket/burnTime.js';
import { attachedDryMass } from '../rocket/vehicle.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { referenceVelocity, steeringRate, thrustAxis, velocityModeOf } from './attitude.js';
import { ATMOSPHERE_TOP, EARTH_RADIUS, PHYSICS_STEP, RAILS_WARP_THRESHOLD, SURFACE_GRAVITY } from './constants.js';
import { groundVelocity, surfaceVelocity } from './earthFrame.js';
import { contactTime, impactPosition } from './events.js';
import { gravity } from './gravity.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { integrate } from './rk4.js';
import { editNode, placeNode } from './maneuver.js';
import { canopyArea, packStageIndex } from './recovery.js';
import { altitudeOf, createState, elevation } from './state.js';
import { add, dot, length, rotate, rotateLocal, scale, unit } from './vectors.js';

const clamp01 = n => Math.max(0, Math.min(1, n));
const boundary = EARTH_RADIUS + ATMOSPHERE_TOP;

function advanceDebris(debris, dt, epoch, vehicle) {
  if (debris.landed) return followGround(debris, dt);
  const stage = vehicle[debris.stage];
  const diameter = stage.dragArea ?? stage.diameter;
  const mass = debris.dryMass + debris.fuel + debris.ablator;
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
    if (state.mission.result) return;
    if (commands.armChutes && state.chute.phase === 'packed' && state.vehicle.slice(state.activeStage).some(s => s.chutes)) {
      state.chute.phase = 'armed';
    }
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
    if (state.mission.result) return;
    rails = null;
    enteredAtmosphere = false;
    applyCommands(commands);
    state.throttle = clamp01(commands.throttle ?? state.throttle + (commands.throttleAxis ?? 0) * 0.52 * dt);
    state.angularVelocity = steeringRate(state, commands, dt);
    dt = advanceFlight(state, dt);
    for (const debris of state.debris) advanceDebris(debris, dt, state.time, state.vehicle);
    state.time += dt;
  }

  function warpLimit(input = {}) {
    if (state.mission.result) return RAILS_WARP_THRESHOLD;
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
    const orbit = orbitalElements(state);
    if (orbit?.ap?.eta != null && orbit.ap.eta <= dt) state.mission.maxAltitude = Math.max(state.mission.maxAltitude, orbit.ap.altitude);
    Object.assign(state, propagateKepler(rails, end - rails.epoch));
    if (dt > 0) {
      state.angularVelocity = steeringRate(state, input, dt);
      state.attitude = rotateLocal(state.attitude, state.angularVelocity, dt);
      for (const debris of state.debris) coastDebris(debris, dt, state.time, state.vehicle);
    }
    state.time = end;
    recordFlight(state);
    updateThermal(state, dt);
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
    const totalThrust = state.crashed ? 0 : liquidThrust + solidThrust;
    const totalMass = attachedDryMass(i, state.fuel, state.vehicle, state.solids, state.ablator) + fuel + solidFuel;
    const capacity = stage.tank.capacity + (stage.booster?.capacity ?? 0);
    let gForce = 0;
    if (state.landed && !state.crashed) {
      const radial = unit(state.position);
      const support = length(gravity(state.position)) + dot(groundVelocity(state.velocity), radial);
      gForce = dot(radial, axis) * support / SURFACE_GRAVITY;
    } else if (!state.crashed && totalMass > 0) {
      const packStage = state.chute.phase === 'packed' ? null : state.vehicle[packStageIndex(state)];
      const drag = dragAcceleration(state, stage.dragArea ?? stage.diameter, totalMass, canopyArea(packStage, state.chute, state.chute.inflation));
      gForce = dot(add(drag, scale(axis, totalThrust / totalMass)), axis) / SURFACE_GRAVITY;
    }
    return {
      ...state,
      mission: { ...state.mission },
      chute: { ...state.chute },
      skinTemperature: [...state.skinTemperature],
      ablator: [...state.ablator],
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
        peakTwr: maxThrust / (totalMass * length(gravity(state.position))),
        pitch: elevation(state.position, axis),
        dynamicPressure: dynamicPressure(state),
        gForce,
      },
    };
  }

  return { applyCommands, step, advanceRails, warpLimit, snapshot, armBurnWarp,
    get burnWarpArmed() { return burnWarpStop !== null; },
    cancelBurnWarp() { burnWarpStop = null; },
  };
}


