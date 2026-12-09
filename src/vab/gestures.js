export function bindGestures(canvas, { point, orbit, click, cancel, draw }) {
  let drag = null;
  const local = event => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    return x >= 0 && y >= 0 && x < rect.width && y < rect.height ? { x, y } : null;
  };
  function move(event) {
    if (drag && event.pointerId !== drag.id) return;
    if (drag) {
      const { clientX: x, clientY: y } = event;
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 5) drag.orbiting = true;
      if (drag.orbiting) {
        orbit(drag.lastX - x, y - drag.lastY);
        drag.lastX = x;
        drag.lastY = y;
      }
    }
    point(drag?.orbiting ? null : local(event));
    draw();
  }
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || ![0, 2].includes(event.button)) return;
    drag = { id: event.pointerId, button: event.button, orbiting: false,
      startX: event.clientX, lastX: event.clientX, startY: event.clientY, lastY: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId || drag.button !== event.button) return;
    move(event);
    const clean = !drag.orbiting && local(event);
    drag = null;
    if (clean) {
      if (event.button === 2) cancel();
      else click();
    }
    point(local(event));
    draw();
  });
  function clear() { drag = null; point(null); draw(); }
  canvas.addEventListener('pointercancel', clear);
  canvas.addEventListener('lostpointercapture', () => { if (drag) clear(); });
  canvas.addEventListener('pointerleave', () => { if (!drag) clear(); });
}
