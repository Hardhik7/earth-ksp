import { compileCraft } from './assembly.js';
import { catalog } from './catalog.js';

const order = ['engine', 'tank', 'shield', 'pod', 'chutes', 'rcs', 'port', 'nose', 'decoupler'];

// The VAB edits grouped catalog IDs. Assign instance keys before resolving mounts.
export function assemblyFromStack(stack, legacyThrottleStaging = false) {
  const core = [], radial = [];
  const display = stack.map(ids => ids.map(id => catalog[id]));
  let ignition = 0;
  display.forEach((parts, section) => {
    const hasBoosters = parts.some(p => p.type === 'booster');
    const release = ignition + (hasBoosters ? 2 : 1);
    const recovery = section === stack.length - 1 && parts.some(p => p.type === 'engine') && parts.some(p => p.type === 'pod')
      && parts.some(p => ['shield', 'chutes'].includes(p.type));
    let clamp = recovery;
    const local = [];
    for (const type of order) {
      for (const p of parts.filter(p => p.type === type)) {
        if (clamp && !['engine', 'tank'].includes(type)) {
          local.push({ id: 'capsule-mount', key: 'release-' + section, section, stageIndex: release });
          clamp = false;
        }
        const node = { id: p.id, key: section + '-' + local.length, section };
        if (type === 'engine') {
          node.stageIndex = ignition;
          const kerolox = parts.some(t => t.id.startsWith('kerolox'));
          node.isp = p.isp - (kerolox ? (p.id === 'vacuum' ? 24 : 4) : 0);
        }
        if (type === 'decoupler' || type === 'shield') node.stageIndex = release;
        if (type === 'chutes') node.stageIndex = release + 1;
        local.push(node);
      }
    }
    let host = local.find(p => catalog[p.id].type === 'tank') ?? local[0];
    // Incomplete assemblies can still be previewed and edited in the VAB.
    if (!host && parts.length) {
      host = { id: 'mount-anchor', type: 'structure', dryMass: 0, height: 0, diameter: 1, key: 'anchor-' + section, section };
      local.push(host);
    }
    core.push(...local);
    if (hasBoosters) radial.push({ parent: host.key, symmetry: 2, stageIndex: ignition + 1,
      parts: [{ id: 'srb', stageIndex: ignition }] });
    if (parts.some(p => p.type === 'legs')) {
      const reach = Math.max(2, catalog[host.id]?.diameter * 0.67 || 2);
      const hostBase = local.slice(0, local.indexOf(host)).reduce((h, p) => h + catalog[p.id].height, 0);
      radial.push({ parent: host.key, symmetry: 4, angle: Math.PI / 4,
        offsetY: 0.8 * reach - hostBase - (catalog[host.id]?.height ?? 0) / 2,
        parts: [{ id: 'legs', dryMass: catalog.legs.dryMass / 4, reach, diameter: 0.45 }] });
    }
    ignition = release;
  });
  return { core, radial, display, legacyThrottleStaging };
}

// Native preset definitions. The original VAB projects them back to editable catalog rows.
const tank = (id, key) => ({ id, key });
const engine = (id, stageIndex, isp) => ({ id, stageIndex, isp });
const cut = stageIndex => ({ id: 'decoupler', stageIndex });
const solids = parent => ({ parent, symmetry: 2, stageIndex: 1, parts: [{ id: 'srb', stageIndex: 0 }] });
const capsule = (pod, release) => [{ id: 'capsule-mount', stageIndex: release },
  { id: 'shield', stageIndex: release }, { id: pod }, { id: 'chutes', stageIndex: release + 1 }];
const orbitalUpper = ignition => [engine('vacuum', ignition, 322), tank('methalox-medium', 'upper'), ...capsule('orbital-pod', ignition + 1)];

function preset(name, detail, core, radial = []) {
  const craft = { core, radial };
  const stack = compileCraft(craft).map(stage => {
    const ids = [];
    for (const p of stage.nodes.filter(p => !p.branch && p.id !== 'capsule-mount')) {
      ids.push(p.id);
      for (const mount of radial.filter(m => m.parent === p.key)) ids.push(mount.parts[0].id);
    }
    return ids;
  });
  craft.display = stack.map(ids => ids.map(id => catalog[id]));
  return { name, detail, craft, stack };
}

export const presets = [
  preset('Suborbital Hopper', 'Single-stage training flight', [
    engine('trainer', 0, 261), tank('kerolox-small', 'hopper'), { id: 'pod-small' }]),
  preset('LEO Orbiter (~9.7 km/s)', 'Two-stage orbital vehicle', [
    engine('sea-level', 0, 311), tank('kerolox-large', 'core'), cut(1), ...orbitalUpper(1), { id: 'rcs' }, { id: 'docking-port' }]),
  preset('Heavy Lifter + SRBs', 'Twin solid boosters', [
    engine('sea-level', 0, 311), tank('kerolox-large', 'core'), cut(2), ...orbitalUpper(2), { id: 'fairing' }], [solids('core')]),
  preset('Lunar Mission', 'Earth departure / lunar lander', [
    engine('booster-cluster', 0, 315), tank('methalox-large', 'core'), ...Array.from({ length: 3 }, () => ({ id: 'methalox-large' })),
    cut(2), engine('sea-level', 2, 315), tank('methalox-large', 'transfer'), cut(3), engine('vacuum', 3, 322),
    tank('methalox-medium', 'upper'), cut(4), engine('lander-engine', 4, 350), tank('methalox-small', 'lander'),
    ...capsule('pod-small', 5)], [solids('core'), { parent: 'lander', symmetry: 4, angle: Math.PI / 4,
      offsetY: -2, parts: [{ id: 'legs', dryMass: 45, diameter: 0.45, reach: 2 }] }]),
];

export function compileStack(stack, options = {}) {
  return compileCraft(assemblyFromStack(stack, options.legacyThrottleStaging ?? true));
}
