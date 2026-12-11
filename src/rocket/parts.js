import { compileCraft } from './assembly.js';

// Original two-stage reference vehicle, including its flight-control package.
export const stages = compileCraft({ core: [
  { id: 'sea-level', dryMass: 1000, isp: 304, diameter: 5.2, stageIndex: 0 },
  { id: 'kerolox-large', dryMass: 26900, height: 38.85 },
  { id: 'decoupler', dryMass: 100, diameter: 5.2, stageIndex: 1 },
  { id: 'vacuum', dryMass: 750, isp: 320, height: 2.6, diameter: 5.2, stageIndex: 1 },
  { id: 'methalox-medium', dryMass: 1900, height: 19.4, diameter: 5.2 },
  { id: 'orbital-pod', dryMass: 6274, height: 6.46, diameter: 5.2, wheelTorque: 65000000 },
  { id: 'rcs' }, { id: 'docking-port' },
], legacyThrottleStaging: true });

export const rendezvousCraft = compileCraft({ core: [
  { id: 'orbital-pod' }, { id: 'rcs' }, { id: 'docking-port' },
] });
