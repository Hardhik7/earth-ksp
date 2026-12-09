export function stackNodes(vehicle) {
  const core = vehicle.flatMap(stage => stage.nodes.filter(part => !part.branch));
  return [...core.map((part, index) => ({ index, y: part.y - part.height / 2 })),
    { index: core.length, y: core.length ? core.at(-1).y + core.at(-1).height / 2 : 0 }];
}

// All distances here are CSS pixels, independent of zoom and device pixel ratio.
export function nearestNode(pointer, projected, radius = 24) {
  let best = null, distance = radius;
  for (const node of projected) {
    const d = Math.hypot(node.x - pointer.x, node.y - pointer.y);
    if (d <= distance) { best = node; distance = d; }
  }
  return best;
}

// Part meshes are built in the upright VAB frame. Use the real intersection
// radius, including tapered pods and raised tank bands. End caps are stack faces.
export function radialSurface(part, point, normal) {
  if (!part || part.branch || !['tank', 'pod'].includes(part.type) || Math.abs(normal.y) > 0.85) return null;
  const offsetY = point.y - part.y;
  const x = point.x - part.x, z = point.z - part.z;
  const surfaceRadius = Math.hypot(x, z);
  if (Math.abs(offsetY) > part.height / 2 + 1e-6 || surfaceRadius < 1e-6) return null;
  return { parent: part.key, offsetY, angle: Math.atan2(z, x), surfaceRadius };
}

export function symmetryShortcut(event, symmetry) {
  if (event.code !== 'KeyX' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return symmetry;
  return symmetry === 2 ? 4 : 2;
}
