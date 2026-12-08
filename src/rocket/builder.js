export const catalog = Object.fromEntries([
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
].map(part => [part.id, part]));

export const partGroups = [
  ['Command Pods', ['pod-small', 'pod-heavy', 'orbital-pod']],
  ['Fuel Tanks & Boosters', ['methalox-small', 'methalox-medium', 'methalox-large',
    'kerolox-small', 'kerolox-medium', 'kerolox-large', 'srb']],
  ['Recovery', ['shield', 'chutes', 'legs']],
  ['Engines', ['sea-level', 'booster-cluster', 'vacuum', 'trainer', 'lander-engine']],
  ['Decouplers & Fairings', ['decoupler', 'fairing']],
];

export const presets = [
  { name: 'Suborbital Hopper', detail: 'Single-stage training flight', stack: [
    ['trainer', 'kerolox-small', 'pod-small'],
  ] },
  { name: 'LEO Orbiter (~9.7 km/s)', detail: 'Two-stage orbital vehicle', stack: [
    ['sea-level', 'kerolox-large', 'decoupler'],
    ['vacuum', 'methalox-medium', 'shield', 'orbital-pod', 'chutes'],
  ] },
  { name: 'Heavy Lifter + SRBs', detail: 'Twin solid boosters', stack: [
    ['sea-level', 'kerolox-large', 'srb', 'decoupler'],
    ['vacuum', 'methalox-medium', 'shield', 'orbital-pod', 'chutes', 'fairing'],
  ] },
  { name: 'Lunar Mission', detail: 'Earth departure / lunar lander', stack: [
    ['booster-cluster', 'methalox-large', 'methalox-large', 'methalox-large', 'methalox-large', 'srb', 'decoupler'],
    ['sea-level', 'methalox-large', 'decoupler'],
    ['vacuum', 'methalox-medium', 'decoupler'],
    ['lander-engine', 'methalox-small', 'legs', 'shield', 'pod-small', 'chutes'],
  ] },
];

export function compileStack(stack) {
  return stack.map(ids => {
    const parts = ids.map(id => catalog[id]);
    const find = type => parts.find(part => part.type === type);
    const tanks = parts.filter(part => part.type === 'tank');
    const propellant = tanks[0]?.id.split('-')[0];
    const enginePart = find('engine');
    const engine = enginePart && { ...enginePart,
      isp: enginePart.isp - (propellant === 'kerolox' ? (enginePart.id === 'vacuum' ? 24 : 4) : 0) };
    const booster = find('booster');
    const pack = find('chutes');
    const recoverable = engine && find('pod')
      ? parts.filter(part => !['engine', 'tank', 'booster'].includes(part.type)) : parts;
    const recoveryMass = recoverable.reduce((sum, part) => sum + part.dryMass + (part.ablator ?? 0), 0);
    const chutes = pack && { ...pack, recoveryMass };
    const diameter = Math.max(1, ...parts.filter(part => part.type !== 'booster').map(part => part.diameter));
    return {
      parts, engine, booster, legs: find('legs'), shield: find('shield'), chutes, decoupler: find('decoupler'), diameter,
      dragArea: Math.hypot(diameter, booster ? Math.SQRT2 * booster.diameter : 0),
      tank: { capacity: tanks.reduce((sum, part) => sum + part.capacity, 0) },
      height: parts.filter(part => part.type !== 'booster').reduce((sum, part) => sum + part.height, 0),
    };
  });
}

export function stackProblem(vehicle) {
  for (const [index, stage] of vehicle.entries()) {
    const label = 'Stage ' + (index + 1);
    const top = index === vehicle.length - 1;
    if (!stage.parts.length) return label + ' is empty.';
    if (!top && !stage.decoupler) return label + ' needs a decoupler to release the stage above.';
    if (top && stage.decoupler) return label + ' has a decoupler with no stage above it.';
    if (index === 0 && !stage.engine && !stage.booster) return 'Stage 1 needs an engine or solid boosters.';
    if (stage.engine && !stage.tank.capacity) return label + ' needs a liquid fuel tank.';
    if (stage.tank.capacity && !stage.engine) return label + ' needs a liquid engine.';
  }
  const top = vehicle.at(-1);
  if (!top?.parts.some(part => part.type === 'pod')) return 'Add a command pod to the top stage.';
  return '';
}


