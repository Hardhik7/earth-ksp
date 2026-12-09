import { compileCraft, radialNodes } from '../rocket/assembly.js';
import { catalog } from '../rocket/catalog.js';
import { createVabEditor, makeMount, mountKind, radialNames } from '../rocket/vabEditor.js';

export const mountIndex = part => part.branch ? Number(part.branch.split('-')[1]) : null;
const looseHost = { ...catalog['kerolox-small'], key: 'preview', x: 0, y: 0, z: 0 };

// A pickup owns a detached preview. The editable blueprint stays intact until drop.
export function startPlacement(editor, vehicle, id, { moving = false, index = null } = {}) {
  const sourceMount = moving && index !== null ? editor.craft.radial[index] : null;
  const sourceCore = moving && !sourceMount ? editor.selected : null;
  if (sourceMount) id = mountKind(sourceMount);
  if (sourceCore) id = sourceCore.id;
  const radial = Boolean(radialNames[id]);
  const all = vehicle.flatMap(stage => stage.nodes);
  let stackParts, base = vehicle;
  if (sourceCore) {
    const center = all.find(p => p.key === sourceCore.key);
    stackParts = all.filter(p => p === center || (p.branch && editor.craft.radial[mountIndex(p)].parent === center.key))
      .map(p => ({ ...p, y: p.y - center.y }));
  } else if (!radial) stackParts = [{ ...catalog[id], type: id === 'decoupler' ? 'stack_decoupler' : catalog[id].type,
    x: 0, y: 0, z: 0, key: 'ghost' }];
  if (moving) {
    const draft = createVabEditor({ craft: editor.craft });
    if (sourceMount) draft.removeMount(index);
    else { draft.select(sourceCore.key); draft.remove(); }
    base = compileCraft(draft.craft);
  }
  const core = base.flatMap(stage => stage.nodes.filter(p => !p.branch));
  const height = sourceCore ? all.find(p => p.key === sourceCore.key).height : catalog[id]?.height;
  function mountAt(hit, options) {
    const i = hit ? core.findIndex(p => p.key === hit.parent) : -1;
    const host = core[i] ?? looseHost;
    const mount = sourceMount ? structuredClone(sourceMount)
      : makeMount(host, id, options.symmetry, options.crossfeed, core[i - 1]);
    Object.assign(mount, hit, { parent: host.key, symmetry: options.symmetry });
    if (id === 'liquid') mount.crossfeed = options.crossfeed;
    return { host, mount };
  }
  function radialPreview(hit, options) {
    const { host, mount } = mountAt(hit, options);
    if (!hit) Object.assign(mount, { symmetry: 1, angle: 0, offsetY: 0, surfaceRadius: 0 });
    // The editor assigns final staging on commit. Preview meshes only need geometry.
    mount.stageIndex ??= 0;
    mount.parts = mount.parts.map(p => ({ stageIndex: 0, ...p }));
    return radialNodes(host, mount, 'preview');
  }
  function commit(target, options) {
    if (radial) editor.placeMount(mountAt(target, options).mount, sourceMount ? index : undefined);
    else if (sourceCore) editor.moveTo(target.index);
    else editor.insertAt(id, target.index);
  }
  return { id, moving, radial, base, height, stackParts, radialPreview, commit };
}
