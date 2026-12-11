export function bindGestures(canvas, { point, orbit, click, cancel, draw, hit, grab, release, outside }) {
  const ctrl = new AbortController();
  const listen = (el, type, fn) => el?.addEventListener(type, fn, { signal: ctrl.signal });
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
      const delta = Math.hypot(x - drag.startX, y - drag.startY);
      if (drag.part && !drag.moving && delta > 5) {
        drag.moving = grab(drag.part);
        drag.part = null;
      }
      if (!drag.part && !drag.moving && delta >= 5) drag.orbiting = true;
      if (drag.orbiting) {
        orbit(drag.lastX - x, y - drag.lastY);
        drag.lastX = x;
        drag.lastY = y;
      }
    }
    const position = local(event);
    outside?.(drag?.moving && !position ? event : null);
    point(drag?.orbiting ? null : position);
    draw();
  }
  function abort() {
    if (drag?.moving) { cancel(); drag = null; point(null); draw(); }
  }
  listen(canvas.ownerDocument, 'keydown', event => { if (event.key === 'Escape') abort(); });
  listen(canvas, 'contextmenu', event => { event.preventDefault(); abort(); });
  listen(canvas, 'mousedown', event => { if (event.button === 2) abort(); });
  listen(canvas, 'pointerdown', event => {
    if (drag || !event.isPrimary || ![0, 2].includes(event.button)) return;
    drag = { id: event.pointerId, button: event.button, orbiting: false,
      startX: event.clientX, lastX: event.clientX, startY: event.clientY, lastY: event.clientY };
    point(local(event));
    draw();
    drag.part = event.button === 0 && hit?.();
    canvas.setPointerCapture(event.pointerId);
  });
  listen(canvas, 'pointermove', move);
  listen(canvas, 'pointerup', event => {
    if (drag?.id !== event.pointerId || drag.button !== event.button) return;
    move(event);
    const moving = drag.moving;
    const clean = !moving && !drag.orbiting && local(event);
    drag = null;
    if (moving) release();
    if (clean) {
      if (event.button === 2) cancel();
      else click();
    }
    point(local(event));
    draw();
  });
  function clear() { abort(); drag = null; point(null); draw(); }
  listen(canvas, 'pointercancel', clear);
  listen(canvas, 'lostpointercapture', () => { if (drag) clear(); });
  return () => { ctrl.abort(); if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id); };
  listen(canvas, 'pointerleave', () => { if (!drag) clear(); });
}
