// Find the closest segment in CSS pixels, independent of zoom, DPR and aspect.
export function pickArc(points, project, x, y, tolerance = 12) {
  let best = tolerance ** 2;
  let nearest = null;
  let previous = project(points[0]);
  for (let i = 1; i < points.length; i++) {
    const current = project(points[i]);
    if (previous && current) {
      const dx = current.x - previous.x;
      const dy = current.y - previous.y;
      const u = Math.max(0, Math.min(1, ((x - previous.x) * dx + (y - previous.y) * dy) / (dx * dx + dy * dy || 1)));
      const distance = (previous.x + u * dx - x) ** 2 + (previous.y + u * dy - y) ** 2;
      if (distance < best) {
        const t = u * previous.depth / ((1 - u) * current.depth + u * previous.depth);
        nearest = (i - 1 + t) / (points.length - 1);
        best = distance;
      }
    }
    previous = current;
  }
  return nearest;
}

export function onMapClick(canvas, pick) {
  let start = null;
  canvas.addEventListener('pointerdown', e => {
    start = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  });
  canvas.addEventListener('pointermove', e => {
    if (start && e.isPrimary && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) start = null;
  });
  canvas.addEventListener('lostpointercapture', () => { start = null; });
  canvas.addEventListener('pointerup', e => {
    if (start && e.isPrimary && e.button === 0 && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 5) {
      pick(e.clientX, e.clientY);
    }
    start = null;
  });
}
