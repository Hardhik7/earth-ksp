import { rendezvousCraft } from '../rocket/parts.js';
import { normalizeVehicle } from '../rocket/legacyVehicle.js';
import { bodies, planets, parentState } from './solarSystem.js';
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
import { massProperties, supportDepth } from '../rocket/massProperties.js';
import { steeringRate, thrustAxis } from './attitude.js';
import { PHYSICS_STEP, RAILS_WARP_THRESHOLD } from './constants.js';
import { groundVelocity } from './earthFrame.js';
import { propagateKepler } from './kepler.js';
import { editNode, placeNode } from './maneuver.js';
import { createState } from './state.js';
import { getLaunchSite } from './launchSites.js';
import { add, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from './vectors.js';
import { applyRendezvousScenario, createTargetTracker } from './targetTracker.js';
import { dockingGeometry, dockingStep, followDock, toggleDockingMode, undock } from './docking.js';
import { flightSnapshot } from './flightSnapshot.js';
import { canEva, evaCommand, stepEva } from './eva.js';
const clamp01 = n => Math.max(0, Math.min(1, n));
export function createSimulation(orbit = false, vehicle, launchSiteId) {
  const sim = simulateFlight(createState(orbit, vehicle ?? (orbit === 'rendezvous' ? rendezvousCraft : undefined), launchSiteId));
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
    if (state.crashed || evaCommand(state, commands)) return;
    if (commands.toggleRcs) { state.rcs = !state.rcs; state.rcsFiring = null; }
    if (commands.toggleDockingMode) { targets.update(); toggleDockingMode(state); }
    if (commands.toggleFine) state.fine = !state.fine;
    if (commands.undock) undock(state);
    if (commands.stageLocked !== undefined) state.stageLocked = Boolean(commands.stageLocked);
    if (state.docked) return;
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
    const aim = commands.navTarget;
    if (aim && !state.dockingMode && Number.isFinite(aim.headingRad) && Number.isFinite(aim.pitchRad)) {
      state.navTarget = { headingRad: aim.headingRad, pitchRad: aim.pitchRad };
      state.sas = true;
      state.sasMode = 'navsphere';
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
  function updateDebris(advance, dt) {
    for (let i = state.debris.length - 1; i >= 0; i--) {
      const piece = state.debris[i];
      advance(piece, dt, state.time, state.vehicle, state.selectedLaunchSiteId);
      if (piece.crushed) state.debris.splice(i, 1);
    }
  }
  function breakApart() {
    if (state.mission.result !== 'Atmospheric Crush') scatterWreck(state);
    state.destructionTime = state.time;
    burnWarpStop = null;
  }
  function step(commands = {}, dt = PHYSICS_STEP) {
    rails = null;
    reachedRailsBoundary = false;
    applyCommands(commands);
    const evaControls = commands;
    if (state.eva) commands = {};
    targets.update();
    let remaining = dt;
    while (remaining > 0) {
      const slice = Math.min(PHYSICS_STEP, remaining);
      if (state.eva && !state.cheats?.freezePhysics) stepEva(state, evaControls, slice);
      if (state.crashed) {
        if (state.mission.result === 'Crash') followGround(state, slice);
        updateDebris(advanceDebris, slice);
        state.time += slice;
        targets.update();
        remaining -= slice;
        continue;
      }
      if (!state.eva && !state.docked && !state.cheats?.freezePhysics) dockingStep(state, slice);
      if (state.docked) {
        if (!state.cheats?.freezePhysics) {
          updateDebris(advanceDebris, slice);
          state.time += slice;
        }
        targets.update();
        followDock(state);
        targets.update();
        remaining -= slice;
        continue;
      }
      state.throttle = clamp01(commands.throttle ?? state.throttle + (commands.throttleAxis ?? 0) * 0.52 * slice);
      if (state.cheats?.freezePhysics) {
        state.rcsFiring = null;
        state.angularVelocity = steeringRate(state, commands, slice);
        state.attitude = rotateLocal(state.attitude, state.angularVelocity, slice);
      } else {
        const flown = advanceFlight(state, slice, commands);
        if (state.eva && !canEva(state)) state.eva = null;
        updateDebris(advanceDebris, flown);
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
    if (state.eva) return 1;
    if (state.docked || (state.rcs && (input.translation || state.rcsFiring)) || dockingGeometry(state)?.distance < 150) return RAILS_WARP_THRESHOLD;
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
    return soiCrossingTime(state, state.time, SOI_WARP_LEAD) <= SOI_WARP_LEAD;
  }
  function advanceRails(duration, input = {}) {
    warpInterrupted = false;
    if (duration <= 0 || warpLimit(input) <= RAILS_WARP_THRESHOLD) return 0;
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
      updateDebris(coastDebris, dt);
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
    return flightSnapshot(state);
  }
  function mutateState(fn) {
    rails = null;
    reachedRailsBoundary = false;
    burnWarpStop = null;
    const fuel = [...state.fuel], solids = [...state.solids];
    fn(state);
    if (state.eva && (!canEva(state) || state.eva.body !== state.dominantBody)) state.eva = null;
    if (state.fuel.some((v, i) => v !== fuel[i]) || state.solids.some((v, i) => v !== solids[i])) importTotals(state);
    syncTotals(state);
    Object.assign(state, massProperties(state));
    if (state.docked) { targets.update(); followDock(state); targets.update(); }
  }

  return { targets, applyCommands, step, advanceRails, warpLimit, approachingEvent, snapshot, armBurnWarp, mutateState,
    setupRendezvous: (peer = null) => mutateState(s => applyRendezvousScenario(s, targets, peer)),
    get maxRailsRate() {
      const body = bodies[state.dominantBody ?? 'earth'];
      if (state.dominantBody === 'sun' && length(state.position) > 2 * body.radius &&
        planets.every(id => length(sub(state.position, parentState(id, state.time).position)) > 2 * bodies[id].soi)) return 10_000_000;
      return length(state.position) > body.radius * 2 ? 1_000_000 : 100_000;
    },
    get onEva() { return Boolean(state.eva); },
    get time() { return state.time; }, get warpInterrupted() { return warpInterrupted; },
    get dockingMode() { if (state.dockingMode) targets.update(); return state.dockingMode; },
    get burnWarpArmed() { return burnWarpStop !== null; }, cancelBurnWarp() { burnWarpStop = null; },
    get crashed() { return state.crashed; } };
}
