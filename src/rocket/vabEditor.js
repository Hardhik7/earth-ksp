import { catalog } from './catalog.js';
import { presets } from './presets.js';

export const radialNames = {
  srb: 'Solid rocket booster', liquid: 'Liquid side booster', fin: 'Control fin', legs: 'Landing legs',
};
export const isRadialHost = part => ['tank', 'pod'].includes(catalog[part?.id]?.type);
export const mountKind = mount => mount.parts.some(p => catalog[p.id].type === 'engine') ? 'liquid' : mount.parts[0].id;
const isCut = part => ['decoupler', 'capsule-mount'].includes(part.id);
const detachable = mount => ['srb', 'liquid'].includes(mountKind(mount));

// Each launch action ignites the core and its boosters together. Release short-burning
// liquid side stacks, then solids, before cutting the core and lighting the next engine.
function assignStages({ core, radial }) {
  let start = 0, ignition = 0, section = 0;
  for (const [i, part] of core.entries()) {
    part.section = section;
    const type = catalog[part.id].type;
    if (type === 'engine' || type === 'shield') part.stageIndex = ignition;
    if (!isCut(part) && i < core.length - 1) continue;
    const hosts = new Set(core.slice(start, i + 1).map(p => p.key));
    const mounts = radial.filter(m => hosts.has(m.parent) && detachable(m));
    let action = ignition;
    for (const kind of ['liquid', 'srb']) {
      const group = mounts.filter(m => mountKind(m) === kind);
      if (!group.length) continue;
      action++;
      for (const mount of group) {
        mount.stageIndex = action;
        mount.parts[0].stageIndex = ignition;
      }
    }
    if (isCut(part)) {
      part.stageIndex = ++action;
      // The native terminal capsule release shares its service section until fired.
      // A release moved below another stage needs its own physical section boundary.
      if (part.id !== 'capsule-mount' || core.slice(i + 1).some(p => isCut(p) || catalog[p.id].type === 'engine')) section++;
    }
    ignition = action;
    start = i + 1;
  }
  for (const part of core) if (part.id === 'chutes') part.stageIndex = ignition + 1;
}

function positionMount(mount, others) {
  const angles = m => Array.from({ length: m.symmetry }, (_, i) => (m.angle ?? 0) + 2 * Math.PI * i / m.symmetry);
  const occupied = others.filter(m => m !== mount && m.parent === mount.parent).flatMap(angles);
  if (!occupied.length) return;
  // Centre each new set in the widest clearance between existing spokes.
  let best = 0, clearance = -1;
  for (let i = 0; i < 64; i++) {
    mount.angle = i * 2 * Math.PI / (64 * mount.symmetry);
    const gap = Math.min(...angles(mount).flatMap(a => occupied.map(b => 1 - Math.cos(a - b))));
    if (gap > clearance) { best = mount.angle; clearance = gap; }
  }
  mount.angle = best;
}

function makeMount(host, kind, symmetry, crossfeed, belowHost) {
  const body = catalog[host.id];
  const fuel = body.id.startsWith('methalox') ? 'methalox' : 'kerolox';
  const mount = { parent: host.key, symmetry };
  if (kind === 'liquid') {
    mount.parts = [{ id: 'sea-level' }, { id: fuel + '-small' }, { id: 'fairing' }];
    mount.crossfeed = Boolean(crossfeed);
  } else if (kind === 'legs') {
    const bellHeight = belowHost?.type === 'engine' ? belowHost.height : 0;
    const reach = Math.max(2, (bellHeight + 0.2) / 0.8);
    mount.parts = [{ id: 'legs', dryMass: catalog.legs.dryMass / 4, diameter: 0.45, reach }];
    mount.offsetY = -body.height / 2;
  } else {
    mount.parts = [{ id: kind }];
    if (kind === 'fin') mount.offsetY = (catalog.fin.height - body.height) / 2;
  }
  return mount;
}

export function createVabEditor(preset = presets[1]) {
  let craft, selectedKey, nextId;
  const selection = () => craft.core.findIndex(p => p.key === selectedKey);
  function load(template) {
    const { core, radial = [] } = structuredClone(template.craft);
    craft = { core, radial };
    nextId = 0;
    for (const [i, part] of core.entries()) part.key ??= 'core-' + i;
    selectedKey = (core.find(isRadialHost) ?? core[0])?.key;
    assignStages(craft);
  }
  load(preset);
  return {
    load,
    get craft() { return craft; },
    get selected() { return craft.core[selection()]; },
    select(key) { if (craft.core.some(p => p.key === key)) selectedKey = key; },
    insert(id, side = 'above') {
      if (!catalog[id] || ['radial_decoupler', 'booster', 'fin', 'legs'].includes(catalog[id].type)) return;
      const insertAt = Math.max(0, selection() + Number(side === 'above'));
      selectedKey = 'part-' + nextId++;
      const part = { id, key: selectedKey };
      craft.core.splice(insertAt, 0, part);
      assignStages(craft);
    },
    move(direction) {
      const i = selection(), to = i + direction;
      if (i < 0 || Math.abs(direction) !== 1 || !craft.core[to]) return;
      [craft.core[i], craft.core[to]] = [craft.core[to], craft.core[i]];
      assignStages(craft);
    },
    remove() {
      const i = selection();
      if (i < 0) return;
      craft.radial = craft.radial.filter(m => m.parent !== selectedKey);
      craft.core.splice(i, 1);
      selectedKey = craft.core[Math.min(i, craft.core.length - 1)]?.key;
      assignStages(craft);
    },
    attach(kind, symmetry = 2, crossfeed = false) {
      const host = craft.core[selection()];
      if (!isRadialHost(host) || !Object.hasOwn(radialNames, kind) || ![2, 4].includes(symmetry)) return;
      const mount = makeMount(host, kind, symmetry, crossfeed, catalog[craft.core[selection() - 1]?.id]);
      positionMount(mount, craft.radial);
      craft.radial.push(mount);
      assignStages(craft);
    },
    setSymmetry(index, count) {
      const mount = craft.radial[index];
      if (!mount || ![2, 4].includes(count) || count === mount.symmetry) return;
      mount.symmetry = count;
      positionMount(mount, craft.radial);
    },
    setCrossfeed(index, enabled) {
      const mount = craft.radial[index];
      if (mount && mountKind(mount) === 'liquid') mount.crossfeed = Boolean(enabled);
    },
    removeMount(index) {
      if (!craft.radial[index]) return;
      craft.radial.splice(index, 1);
      assignStages(craft);
    },
  };
}
