import { catalog } from './catalog.js';

const aliases = { legs: 'landing_legs', decoupler: 'stack_decoupler', booster: 'srb' };
const actionable = new Set(['engine', 'srb', 'stack_decoupler', 'radial_decoupler', 'chutes', 'shield']);
const sum = (parts, field) => parts.reduce((total, p) => total + (p[field] ?? 0), 0);

function part(spec, key) {
  if (typeof spec === 'string') spec = { id: spec };
  const catalogId = { stack_decoupler: 'decoupler', landing_legs: 'legs', nose: 'fairing' }[spec.id] ?? spec.id;
  const source = catalog[catalogId] ?? spec;
  if (!source.type) throw new Error('Unknown part ' + spec.id);
  const node = { ...source, ...spec, key: spec.key ?? key };
  node.type = aliases[node.type] ?? node.type;
  if (node.type === 'srb' && source === catalog.srb) {
    // The original VAB catalog rates the complete pair, including both mounts.
    node.dryMass = spec.dryMass ?? source.dryMass / 2 - catalog.radial_decoupler.dryMass;
    node.capacity = spec.capacity ?? source.capacity / 2;
    node.thrust = spec.thrust ?? source.thrust / 2;
  }
  if (node.type === 'tank') node.fuelType ??= node.id.split('-')[0];
  if (node.type === 'landing_legs') node.reach ??= 2;
  if (node.type === 'srb') node.gimbal ??= 0.035;
  if (node.type === 'engine') node.gimbal ??= 0.105;
  if (node.type === 'pod') node.wheelTorque ??= 28_000;
  if (actionable.has(node.type) && !(Number.isInteger(node.stageIndex) && node.stageIndex >= 0)) {
    throw new Error('Missing stageIndex on ' + node.key);
  }
  return node;
}

// A section is a read-only compatibility view of one contiguous core stack.
export function section(nodes, base, displayParts = nodes) {
  const core = nodes.filter(p => !p.branch);
  const first = type => core.find(p => p.type === type);
  const tanks = nodes.filter(p => p.type === 'tank');
  const srbs = nodes.filter(p => p.type === 'srb');
  const diameter = Math.max(1, ...core.map(p => p.diameter));
  const branches = [...new Set(nodes.map(p => p.branch).filter(Boolean))];
  const dragArea = Math.sqrt(diameter ** 2 + branches.reduce((area, branch) =>
    area + Math.max(...nodes.filter(p => p.branch === branch).map(p => p.diameter)) ** 2, 0));
  const capsule = core.find(p => p.id === 'capsule-mount');
  const recovery = capsule ? core.filter(p => p.y >= capsule.y && p !== capsule) : core;
  const pack = first('chutes');
  return {
    nodes, parts: displayParts, base, height: sum(core, 'height'), diameter, dragArea,
    radialArea: dragArea ** 2 - diameter ** 2,
    engine: first('engine'), legs: nodes.find(p => p.type === 'landing_legs'),
    decoupler: core.find(p => p.type === 'stack_decoupler' && p !== capsule),
    shield: first('shield'), chutes: pack && { ...pack, recoveryMass: sum(recovery, 'dryMass') + sum(recovery, 'ablator') },
    tank: { capacity: sum(tanks, 'capacity') },
    booster: srbs.length ? { ...srbs[0], capacity: sum(srbs, 'capacity'), thrust: sum(srbs, 'thrust') } : undefined,
  };
}

export function radialNodes(host, mount, group) {
  const nodes = [];
  for (let i = 0; i < mount.symmetry; i++) {
    const angle = (mount.angle ?? 0) + i * 2 * Math.PI / mount.symmetry;
    const outward = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
    const branch = 'mount-' + group + '-' + i;
    const items = mount.parts.map((spec, j) => part({ ...(typeof spec === 'string' ? { id: spec } : spec),
      key: branch + '-' + j }, branch));
    const standalone = items.every(p => ['fin', 'landing_legs'].includes(p.type));
    const mountY = host.y + (mount.offsetY ?? 0);
    let parent = host.key;
    const radius = mount.surfaceRadius ?? host.diameter / 2;
    const spacer = mount.surfaceRadius === undefined ? 0.15 : 0.33;
    function attach(node, distance, y) {
      nodes.push(Object.assign(node, { mountIndex: group, mountSlot: items.indexOf(node),
        x: outward.x * distance, y, z: outward.z * distance,
        outward, branch, parent, crossfeed: Boolean(mount.crossfeed) }));
      parent = node.key;
    }
    if (items.length === 1 && items[0].type === 'radial_decoupler') {
      attach({ ...items[0], key: branch, separationImpulse: mount.separationImpulse ?? 4500 }, radius + spacer / 2, mountY);
      continue;
    }
    if (!standalone) attach(part({ id: 'radial_decoupler', separationImpulse: mount.separationImpulse ?? 4500, stageIndex: mount.stageIndex }, branch), radius + spacer / 2, mountY);
    let y = mountY - sum(items, 'height') / 2;
    const distance = radius + (standalone ? 0 : spacer + Math.max(...items.map(p => p.diameter)) / 2);
    for (const node of items) {
      attach(node, distance, y + node.height / 2);
      y += node.height;
    }
  }
  return nodes;
}

// core is ordered nozzle to tip. Radial parents are instance keys, never catalog IDs.
export function compileCraft({ core, radial = [], display, legacyThrottleStaging = false, emptyStages = [] }) {
  const sections = [[]];
  let base = 0;
  const byKey = new Map();
  function insert(node, index) {
    if (byKey.has(node.key)) throw new Error('Duplicate part key ' + node.key);
    byKey.set(node.key, node);
    node.section = index;
    sections[index].push(node);
    return node;
  }
  let index = 0;
  let previous = null;
  for (const spec of core) {
    index = spec.section ?? (previous?.type === 'stack_decoupler' && previous.id !== 'capsule-mount' ? index + 1 : index);
    sections[index] ??= [];
    const node = part(spec, 'core-' + byKey.size);
    Object.assign(node, { x: 0, y: base + node.height / 2, z: 0, parent: previous?.key ?? null });
    insert(node, index);
    base += node.height;
    previous = node;
  }
  for (const [group, mount] of radial.entries()) {
    const host = byKey.get(mount.parent);
    if (!host || host.branch || ![1, 2, 4].includes(mount.symmetry)) throw new Error('Invalid radial mount ' + group);
    if (!mount.parts?.length) throw new Error('Empty radial assembly ' + group);
    for (const node of radialNodes(host, mount, group)) insert(node, host.section);
  }
  let bottom = 0;
  return Array.from({ length: Math.max(sections.length, display?.length ?? 0) }, (_, i) => {
    const stage = section(sections[i] ?? [], bottom, display?.[i]);
    if (i === 0) stage.emptyStages = [...emptyStages];
    stage.legacyThrottleStaging = legacyThrottleStaging;
    bottom += stage.height;
    return stage;
  });
}
