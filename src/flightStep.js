import { WARP_RATES as warpRates } from './net/hardcore.js';
import { rotateEvaFrame } from './physics/eva.js';
import { PHYSICS_STEP, RAILS_WARP_THRESHOLD } from './physics/constants.js';
import { advanceSimTime } from './dev/godMode.js';

import { rotateGround } from './physics/flight.js';
import { getLaunchSite } from './physics/launchSites.js';

export function relocateOnPad(sim, pad) {
  sim.mutateState(state => {
    const angle = getLaunchSite(pad).longitudeRadians - getLaunchSite(state.selectedLaunchSiteId).longitudeRadians;
    rotateGround(state, angle);
    rotateEvaFrame(state, angle);
    state.selectedLaunchSiteId = pad;
    state.holdAttitude = null;
  });
}

export function alignFlight(sim, time) {
  sim.mutateState(state => advanceSimTime(state, time - state.time));
}

export function flyFrame(sim, axes, warp, backlog, room, elapsed, joining) {
  if (room) {
    warp = room.warpRate;
    const gap = room.clockTime - sim.time;
    if (joining) {
      alignFlight(sim, room.clockTime);
      backlog = 0;
    } else if (warp > RAILS_WARP_THRESHOLD && sim.warpLimit(axes) === Infinity) {
      // Integrate the actual epoch difference on rails, including a suspended
      // tab's entire absence. The propagator splits at the first flight event.
      backlog = Math.max(0, gap / warp);
    } else if (Math.abs(gap - elapsed * warp) > 0.35 || elapsed > 0.35) {
      alignFlight(sim, room.clockTime);
      backlog = 0;
    } else {
      const owed = gap / warp;
      backlog = Math.max(0, backlog + (owed - backlog) * 0.12);
    }
    if ((warp > 1 || room.activeVote) && axes.throttleAxis > 0) { room.stop(); warp = 1; backlog = 0; }
  }
  function limit(next) {
    if (room && warp > next) { room.stop(sim.time); backlog = 0; return 1; }
    return next;
  }
  if (sim.burnWarpArmed && sim.warpLimit(axes) !== Infinity) {
    sim.cancelBurnWarp();
    warp = limit(1);
  }
  warp = limit(Math.min(warp, sim.warpLimit(axes), sim.maxRailsRate ?? Infinity));
  if (warp > 1 && warp <= RAILS_WARP_THRESHOLD && sim.approachingEvent()) warp = limit(1);
  const deadline = performance.now() + 7;
  let simulated = 0;
  while (performance.now() < deadline) {
    if (warp > RAILS_WARP_THRESHOLD) {
      if (room ? backlog < 1e-9 : backlog < PHYSICS_STEP) break;
      const armed = sim.burnWarpArmed;
      const requested = (room ? backlog : PHYSICS_STEP) * warp;
      const duration = sim.advanceRails(requested, axes);
      simulated += duration;
      backlog -= duration / warp;
      if (sim.warpInterrupted || (armed && !sim.burnWarpArmed)) warp = limit(1);
      else if (duration < requested - 1e-8) warp = limit(RAILS_WARP_THRESHOLD);
      warp = limit(Math.min(warp, sim.warpLimit(axes), sim.maxRailsRate ?? Infinity));
    } else {
      const cost = PHYSICS_STEP / warp;
      if (backlog < cost) break;
      sim.step(axes);
      simulated += PHYSICS_STEP;
      backlog -= cost;
    }
  }
  return {warp, backlog, simulated};
}

export function changeWarp(simulation, multiplayer, warp, direction) {
  simulation.cancelBurnWarp();
  const index = Math.max(0, Math.min(warpRates.length - 1, warpRates.indexOf(warp) + direction));
  const requested = Math.min(warpRates[index], simulation.maxRailsRate);
  if (multiplayer.room) {
    if (direction < 0 && multiplayer.count) multiplayer.room.stop();
    else multiplayer.room.propose(multiplayer.count ? requested : Math.min(requested, simulation.warpLimit()));
    return warp;
  }
  return Math.min(requested, simulation.warpLimit());
}
