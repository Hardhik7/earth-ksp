import { catalog } from './catalog.js';
import { presets } from './presets.js';
import { compileCraft } from './assembly.js';
import { editStagePlan } from './stagePlan.js';

export const radialNames = {
  radial_decoupler: 'Radial decoupler', srb: 'Solid rocket booster', liquid: 'Liquid side booster', fin: 'Control fin', legs: 'Landing legs',
};
export const isRadialHost = part => ['tank', 'pod'].includes(catalog[part?.id]?.type);
export const mountKind = mount => mount.parts.some(p => catalog[p.id].type === 'engine') ? 'liquid' : mount.parts[0].id;
const isCut = part => ['decoupler', 'capsule-mount'].includes(part.id);
const detachable = mount => ['srb', 'liquid', 'radial_decoupler'].includes(mountKind(mount));

// Each launch action ignites the core and its boosters together. Release short-burning
// liquid side stacks, then solids, before cutting the core and lighting the next engine.
function assignStages(craft, stageCount) {
  const { core, radial } = craft;
  const specs = [...core, ...radial.flatMap(m => [m, ...m.parts])];
  const manual = craft.emptyStages && specs.filter(p => Number.isInteger(p.stageIndex)).map(p => [p, p.stageIndex]);
  let start = 0, ignition = 0, section = 0;
  for (const [i, part] of core.entries()) {
    part.section = section;
    const type = catalog[part.id].type;
    if (type === 'engine' || type === 'shield') part.stageIndex = ignition;
    if (!isCut(part) && i < core.length - 1) continue;
    const hosts = new Set(core.slice(start, i + 1).map(p => p.key));
    const mounts = radial.filter(m => hosts.has(m.parent) && detachable(m));
    let action = ignition;
    for (const kind of ['liquid', 'srb', 'radial_decoupler']) {
      const group = mounts.filter(m => mountKind(m) === kind);
      if (!group.length) continue;
      action++;
      for (const mount of group) {
        mount.stageIndex = action;
        mount.parts[0].stageIndex = kind === 'radial_decoupler' ? action : ignition;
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
  if (manual) {
    for (const [spec, index] of manual) spec.stageIndex = index;
    const occupied = new Set(specs.map(p => p.stageIndex));
    const count = Math.max(stageCount, ...specs.map(p => (p.stageIndex ?? -1) + 1));
    craft.emptyStages = Array.from({ length: count }, (_, i) => i).filter(i => !occupied.has(i));
    return count;
  }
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

export function makeMount(host, kind, symmetry, crossfeed, belowHost) {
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
  let craft, selectedKey, nextId, stageCount;
  const selection = () => craft.core.findIndex(p => p.key === selectedKey);
  function restage() { stageCount = assignStages(craft, stageCount ?? 0); }
  function load(template) {
    const { core, radial = [], emptyStages } = structuredClone(template.craft);
    craft = { core, radial };
    stageCount = Math.max(-1, ...(emptyStages ?? [])) + 1;
    if (emptyStages) craft.emptyStages = emptyStages;
    nextId = 0;
    for (const [i, part] of core.entries()) part.key ??= 'core-' + i;
    selectedKey = (core.find(isRadialHost) ?? core[0])?.key;
    restage();
  }
  function insertAt(id, index) {
    if (!catalog[id] || radialNames[id] || !Number.isInteger(index) || index < 0 || index > craft.core.length) return;
    do { selectedKey = 'part-' + nextId++; } while (craft.core.some(p => p.key === selectedKey));
    craft.core.splice(index, 0, { id, key: selectedKey });
    restage();
  }
  load(preset);
  return {
    load,
    get craft() { return craft; },
    get selected() { return craft.core[selection()]; },
    editStages(edit) {
      const vehicle = compileCraft(craft);
      const result = editStagePlan({ vehicle, activeStage: 0, actionIndex: -1, emptyStages: craft.emptyStages }, edit);
      if (!result) return false;
      for (const [part, index] of result.changes) {
        if (!part.branch) craft.core.find(p => p.key === part.key).stageIndex = index;
        else {
          const mount = craft.radial[part.mountIndex];
          if (part.mountSlot >= 0) mount.parts[part.mountSlot].stageIndex = index;
          else {
            mount.stageIndex = index;
            if (mountKind(mount) === 'radial_decoupler') mount.parts[0].stageIndex = index;
          }
        }
      }
      craft.emptyStages = result.emptyStages;
      const specs = [...craft.core, ...craft.radial.flatMap(m => [m, ...m.parts])];
      stageCount = Math.max(-1, ...craft.emptyStages, ...specs.map(p => p.stageIndex ?? -1)) + 1;
      return true;
    },
    select(key) { if (craft.core.some(p => p.key === key)) selectedKey = key; },
    insertAt,
    insert(id, side = 'above') {
      insertAt(id, Math.max(0, selection() + Number(side === 'above')));
    },
    relocateLowerStack(key, slot) {
      const count = craft.core.findIndex(p => p.key === key) + 1;
      if (!count || count === craft.core.length) return false;
      const lower = craft.core.splice(0, count);
      if (slot == null) {
        const removed = new Set(lower.map(p => p.key));
        craft.radial = craft.radial.filter(m => !removed.has(m.parent));
        selectedKey = craft.core[0].key;
      } else craft.core.splice(slot, 0, ...lower);
      restage();
      return true;
    },
    moveTo(index) {
      const from = selection();
      if (from < 0 || !Number.isInteger(index) || index < 0 || index >= craft.core.length) return;
      const [part] = craft.core.splice(from, 1);
      craft.core.splice(index, 0, part);
      restage();
    },
    move(direction) {
      const i = selection(), to = i + direction;
      if (i < 0 || Math.abs(direction) !== 1 || !craft.core[to]) return;
      [craft.core[i], craft.core[to]] = [craft.core[to], craft.core[i]];
      restage();
    },
    remove() {
      const i = selection();
      if (i < 0) return;
      craft.radial = craft.radial.filter(m => m.parent !== selectedKey);
      craft.core.splice(i, 1);
      selectedKey = craft.core[Math.min(i, craft.core.length - 1)]?.key;
      restage();
    },
    attach(kind, symmetry = 2, crossfeed = false) {
      const host = craft.core[selection()];
      if (!isRadialHost(host) || !Object.hasOwn(radialNames, kind) || ![1, 2, 4].includes(symmetry)) return;
      const mount = makeMount(host, kind, symmetry, crossfeed, catalog[craft.core[selection() - 1]?.id]);
      positionMount(mount, craft.radial);
      craft.radial.push(mount);
      restage();
    },
    placeMount(mount, index = craft.radial.length) {
      const host = craft.core.find(p => p.key === mount.parent);
      if (!isRadialHost(host) || ![1, 2, 4].includes(mount.symmetry)) return;
      craft.radial[index] = mount;
      selectedKey = host.key;
      restage();
    },
    setSymmetry(index, count) {
      const mount = craft.radial[index];
      if (!mount || ![1, 2, 4].includes(count) || count === mount.symmetry) return;
      mount.symmetry = count;
      if (mount.surfaceRadius === undefined) positionMount(mount, craft.radial);
    },
    setCrossfeed(index, enabled) {
      const mount = craft.radial[index];
      if (mount && mountKind(mount) === 'liquid') mount.crossfeed = Boolean(enabled);
    },
    removeMount(index) {
      if (!craft.radial[index]) return;
      craft.radial.splice(index, 1);
      restage();
    },
  };
}
