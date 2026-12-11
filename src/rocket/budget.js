import { vec } from '../physics/vectors.js';
import { EARTH_GM, EARTH_RADIUS } from '../physics/constants.js';
import { attachedParts, importTotals, initFeeds, poweredSegment } from './feeds.js';
import { massProperties } from './massProperties.js';
import { fireNext } from './staging.js';
import { actionOf, pendingStages } from './stagePlan.js';

export function budgetState(vehicle) {
  const state = { vehicle, activeStage: 0, position: vec(), velocity: vec(), angularVelocity: vec(),
    attitude: { x: 0, y: 0, z: 0, w: 1 }, chute: { phase: 'packed' }, mission: {}, debris: [],
    skinTemperature: vehicle.map(() => 288), ablator: vehicle.map(s => s.shield?.ablator ?? 0),
    solids: vehicle.map(s => s.booster?.capacity ?? 0), fuel: vehicle.map(s => s.tank.capacity) };
  initFeeds(state);
  Object.assign(state, massProperties(state));
  return state;
}

// Predict full-throttle segments, dropping spent mounts at their configured action.
export function burnBudget(source, requested = Infinity) {
  const state = { ...source, fuel: [...source.fuel], solids: [...source.solids], ablator: [...source.ablator],
    skinTemperature: [...source.skinTemperature], chute: { ...source.chute }, debris: [], ignited: { ...source.ignited },
    propellant: { ...source.propellant } };
  importTotals(state);
  const deltaV = source.vehicle.map(() => 0);
  const actionDeltaV = {};
  const actionStats = {};
  const stageTwr = source.vehicle.map(() => undefined);
  let time = 0, available = 0;
  if (state.actionIndex < 0) {
    state.groupedLaunch = !state.manualStaging && Boolean(state.vehicle[0]?.legacyThrottleStaging);
    fireNext(state);
  }
  while (true) {
    const burn = poweredSegment(state, 1);
    const stage = Math.min(deltaV.length - 1, state.activeStage);
    const mass = burn.flow ? massProperties(state).wetMass : 0;
    // Record ignition TWR with the propellant and payload still attached at entry.
    stageTwr[stage] ??= mass ? burn.thrust / (mass * EARTH_GM / EARTH_RADIUS ** 2) : 0;
    const entry = actionStats[state.actionIndex] ??= { stage: state.actionIndex, deltaV: 0, time: 0,
      twr: mass ? burn.thrust / (mass * EARTH_GM / EARTH_RADIUS ** 2) : 0, engines: burn.engines.length };
    const parts = attachedParts(state);
    const [next] = pendingStages(state, parts);
    const releasing = parts.filter(p => p.type === 'radial_decoupler' && actionOf(state, p) === next);
    const spent = releasing.length && releasing.every(m => !state.vehicle[m.section].nodes.some(p =>
      p.branch === m.key && state.propellant[p.key] > 0));
    if (!burn.flow || (spent && !state.groupedLaunch)) {
      if (!Number.isFinite(next) || state.crashed) break;
      fireNext(state);
      continue;
    }
    const exhaust = burn.thrust / burn.flow;
    const dv = -exhaust * Math.log1p(-burn.flow * burn.duration / mass);
    if (available + dv >= requested) return { time: time - mass * Math.expm1(-(requested - available) / exhaust) / burn.flow };
    deltaV[stage] += dv;
    actionDeltaV[state.actionIndex] = (actionDeltaV[state.actionIndex] ?? 0) + dv;
    entry.time += burn.duration;
    entry.deltaV += dv;
    time += burn.duration;
    available += dv;
    burn.consume(burn.duration);
  }
  return { time: Infinity, deltaV, actionStats, actionDeltaV, totalDeltaV: available, stageTwr: stageTwr.map(value => value ?? 0) };
}
