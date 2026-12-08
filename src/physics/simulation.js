import { inertialState, moonAt } from './bodies.js';
import { SOI_WARP_LEAD, soiCrossingTime } from './encounter.js';
import { advanceDebris, coastDebris, railsBoundary } from './debris.js';
import { advanceFlight } from './flight.js';
import { recordFlight, updateThermal } from './recovery.js';
import { orbitalElements } from './orbit.js';
import { burnSegment } from '../rocket/propulsion.js';
import { separate } from '../rocket/staging.js';
import { burnSchedule } from '../rocket/burnTime.js';
import { attachedDryMass } from '../rocket/vehicle.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { referenceVelocity, steeringRate, thrustAxis, velocityModeOf } from './attitude.js';
import { MOON_SOI, PHYSICS_STEP, RAILS_WARP_THRESHOLD, SURFACE_GRAVITY } from './constants.js';
import { groundVelocity, surfaceVelocity } from './earthFrame.js';
import { gravity } from './gravity.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { editNode, placeNode } from './maneuver.js';
import { canopyArea, packStageIndex } from './recovery.js';
import { altitudeOf, createState, elevation } from './state.js';
import { add, dot, length, rotate, rotateLocal, scale, sub, unit } from './vectors.js';

const clamp01 = n => Math.max(0, Math.min(1, n));
export function createSimulation(orbit = false, vehicle) {
  return simulateFlight(createState(orbit, vehicle));
}

export function simulateFlight(initialState) {
  const state = { ...initialState, maxQ: 0, maneuver: null };
  let rails = null;
  let reachedRailsBoundary = false;
  let warpInterrupted = false;
  let burnWarpStop = null;

  function armBurnWarp() {
    const schedule = burnSchedule(state);
    if (!schedule || schedule.remaining < 1e-8 || schedule.warpStop <= state.time || warpLimit() !== Infinity) return false;
    burnWarpStop = schedule.warpStop;
    return true;
  }

  function applyCommands(commands) {
    if (state.mission.result) return;
    if (commands.toggleLegs && state.vehicle.slice(state.activeStage).some(s => s.legs)) state.legsDeployed = !state.legsDeployed;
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
    reachedRailsBoundary = false;
    applyCommands(commands);
    state.throttle = clamp01(commands.throttle ?? state.throttle + (commands.throttleAxis ?? 0) * 0.52 * dt);
    state.angularVelocity = steeringRate(state, commands, dt);
    if (state.cheats?.freezePhysics) {
      state.attitude = rotateLocal(state.attitude, state.angularVelocity, dt);
      return;
    }
    dt = advanceFlight(state, dt);
    for (const debris of state.debris) advanceDebris(debris, dt, state.time, state.vehicle);
    state.time += dt;
  }

  function warpLimit(input = {}) {
    if (state.mission.result || state.cheats?.freezePhysics || (state.cheats?.gravityMultiplier ?? 1) !== 1) {
      return RAILS_WARP_THRESHOLD;
    }
    const i = state.activeStage;
    const stage = state.vehicle[i];
    const throttle = input.throttleAxis > 0 ? 1 : state.throttle;
    const powered = burnSegment(stage, throttle, state.fuel[i], state.solids[i], state.solidLit || throttle > 0);
    return powered.thrust > 0 || state.throttle > 0 || input.throttleAxis > 0 || length(state.position) <= railsBoundary(state.dominantBody) + 1e-7
      || reachedRailsBoundary || state.landed || state.crashed ? RAILS_WARP_THRESHOLD : Infinity;
  }

  function approachingEvent() {
    const burn = burnSchedule(state);
    if (burn?.remaining > 1e-8 && burn.warpStop <= state.time && state.time <= burn.start) return true;
    const moon = moonAt(state.time);
    const lunar = state.dominantBody === 'moon';
    const offset = lunar ? state.position : sub(state.position, moon.position);
    const velocity = lunar ? state.velocity : sub(state.velocity, moon.velocity);
    const clearance = Math.abs(length(offset) - MOON_SOI);
    if (clearance > SOI_WARP_LEAD * (length(velocity) + 1000)) return false;
    return soiCrossingTime(state, state.time, SOI_WARP_LEAD) <= SOI_WARP_LEAD;
  }

  function advanceRails(duration, input = {}) {
    warpInterrupted = false;
    if (duration <= 0 || warpLimit(input) === RAILS_WARP_THRESHOLD) return 0;
    if (!rails) {
      rails = { dominantBody: state.dominantBody, position: state.position, velocity: state.velocity, epoch: state.time };
      rails.entry = inboundCrossingTime(rails, railsBoundary(state.dominantBody));
    }
    const entry = rails.epoch + rails.entry;
    const burn = burnSchedule(state);
    const stop = burn?.remaining > 1e-8 && Number.isFinite(burn.start) && burn.start >= state.time
      ? Math.max(state.time, burn.warpStop) : Infinity;
    const limit = Math.min(state.time + duration, entry, burnWarpStop ?? stop);
    const crossing = soiCrossingTime(state, state.time, Math.max(0, limit - state.time + SOI_WARP_LEAD));
    const soiStop = state.time + Math.max(0, crossing - SOI_WARP_LEAD);
    const end = Math.min(limit, soiStop);
    warpInterrupted = end === soiStop || end === stop || end === burnWarpStop;
    if (warpInterrupted) burnWarpStop = null;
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
    if (end === entry) {
      burnWarpStop = null;
      reachedRailsBoundary = true;
      rails = null;
    }
    return dt;
  }

  function snapshot() {
    const i = state.activeStage;
    const fuel = state.fuel[i];
    const stage = state.vehicle[i];
    const axis = rotate(thrustAxis, state.attitude);
    const relative = { position: { ...state.position }, velocity: { ...state.velocity }, dominantBody: state.dominantBody };
    const speed = length(state.velocity);
    const solidFuel = state.solids[i];
    const maxThrust = state.crashed ? 0 : burnSegment(stage, 1, fuel, solidFuel, true).thrust;
    const { liquidThrust, solidThrust } = burnSegment(stage, state.throttle, fuel, solidFuel, state.solidLit);
    const totalThrust = state.crashed ? 0 : liquidThrust + solidThrust;
    const totalMass = attachedDryMass(i, state.fuel, state.vehicle, state.solids, state.ablator) + fuel + solidFuel;
    const capacity = stage.tank.capacity + (stage.booster?.capacity ?? 0);
    const gravMult = state.cheats?.gravityMultiplier ?? 1;
    let gForce = 0;
    if (state.landed && !state.crashed) {
      const radial = unit(state.position);
      const support = length(gravity(state.position, state.dominantBody, gravMult)) + dot(groundVelocity(state.velocity, state.dominantBody), radial);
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
      ...inertialState(state, state.time),
      relative,
      attitude: { ...state.attitude },
      angularVelocity: { ...state.angularVelocity },
      fuel: [...state.fuel],
      solids: [...state.solids],
      liquidThrust: state.crashed ? 0 : liquidThrust,
      solidThrust: state.crashed ? 0 : solidThrust,
      debris: state.debris.map(item => ({
        ...item, ...inertialState(item, state.time), attitude: { ...item.attitude },
      })),
      telemetry: {
        altitude: altitudeOf(state.position, state.dominantBody),
        surfaceSpeed: length(surfaceVelocity(state)),
        orbitalSpeed: speed,
        velocityMode: velocityModeOf(state),
        referenceVelocity: referenceVelocity(state),
        fuelRatio: capacity ? (fuel + solidFuel) / capacity : 0,
        peakTwr: gravMult > 0 ? maxThrust / (totalMass * length(gravity(state.position, state.dominantBody, gravMult))) : 0,
        pitch: elevation(state.position, axis),
        dynamicPressure: dynamicPressure(state),
        gForce,
      },
    };
  }

  function mutateState(fn) {
    rails = null;
    reachedRailsBoundary = false;
    burnWarpStop = null;
    fn(state);
  }

  return { applyCommands, step, advanceRails, warpLimit, approachingEvent, snapshot, armBurnWarp, mutateState,
    get warpInterrupted() { return warpInterrupted; },
    get burnWarpArmed() { return burnWarpStop !== null; },
    cancelBurnWarp() { burnWarpStop = null; },
  };
}


