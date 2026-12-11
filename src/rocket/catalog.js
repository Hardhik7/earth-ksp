export const catalog = Object.fromEntries([
  { id: 'docking-port', type: 'port', name: 'Docking Port', dryMass: 12, diameter: 1.5, height: 0.22 },
  { id: 'rcs', type: 'rcs', name: 'RCS Thruster / Monopropellant', dryMass: 16, monoCapacity: 48, rcsThrust: 1200, diameter: 1.65, height: 0.32 },
  { id: 'pod-small', type: 'pod', name: 'Small Capsule', dryMass: 850, diameter: 2.5, height: 2.6 },
  { id: 'pod-heavy', type: 'pod', name: 'Heavy Capsule', dryMass: 3_600, diameter: 4, height: 3.7 },
  { id: 'orbital-pod', type: 'pod', name: 'Orbital Capsule', dryMass: 3030, diameter: 4, height: 3.7 },
  { id: 'shield', type: 'shield', name: 'Heatshield', dryMass: 180, ablator: 260, diameter: 4, height: 0.35 },
  { id: 'legs', type: 'legs', name: 'Landing Legs', dryMass: 180, diameter: 2.5, height: 0 },
  { id: 'booster-cluster', type: 'engine', name: 'Heavy Booster Cluster', dryMass: 6_000, thrust: 10_500_000, isp: 315, diameter: 5.2, height: 3.6 },
  { id: 'lander-engine', type: 'engine', name: 'Lunar Descent Engine', dryMass: 300, thrust: 110_000, isp: 350, diameter: 2.2, height: 1.5 },
  { id: 'chutes', type: 'chutes', name: 'Parachute Pack', dryMass: 130, diameter: 1.5, height: 0.42 },
  { id: 'methalox-small', type: 'tank', name: 'Small Methalox Tank', dryMass: 640, capacity: 8_000, diameter: 2.5, height: 4.2 },
  { id: 'methalox-medium', type: 'tank', name: 'Medium Methalox Tank', dryMass: 4_250, capacity: 86_000, diameter: 3.8, height: 10 },
  { id: 'methalox-large', type: 'tank', name: 'Large Methalox Tank', dryMass: 7_500, capacity: 129_000, diameter: 5.2, height: 24 },
  { id: 'kerolox-small', type: 'tank', name: 'Small Kerolox Tank', dryMass: 750, capacity: 11_000, diameter: 2.5, height: 4.2 },
  { id: 'kerolox-medium', type: 'tank', name: 'Medium Kerolox Tank', dryMass: 2_900, capacity: 54_000, diameter: 3.8, height: 10 },
  { id: 'kerolox-large', type: 'tank', name: 'Large Kerolox Tank', dryMass: 25_560, capacity: 135_000, diameter: 5.2, height: 24 },
  { id: 'srb', type: 'booster', name: 'Side Solid Rocket Boosters', dryMass: 4_400, capacity: 30_000, thrust: 1_600_000, isp: 245, diameter: 1.25, height: 9 },
  { id: 'trainer', type: 'engine', name: 'Compact Trainer Engine', dryMass: 430, thrust: 225_000, isp: 265, diameter: 2.1, height: 1.4 },
  { id: 'sea-level', type: 'engine', name: 'Sea-Level Booster Engine', dryMass: 2_200, thrust: 3_420_000, isp: 315, diameter: 2.5, height: 2.6 },
  { id: 'vacuum', type: 'engine', name: 'Vacuum Upper Stage Engine', dryMass: 1_150, thrust: 1_280_000, isp: 322, diameter: 2.5, height: 2.2 },
  { id: 'decoupler', type: 'decoupler', name: 'Stage Decoupler', dryMass: 240, diameter: 2.5, height: 0.55 },
  { id: 'fairing', type: 'nose', name: 'Nosecone / Fairing', dryMass: 320, diameter: 2.5, height: 1.65 },
  { id: 'radial_decoupler', type: 'radial_decoupler', name: 'Radial Decoupler', dryMass: 70, diameter: 0.30, height: 0.8 },
  { id: 'fin', type: 'fin', name: 'Control Fin', dryMass: 45, diameter: 0.8, height: 1.3 },
  { id: 'capsule-mount', type: 'stack_decoupler', name: 'Capsule release', dryMass: 0, diameter: 2, height: 0 },
].map(part => [part.id, part]));

export const partGroups = [
  ['Pods', ['pod-small', 'orbital-pod', 'pod-heavy']],
  ['Tanks', ['kerolox-small', 'kerolox-medium', 'kerolox-large',
    'methalox-small', 'methalox-medium', 'methalox-large']],
  ['Engines', ['sea-level', 'booster-cluster', 'vacuum', 'trainer', 'lander-engine']],
  ['Boosters & Radial', ['radial_decoupler', 'srb']],
  ['Structural', ['decoupler', 'fairing', 'rcs', 'docking-port']],
  ['Aero & Recovery', ['shield', 'chutes', 'fin', 'legs']],
];


