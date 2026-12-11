const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const span = ([a, b]) => Math.max(2, Math.hypot(a.x - b.x, a.y - b.y));
const midpoint = ([a, b]) => (a.y + b.y) / 2;

export function createGestureReducer() {
  const pointers = new Map();
  let dragged = false, multiple = false;
  return {
    get count() { return pointers.size; },
    clear() { pointers.clear(); },
    event(type, id, x, y, camera) {
      if (type === 'pointerdown') {
        if (!pointers.size) dragged = multiple = false;
        pointers.set(id, { x, y, startX: x, startY: y });
        multiple ||= pointers.size > 1;
        return;
      }
      const p = pointers.get(id);
      if (!p) return;
      const before = [...pointers.values()];
      if (type !== 'pointercancel') {
        pointers.set(id, { ...p, x, y });
        const after = [...pointers.values()];
        if (after.length === 2) {
          const distance = camera.distance * span(before) / span(after);
          camera.distance = clamp(distance, camera.minDistance, camera.maxDistance);
          camera.y = clamp(camera.y + (midpoint(after) - midpoint(before)) * camera.unitsPerPixel,
            camera.bottom, camera.top);
        } else if (after.length === 1) {
          dragged ||= Math.hypot(x - p.startX, y - p.startY) >= 8;
          if (dragged || multiple) {
            camera.azimuth += (p.x - x) * 0.01;
            camera.elevation = clamp(camera.elevation + (y - p.y) * 0.008, -1.35, 1.35);
          }
        }
      }
      if (type === 'pointerup' || type === 'pointercancel') {
        pointers.delete(id);
        return type === 'pointerup' && !multiple && !dragged;
      }
    },
  };
}

export function bindVabTouch(canvas, readCamera, update, tap) {
  const gestures = createGestureReducer(), controller = new AbortController();
  const ids = new Set();
  function handle(e) {
    if (e.type === 'pointerdown') {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      ids.add(e.pointerId);
    }
    if (!ids.has(e.pointerId)) return;
    const type = e.type === 'lostpointercapture' ? 'pointercancel' : e.type;
    const camera = readCamera();
    const tapped = gestures.event(type, e.pointerId, e.clientX, e.clientY, camera);
    if (type === 'pointerup' || type === 'pointercancel') ids.delete(e.pointerId);
    update(camera);
    if (tapped) {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (x >= 0 && y >= 0 && x < rect.width && y < rect.height) tap({ x, y });
    }
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, handle, { signal: controller.signal });
  }
  return () => {
    controller.abort();
    for (const id of ids) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    ids.clear();
    gestures.clear();
  };
}
