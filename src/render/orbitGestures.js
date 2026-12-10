// Track contacts individually so lifting either finger resumes drag without a jump.
export function orbitGestures(canvas, blocked, rotate, zoom) {
  const contacts = new Map();
  function separation() {
    const [a, b] = contacts.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  canvas.addEventListener('pointerdown', e => {
    if (blocked() || (e.button ?? 0) !== 0 || contacts.size >= 2) return;
    if (e.isPrimary === false && e.pointerType !== 'touch') return;
    contacts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture?.(e.pointerId);
    canvas.classList?.add('dragging');
  });
  canvas.addEventListener('pointermove', e => {
    const id = e.pointerId ?? contacts.keys().next().value;
    const point = contacts.get(id);
    if (blocked() || !point) return;
    const before = contacts.size === 2 ? separation() : 0;
    const dx = e.clientX - point.x, dy = e.clientY - point.y;
    point.x = e.clientX;
    point.y = e.clientY;
    if (contacts.size === 1) rotate(dx * 0.006, dy * 0.006);
    else {
      const after = separation();
      if (before > 0 && after > 0) zoom(before / after);
    }
  });
  function end(e) {
    contacts.delete(e.pointerId ?? contacts.keys().next().value);
    if (!contacts.size) canvas.classList?.remove('dragging');
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, end);
  canvas.addEventListener('wheel', e => {
    if (blocked()) return;
    e.preventDefault?.();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 500 : 1);
    zoom(Math.exp(pixels * 0.004));
  }, { passive: false });
}
