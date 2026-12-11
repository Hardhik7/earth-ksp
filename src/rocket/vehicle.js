import { normalizeVehicle } from './legacyVehicle.js';
import { EARTH_GM, EARTH_RADIUS, SURFACE_GRAVITY } from '../physics/constants.js';
import { stages } from './parts.js';
import { burnBudget, budgetState } from './budget.js';
import { poweredSegment } from './feeds.js';

// Main-engine burnout mass includes the liner and the independent RCS reserve.
export function dryMass(stage, ablator = stage.shield?.ablator ?? 0, propellant) {
  const parts = stage.nodes ?? stage.parts;
  if (parts) return parts.reduce((mass, part) => mass + part.dryMass
    + (part.monoCapacity ? propellant?.[part.key] ?? part.monoCapacity : 0), ablator);
  const { engine, tank, structure, decoupler } = stage;
  return engine.dryMass + tank.dryMass + structure.dryMass + (decoupler?.dryMass ?? 0);
}

export function attachedDryMass(activeStage, fuel, vehicle = stages, solids = [], ablator = []) {
  return vehicle.slice(activeStage).reduce((mass, stage, offset) => {
    const i = activeStage + offset;
    return mass + dryMass(stage, ablator[i]) + (offset ? fuel[i] + (solids[i] ?? 0) : 0);
  }, 0);
}

export function engineering(vehicle = stages) {
  const state = budgetState(normalizeVehicle(vehicle));
  const mass = state.wetMass;
  const ignition = poweredSegment(state, 1, Infinity, true);
  const liftoffThrust = ignition.thrust;
  const { deltaV, totalDeltaV, stageTwr, actionDeltaV, actionStats } = burnBudget(state);
  return { mass, comY: state.comY, twr: mass ? liftoffThrust / (mass * EARTH_GM / EARTH_RADIUS ** 2) : 0,
    thrust: liftoffThrust, isp: ignition.flow ? liftoffThrust / ignition.flow / SURFACE_GRAVITY : 0,
    designStages: Object.values(actionStats).filter(row => row.stage >= 0),
    deltaV, totalDeltaV, stageTwr, actionDeltaV };
}

export function stackHeight(vehicle) {
  const nodes = normalizeVehicle(vehicle).flatMap(stage => stage.nodes);
  return nodes.length ? Math.max(...nodes.map(p => p.y + p.height / 2))
    - Math.min(...nodes.map(p => p.y - p.height / 2)) : 0;
}

export const idealDeltaV = (vehicle = stages) => engineering(vehicle).totalDeltaV;
