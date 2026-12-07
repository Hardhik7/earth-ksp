import { EARTH_GM, EARTH_RADIUS } from '../physics/constants.js';
import { stages } from './parts.js';
import { burnSegment } from './propulsion.js';

// Non-propellant mass includes the remaining ablative liner (full for assembly estimates).
export function dryMass(stage, ablator = stage.shield?.ablator ?? 0) {
  if (stage.parts) return stage.parts.reduce((mass, part) => mass + part.dryMass, ablator);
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
  const fuel = vehicle.map(stage => stage.tank.capacity);
  const solids = vehicle.map(stage => stage.booster?.capacity ?? 0);
  const mass = attachedDryMass(0, fuel, vehicle, solids) + fuel[0] + solids[0];
  const liftoffThrust = burnSegment(vehicle[0], 1, fuel[0], solids[0], true).thrust;
  const deltaV = vehicle.map((stage, i) => {
    const base = attachedDryMass(i, fuel, vehicle, solids);
    let remaining = { fuel: fuel[i], solidFuel: solids[i] };
    let total = 0;
    while (true) {
      const segment = burnSegment(stage, 1, remaining.fuel, remaining.solidFuel, true);
      if (!segment.flow) return total;
      const startMass = base + remaining.fuel + remaining.solidFuel;
      remaining = segment.remaining(segment.duration);
      const endMass = base + remaining.fuel + remaining.solidFuel;
      total += segment.thrust / segment.flow * Math.log(startMass / endMass);
    }
  });
  return {
    mass, twr: mass ? liftoffThrust / (mass * EARTH_GM / EARTH_RADIUS ** 2) : 0,
    deltaV, totalDeltaV: deltaV.reduce((sum, value) => sum + value, 0),
  };
}

export function stackHeight(vehicle) {
  let core = 0;
  let tip = 0;
  for (const stage of vehicle) {
    tip = Math.max(tip, core + (stage.booster?.height ?? 0));
    core += stage.height;
  }
  return Math.max(tip, core);
}

export const idealDeltaV = (vehicle = stages) => engineering(vehicle).totalDeltaV;

