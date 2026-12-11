export function autoStack(held, selectedKey) {
  const core = held.base.flatMap(s => s.nodes.filter(p => !p.branch));
  if (held.radial) {
    const hosts = core.filter(p => ['tank', 'pod'].includes(p.type));
    const host = hosts.find(p => p.key === selectedKey) ?? hosts[0];
    return host && { parent: host.key };
  }
  const selected = core.findIndex(p => p.key === selectedKey);
  return { index: selected < 0 ? core.length : selected + 1 };
}

export function touchStageEdit(action, rows, row, group) {
  if (action === 'addStage') return { type: 'add' };
  const from = rows[row]?.index;
  if (from == null) return;
  if (action === 'cleanup' && !rows[row].groups.length) return { type: 'delete', from };
  const offset = { moveStageUp: -1, moveStageDown: 1 }[action];
  const to = rows[row + offset]?.index, key = rows[row].groups[group]?.[0].key;
  if (key && to != null) return { type: 'move', from, to, key };
}
