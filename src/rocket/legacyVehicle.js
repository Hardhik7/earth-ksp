import { compileCraft } from './assembly.js';
import { compileStack } from './presets.js';

// Earlier VAB callers passed compiled catalog rows or the original numeric
// two-stage description. Normalize either at the simulator boundary.
export function normalizeVehicle(vehicle) {
  if (vehicle.every(stage => stage.nodes)) return vehicle;
  if (vehicle.every(stage => stage.parts)) return compileStack(vehicle.map(stage => stage.parts.map(p => p.id)));
  const core = [];
  vehicle.forEach((stage, i) => {
    const upper = !stage.decoupler;
    const diameter = stage.diameter;
    const engineHeight = Math.min(2.6, stage.height / 4);
    const tip = Math.min(upper ? 7 : 0.55, stage.height / 3);
    core.push({ id: upper ? 'vacuum' : 'sea-level', ...stage.engine, diameter, height: engineHeight, stageIndex: i },
      { id: 'kerolox-large', ...stage.tank, dryMass: stage.tank.dryMass + (upper ? 0 : stage.structure.dryMass),
        height: stage.height - engineHeight - tip, diameter },
      upper ? { id: 'orbital-pod', dryMass: stage.structure.dryMass, diameter, height: tip }
        : { id: 'decoupler', ...stage.decoupler, diameter, height: tip, stageIndex: i + 1 });
  });
  return compileCraft({ core, legacyThrottleStaging: true });
}
