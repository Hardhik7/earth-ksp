// Flight edits belong to the launched instance. Compiled geometry can be shared
// by the hangar, reset vehicle, snapshots and the budget predictor.
export const actionOf = (state, part) => state.stageAssignments?.[part.key] ?? part.stageIndex;

export function pendingStages(state, parts) {
  const indices = new Set(state.emptyStages ?? []);
  for (const part of parts) {
    const index = actionOf(state, part);
    if (Number.isInteger(index)) indices.add(index);
  }
  return [...indices].filter(i => i > state.actionIndex).sort((a, b) => a - b);
}

function groupParts(parts) {
  const groups = new Map();
  for (const part of parts) {
    const id = part.branch ? JSON.stringify([part.mountIndex, part.mountSlot]) : part.key;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(part);
  }
  return [...groups.values()];
}

export function stagingRows(state) {
  const parts = state.vehicle.slice(state.activeStage).flatMap(s => s.nodes);
  return pendingStages(state, parts).reverse().map(index => ({
    index, groups: groupParts(parts.filter(p => actionOf(state, p) === index)),
  }));
}

export function operatingGroups(state) {
  const parts = state.vehicle.slice(state.activeStage).flatMap(s => s.nodes);
  return groupParts(parts.filter(p => actionOf(state, p) <= state.actionIndex &&
    (state.ignited[p.key] || p.type === 'shield' || p.type === 'chutes')));
}

// A chip moves a single core instance or one complete symmetry set. Only
// pending actions can be edited. A deliberately empty slot still consumes Space.
export function editStagePlan(state, edit) {
  const rows = stagingRows(state);
  const changes = new Map();
  const empty = new Set(rows.filter(row => !row.groups.length).map(row => row.index));
  if (edit.type === 'add') {
    empty.add((rows[0]?.index ?? state.actionIndex) + 1);
  } else {
    const row = rows.find(r => r.index === edit.from);
    if (!row) return;
    if (edit.type === 'delete' && !row.groups.length) {
      empty.delete(row.index);
      for (const other of rows.filter(r => r.index > row.index).reverse()) {
        for (const part of other.groups.flat()) changes.set(part, other.index - 1);
        if (empty.delete(other.index)) empty.add(other.index - 1);
      }
    } else if (edit.type === 'move' && edit.from !== edit.to && rows.some(r => r.index === edit.to)) {
      const group = row.groups.find(g => g[0].key === edit.key);
      if (!group) return;
      for (const part of group) changes.set(part, edit.to);
      if (row.groups.length === 1) empty.add(row.index);
      empty.delete(edit.to);
    } else return;
  }
  return { changes, emptyStages: [...empty] };
}

export function editFlightStages(state, edit) {
  const result = editStagePlan(state, edit);
  if (!result) return;
  const assignments = { ...state.stageAssignments };
  for (const [part, index] of result.changes) assignments[part.key] = index;
  state.stageAssignments = assignments;
  state.emptyStages = result.emptyStages;
  state.manualStaging = true;
  state.groupedLaunch = false;
}
