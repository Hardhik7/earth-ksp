export { compileCraft } from './assembly.js';
export { catalog, partGroups } from './catalog.js';
export { presets, compileStack } from './presets.js';
export function stackProblem(vehicle) {
  for (const [index, stage] of vehicle.entries()) {
    const label = 'Stage ' + (index + 1);
    const top = index === vehicle.length - 1;
    if (!stage.parts.length) return label + ' is empty.';
    if (stage.nodes.find(p => !p.branch)?.id === 'capsule-mount') {
      return label + ' needs a part below its capsule release.';
    }
    const lastCore = stage.nodes.findLast(p => !p.branch);
    if (!top && lastCore?.type !== 'stack_decoupler') return label + ' needs a decoupler to release the stage above.';
    if (top && lastCore?.type === 'stack_decoupler') return label + ' has a decoupler with no stage above it.';
    const liquid = stage.nodes.some(p => p.type === 'engine');
    if (index === 0 && !liquid && !stage.booster) return 'Stage 1 needs an engine or solid boosters.';
    if (liquid && !stage.tank.capacity) return label + ' needs a liquid fuel tank.';
    if (stage.tank.capacity && !liquid) return label + ' needs a liquid engine.';
  }
  const top = vehicle.at(-1);
  if (!top?.parts.some(part => part.type === 'pod')) return 'Add a command pod to the top stage.';
  return '';
}
