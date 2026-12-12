import { Raycaster, Vector2, Vector3 } from 'three';
import { planeDrag, snapTarget, wrapHeading } from '../physics/navSphereMath.js';

const TAU = 2 * Math.PI;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const kinds = ['heading', 'pitch'];

export function navSphereGestures(canvas, camera, sphere) {
  const cast = new Raycaster(), scratch = new Vector3(), ndc = new Vector2();
  const listeners = [];
  let drag = null;
  function listen(target, type, fn) {
    target?.addEventListener(type, fn, true);
    listeners.push(() => target?.removeEventListener(type, fn, true));
  }
  function project(local, matrix, rect) {
    scratch.copy(local).applyMatrix4(matrix).project(camera);
    return { x: rect.left + (scratch.x + 1) * rect.width / 2, y: rect.top + (1 - scratch.y) * rect.height / 2 };
  }
  function nearest(kind, point, rect, previous) {
    const matrix = sphere[kind].matrixWorld;
    let best, a = project(sphere.circle[0], matrix, rect);
    const count = sphere.circle.length;
    for (let i = 0; i < count; i++) {
      const b = project(sphere.circle[(i + 1) % count], matrix, rect);
      const dx = b.x - a.x, dy = b.y - a.y;
      const fraction = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.max(0, Math.min(1, fraction));
      const pixel = { x: a.x + t * dx, y: a.y + t * dy };
      const angle = TAU * (i + t) / count;
      // Preserve the current branch when both halves project to the same pixels.
      const score = distance(point, pixel) + (1 - Math.cos(angle - previous)) * 1.5;
      if (!best || score < best.score) best = { score, angle, pixel };
      a = b;
    }
    return best;
  }
  function cancel() {
    if (!drag) return;
    const { id } = drag;
    drag = null;
    if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
    sphere.end();
  }
  function move(e) {
    if (e.pointerId !== drag?.id) return;
    e.stopImmediatePropagation();
    const { frame, angles, velocity } = sphere.state();
    const rect = canvas.getBoundingClientRect();
    const point = { x: e.clientX + drag.dx, y: e.clientY + drag.dy };
    if (!drag.kind) {
      if (distance(point, drag.start) < 4) return;
      const scores = kinds.map(k => nearest(k, point, rect, angles[k + 'Rad']).score);
      drag.kind = scores[0] < scores[1] ? 'heading' : 'pitch';
    }
    const kind = drag.kind;
    ndc.set((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2);
    cast.setFromCamera(ndc, camera);
    let angle = planeDrag(kind, frame, angles, cast.ray.origin, cast.ray.direction, sphere.group.scale.x);
    if (angle === null) {
      const sample = nearest(kind, point, rect, drag.lastAngle ?? angles[kind + 'Rad']);
      drag.lastAngle = sample.angle;
      angle = kind === 'pitch' ? Math.asin(Math.sin(sample.angle)) : wrapHeading(sample.angle);
    }
    sphere.aim(snapTarget(kind, frame, { ...angles, [kind + 'Rad']: angle }, velocity));
  }
  listen(canvas, 'pointerdown', e => {
    if (!sphere.group.visible || drag || e.button !== 0 || e.isPrimary === false) return;
    const point = { x: e.clientX, y: e.clientY }, rect = canvas.getBoundingClientRect();
    const { angles } = sphere.state();
    const handles = [sphere.orange, sphere.blue].map(m => project(m.position, sphere.group.matrixWorld, rect));
    const candidates = kinds.map((kind, i) => {
      const handleDistance = distance(point, handles[i]);
      const sample = nearest(kind, point, rect, angles[kind + 'Rad']);
      return { kind, handleDistance, ...sample };
    });
    const handlesHit = candidates.filter(c => c.handleDistance <= 42).sort((a,b) => a.handleDistance - b.handleDistance);
    const hit = handlesHit[0] ?? candidates.sort((a,b) => a.score - b.score)[0];
    if (!handlesHit.length && distance(point, hit.pixel) > 42) return;
    const overlap = handlesHit.length === 2 && distance(handles[0], handles[1]) < 8;
    const anchor = handlesHit.length ? handles[kinds.indexOf(hit.kind)] : hit.pixel;
    drag = { id: e.pointerId, kind: overlap ? null : hit.kind, start: anchor,
      dx: anchor.x - point.x, dy: anchor.y - point.y, lastAngle: hit.angle };
    e.stopImmediatePropagation();
    canvas.setPointerCapture(e.pointerId);
    sphere.aim(angles);
    if (!handlesHit.length) move(e);
  });
  listen(canvas, 'pointermove', move);
  for (const type of ['pointerup','lostpointercapture','pointercancel']) listen(canvas, type, e => {
    if (e.pointerId === drag?.id) { e.stopImmediatePropagation(); cancel(); }
  });
  listen(globalThis.window, 'blur', cancel);
  return { active: () => !!drag, cancel, dispose() { cancel(); listeners.forEach(remove => remove()); } };
}
