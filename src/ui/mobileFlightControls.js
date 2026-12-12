import { setProperty } from './dom.js';

const clamp = v => Math.max(0, Math.min(1, v));
export function stickInput(dx, dy, radius) {
  const length = Math.hypot(dx, dy);
  const amount = clamp((length / Math.max(1, radius) - 0.09) / 0.91);
  if (!amount) return { pitch: 0, yaw: 0 };
  return { pitch: -dy / length * amount || 0, yaw: -dx / length * amount || 0 };
}

export const controlMarkup = `
  <div class="mf mf-throttle"><button data-cap="1">MAX</button>
    <input type="range" min="0" max="100" value="0" aria-label="Flight throttle">
    <button data-cap="0">CUT</button></div>
  <div class="mf mf-pilot"><div class="mf-roll"><button data-side="1">Q</button><button data-side="-1">E</button></div>
    <div class="mf-stick" hidden role="group" aria-label="Docking translation"><i></i></div><small hidden>RCS</small></div>
  <button class="mf mf-stage">STAGE <b></b></button>`;

export function bindFlightControls(root, controls, media, actions = {}) {
  const find = s => root.querySelector(s);
  const stick = find('.mf-stick'), slider = find('.mf-throttle input'), stage = find('.mf-stage');
  const sides = [...root.querySelectorAll('[data-side]')], held = new Map(), cleanups = [];
  let pointer = null, pitch = 0, yaw = 0, docking = false, blocked = false, lastStage = -Infinity;
  const enabled = () => media.matches && !root.hidden && !blocked && !actions.isHudHidden?.()
    && !actions.isFreeCam?.() && !actions.isVehicleLost?.() && !actions.inBuilder?.();
  function listen(el, event, fn) {
    el?.addEventListener(event, fn);
    cleanups.push(() => el?.removeEventListener?.(event, fn));
  }
  function center() {
    pointer = null;
    pitch = yaw = 0;
    stick.style.removeProperty('--x');
    stick.style.removeProperty('--y');
  }
  function clear() { center(); held.clear(); }
  function steer(e) {
    if (!enabled() || pointer !== e.pointerId) return;
    const r = stick.getBoundingClientRect();
    ({ pitch, yaw } = stickInput(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2, r.width / 2));
    stick.style.setProperty('--x', -yaw * 22 + 'px');
    stick.style.setProperty('--y', -pitch * 22 + 'px');
  }
  listen(stick, 'pointerdown', e => {
    if (!enabled() || pointer !== null || e.button !== 0) return;
    stick.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    steer(e);
  });
  listen(stick, 'pointermove', steer);
  for (const b of sides) listen(b, 'pointerdown', e => {
    if (!enabled() || e.button !== 0) return;
    b.setPointerCapture(e.pointerId);
    held.set(e.pointerId, Number(b.dataset.side));
  });
  for (const event of ['pointerup','pointercancel','lostpointercapture']) {
    listen(stick, event, e => { if (pointer === e.pointerId) center(); });
    for (const b of sides) listen(b, event, e => held.delete(e.pointerId));
  }
  listen(globalThis.window, 'blur', clear);
  listen(root.ownerDocument, 'visibilitychange', () => { if (root.ownerDocument.hidden) clear(); });
  function throttle(n) { if (enabled() && Number.isFinite(n)) controls.setThrottle(clamp(n)); }
  listen(slider, 'input', () => throttle(Number(slider.value) / 100));
  for (const b of root.querySelectorAll('[data-cap]')) listen(b, 'click', () => throttle(Number(b.dataset.cap)));
  listen(stage, 'click', () => {
    const now = performance.now();
    if (!enabled() || actions.isStageLocked?.() || now - lastStage < 400) return;
    controls.requestStage();
    lastStage = now;
  });
  return {
    clear,
    apply(axes) {
      if (!media.matches) return;
      if (!enabled()) return clear();
      const side = Math.sign([...new Set(held.values())].reduce((sum, n) => sum + n, 0));
      if (docking) {
        if (pitch || yaw || side) axes.translation = { x: -yaw || axes.translation?.x || 0,
          y: side || axes.translation?.y || 0, z: pitch || axes.translation?.z || 0 };
      } else {
        axes.pitch ||= pitch;
        axes.yaw ||= yaw;
        axes.roll ||= side;
      }
    },
    update(s) {
      const nextDock = Boolean(s.dockingMode);
      blocked = Boolean(s.eva || s.crashed);
      if (nextDock !== docking || !enabled()) clear();
      docking = nextDock;
      stick.hidden = !docking;
      root.classList.toggle('mf-eva', Boolean(s.eva));
      find('.mf-pilot small').hidden = !docking;
      setProperty(sides[0], 'textContent', docking ? 'Fwd' : 'Q');
      setProperty(sides[1], 'textContent', docking ? 'Back' : 'E');
      setProperty(slider, 'value', String(Math.round(s.throttle * 100)));
      stage.disabled = Boolean(s.stageLocked || blocked);
      stage.querySelector('b').textContent = s.stageLocked ? 'LOCK' : find('.next-stage strong')?.textContent ?? '—';
    },
    dispose() { clear(); cleanups.splice(0).forEach(remove => remove()); },
  };
}
