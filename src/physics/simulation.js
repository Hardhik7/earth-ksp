import { normalizeVehicle } from '../rocket/legacyVehicle.js';
import { inertialState, moonAt } from './bodies.js';
import { SOI_WARP_LEAD, soiCrossingTime } from './encounter.js';
import { advanceDebris, coastDebris, railsBoundary, scatterWreck } from './debris.js';
import { impactPosition } from './events.js';
import { railsContactTime } from './railsContact.js';
import { advanceFlight, followGround } from './flight.js';
import { recordFlight, updateThermal } from './recovery.js';
import { orbitalElements } from './orbit.js';
import { poweredSegment, initFeeds, importTotals, syncTotals } from '../rocket/feeds.js';
import { fireNext } from '../rocket/staging.js';
import { editFlightStages } from '../rocket/stagePlan.js';
import { burnSchedule } from '../rocket/burnTime.js';
import { dragDiameter, massProperties, supportDepth } from '../rocket/massProperties.js';
import { dragAcceleration, dynamicPressure } from './atmosphere.js';
import { referenceVelocity, steeringRate, thrustAxis, velocityModeOf } from './attitude.js';
import { MOON_SOI, PHYSICS_STEP, RAILS_WARP_THRESHOLD, SURFACE_GRAVITY } from './constants.js';
import { groundVelocity, surfaceVelocity } from './earthFrame.js';
import { gravity } from './gravity.js';
import { propagateKepler } from './kepler.js';
import { editNode, placeNode } from './maneuver.js';
import { canopyArea, packStageIndex } from './recovery.js';
import { altitudeOf, createState, elevation, groundRadius } from './state.js';
import { getLaunchSite } from './launchSites.js';
import { add, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from './vectors.js';
import { applyRendezvousScenario, createTargetTracker } from './targetTracker.js';
const clamp01 = n => Math.max(0, Math.min(1, n));
export function createSimulation(orbit = false, vehicle, launchSiteId) {
  const sim = simulateFlight(createState(orbit, vehicle, launchSiteId));
  if (orbit === 'rendezvous') sim.setupRendezvous();
  return sim;
}

export function simulateFlight(initialState) {
  const state = { ...initialState, selectedLaunchSiteId: getLaunchSite(initialState.selectedLaunchSiteId).id, maxQ: 0, maneuver: null };
  const targets = createTargetTracker(state);
  const legacy = state.vehicle.some(stage => !stage.nodes);
  state.vehicle = normalizeVehicle(state.vehicle);
  if (!state.propellant) initFeeds(state);
  importTotals(state);
  Object.assign(state, massProperties(state));
  if (legacy) {
    const axis = rotate(thrustAxis, state.attitude);
    state.position = add(state.position, scale(axis, state.comY));
    if (state.landed) state.velocity = groundVelocity(state.position, state.dominantBody);
    if (state.activeStage || state.throttle || state.solidLit) {
      const stage = state.vehicle[state.activeStage];
      state.actionIndex = stage.engine?.stageIndex ?? 0;
      for (const p of stage.nodes) if (p.type === 'engine' || (p.type === 'srb' && state.solidLit)) state.ignited[p.key] = true;
      state.groupedLaunch = true;
    }
    state.debris = state.debris.map(piece => ({ ...piece, nodes: state.vehicle[piece.stage].nodes,
      pivot: vec(0, state.vehicle[piece.stage].base) }));
  }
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
    if (state.crashed) return;
    if (commands.stageLocked !== undefined) state.stageLocked = Boolean(commands.stageLocked);
    if (commands.editStage) editFlightStages(state, commands.editStage);
    const stage = commands.stage && !state.stageLocked;
    if (commands.toggleLegs && state.vehicle.some((stage, i) => i >= state.activeStage && stage.legs)) {
      state.legsDeployed = !state.legsDeployed;
      Object.assign(state, massProperties(state));
      if (state.landed) {
        state.position = impactPosition(state.position, state.time, state.dominantBody, supportDepth(state), state.selectedLaunchSiteId);
        state.velocity = groundVelocity(state.position, state.dominantBody);
      }
    }
    if (commands.armChutes && state.chute.phase === 'packed' && state.vehicle.some((stage, i) => i >= state.activeStage && stage.chutes)) {
      state.chute.phase = 'armed';
    }
    if ('nodeEpoch' in commands || commands.editNode || commands.deleteNode || stage || commands.editStage) burnWarpStop = null;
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
      state.holdAttitude = null;
    }
    if (commands.velocityMode) state.velocityMode = commands.velocityMode;
    if (stage) {
      const grounded = state.landed;
      fireNext(state);
      if (grounded) {
        state.landed = true;
        state.position = impactPosition(state.position, state.time, state.dominantBody, supportDepth(state), state.selectedLaunchSiteId);
        state.velocity = groundVelocity(state.position, state.dominantBody);
      }
      rails = null;
    }
    if (commands.throttle !== undefined) state.throttle = clamp01(commands.throttle);
  }
  function breakApart() {
    scatterWreck(state);
    state.destructionTime = state.time;
    burnWarpStop = null;
  }
  function step(commands = {}, dt = PHYSICS_STEP) {
    rails = null;
    reachedRailsBoundary = false;
    applyCommands(commands);
    targets.update();
    let remaining = dt;
    while (remaining > 0) {
      const slice = Math.min(PHYSICS_STEP, remaining);
      if (state.crashed) {
        if (state.mission.result === 'Crash') followGround(state, slice);
        for (const piece of state.debris) advanceDebris(piece, slice, state.time, state.vehicle, state.selectedLaunchSiteId);
        state.time += slice;
        targets.update();
        remaining -= slice;
        continue;
      }
      state.throttle = clamp01(commands.throttle ?? state.throttle + (commands.throttleAxis ?? 0) * 0.52 * slice);
      if (state.cheats?.freezePhysics) {
        state.angularVelocity = steeringRate(state, commands, slice);
        state.attitude = rotateLocal(state.attitude, state.angularVelocity, slice);
      } else {
        const flown = advanceFlight(state, slice, commands);
        for (const debris of state.debris) advanceDebris(debris, flown, state.time, state.vehicle, state.selectedLaunchSiteId);
        state.time += flown;
        if (state.crashed) {
          breakApart();
          targets.update();
          remaining -= flown;
          continue;
        }
      }
      targets.update();
      remaining -= slice;
    }
  }
  function warpLimit(input = {}) {
    if (state.crashed || state.cheats?.freezePhysics || (state.cheats?.gravityMultiplier ?? 1) !== 1) {
      return RAILS_WARP_THRESHOLD;
    }
    const throttle = input.throttleAxis > 0 ? 1 : state.throttle;
    const powered = poweredSegment(state, throttle);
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
    // An armed maneuver slews in ordinary fixed-step flight before entering rails.
    const began = state.time;
    if (!rails && burnWarpStop !== null && state.sasMode === 'maneuver') {
      const until = Math.min(began + duration, burnWarpStop);
      const aligned = () => dot(rotate(thrustAxis, state.attitude), unit(state.maneuver.remaining)) > 1 - 1e-10
        && length(state.angularVelocity) < 0.0001;
      while (state.time < until && !aligned() && warpLimit(input) === Infinity && !approachingEvent()) {
        step({}, Math.min(PHYSICS_STEP, until - state.time));
      }
      duration -= state.time - began;
      if (duration <= 0 || warpLimit(input) !== Infinity) return state.time - began;
    }
    if (!rails) {
      rails = { dominantBody: state.dominantBody, position: state.position, velocity: state.velocity, epoch: state.time };
      rails.entry = railsContactTime(state);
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
      state.angularVelocity = vec();
      for (const debris of state.debris) coastDebris(debris, dt, state.time, state.vehicle, state.selectedLaunchSiteId);
    }
    state.time = end;
    targets.update();
    recordFlight(state);
    updateThermal(state, dt);
    if (state.crashed) breakApart();
    if (end === entry) {
      burnWarpStop = null;
      reachedRailsBoundary = true;
      rails = null;
    }
    return state.time - began;
  }
  function snapshot() {
    targets.update();
    const i = state.activeStage;
    const fuel = state.fuel[i];
    const stage = state.vehicle[i];
    const axis = rotate(thrustAxis, state.attitude);
    const relative = { position: { ...state.position }, velocity: { ...state.velocity }, dominantBody: state.dominantBody };
    const asl = altitudeOf(state.position, state.dominantBody);
    const radarAltitude = length(state.position) - groundRadius(state.position, state.time, state.dominantBody, state.selectedLaunchSiteId)
      - supportDepth(state);
    const speed = length(state.velocity);
    const solidFuel = state.solids[i];
    const maxThrust = state.crashed ? 0 : poweredSegment(state, 1, Infinity, true).thrust;
    const { liquidThrust, solidThrust, engines } = poweredSegment(state, state.throttle);
    const totalThrust = state.crashed ? 0 : liquidThrust + solidThrust;
    const totalMass = state.wetMass;
    const capacity = stage.tank.capacity + (stage.booster?.capacity ?? 0);
    const gravMult = state.cheats?.gravityMultiplier ?? 1;
    let gForce = 0;
    if (state.landed && !state.crashed) {
      const radial = unit(state.position);
      const support = length(gravity(state.position, state.dominantBody, gravMult)) + dot(groundVelocity(state.velocity, state.dominantBody), radial);
      gForce = dot(radial, axis) * support / SURFACE_GRAVITY;
    } else if (!state.crashed && totalMass > 0) {
      const packStage = state.chute.phase === 'packed' ? null : state.vehicle[packStageIndex(state)];
      const drag = dragAcceleration(state, dragDiameter(state), totalMass, canopyArea(packStage, state.chute, state.chute.inflation));
      gForce = dot(add(drag, scale(axis, totalThrust / totalMass)), axis) / SURFACE_GRAVITY;
    }
    return {
      ...state,
      engines: state.crashed ? [] : engines,
      propellant: { ...state.propellant }, ignited: { ...state.ignited },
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
        // The landing altimeter measures hull clearance. Orbital altitude uses the inertial CoM.
        altitude: asl < 10_000 ? radarAltitude : asl, radarAltitude,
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
    const fuel = [...state.fuel], solids = [...state.solids];
    fn(state);
    if (state.fuel.some((v, i) => v !== fuel[i]) || state.solids.some((v, i) => v !== solids[i])) importTotals(state);
    syncTotals(state);
    Object.assign(state, massProperties(state));
  }

  return { targets, applyCommands, step, advanceRails, warpLimit, approachingEvent, snapshot, armBurnWarp, mutateState,
    setupRendezvous: (peer = null) => mutateState(s => applyRendezvousScenario(s, targets, peer)),
    get time() { return state.time; }, get warpInterrupted() { return warpInterrupted; },
    get burnWarpArmed() { return burnWarpStop !== null; }, cancelBurnWarp() { burnWarpStop = null; },
    get crashed() { return state.crashed; } };
}
