import { setProperty } from './dom.js';

const clamp = v => Math.max(0, Math.min(1, v));

export const controlMarkup = `
  <div class="mf mf-throttle"><button type="button" data-cap="1">MAX</button>
    <input type="range" min="0" max="100" value="0" aria-label="Flight throttle">
    <button type="button" data-cap="0">CUT</button></div>
  <div class="mf mf-pilot"><div class="mf-roll"><button type="button" data-side="1">Q</button><button type="button" data-side="-1">E</button></div>
    <div class="mf-rcs" hidden role="group" aria-label="Docking translation">
      <div class="mf-cross">
        <button type="button" class="mf-up" data-axis="z" data-dir="1">UP</button>
        <button type="button" class="mf-left" data-axis="x" data-dir="-1">LEFT</button>
        <small>RCS</small>
        <button type="button" class="mf-right" data-axis="x" data-dir="1">RIGHT</button>
        <button type="button" class="mf-down" data-axis="z" data-dir="-1">DOWN</button>
      </div>
      <div class="mf-fore">
        <button type="button" data-axis="y" data-dir="1">FWD</button>
        <button type="button" data-axis="y" data-dir="-1">BACK</button>
      </div>
    </div></div>
  <button type="button" class="mf mf-stage">STAGE <b></b></button>`;

export function bindFlightControls(root, controls, media, actions = {}) {
  const find = s => root.querySelector(s);
  const rcsPad = find('.mf-rcs'), slider = find('.mf-throttle input'), stage = find('.mf-stage');
  const sides = [...root.querySelectorAll('[data-side]')];
  const rcsButtons = [...root.querySelectorAll('[data-axis]')];
  const heldRoll = new Map(), heldRcs = new Map(), cleanups = [];
  let docking = false, blocked = false, lastStage = -Infinity;
  const enabled = () => media.matches && !root.hidden && !blocked && !actions.isHudHidden?.()
    && !actions.isFreeCam?.() && !actions.isVehicleLost?.() && !actions.inBuilder?.();
  function listen(el, event, fn) {
    el?.addEventListener(event, fn);
    cleanups.push(() => el?.removeEventListener?.(event, fn));
  }
  function clear() {
    heldRoll.clear();
    heldRcs.clear();
    for (const b of rcsButtons) b.classList?.remove('active');
  }
  for (const b of sides) listen(b, 'pointerdown', e => {
    if (!enabled() || e.button !== 0) return;
    b.setPointerCapture?.(e.pointerId);
    heldRoll.set(e.pointerId, Number(b.dataset.side));
  });
  for (const b of rcsButtons) {
    const entry = { axis: b.dataset.axis, dir: Number(b.dataset.dir), button: b };
    listen(b, 'pointerdown', e => {
      if (!enabled() || !docking || e.button !== 0) return;
      b.setPointerCapture?.(e.pointerId);
      heldRcs.set(e.pointerId, entry);
      b.classList?.add('active');
    });
  }
  const releaseRcs = e => {
    const prev = heldRcs.get(e.pointerId);
    if (!prev) return;
    heldRcs.delete(e.pointerId);
    if (![...heldRcs.values()].some(v => v.button === prev.button)) prev.button.classList?.remove('active');
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    for (const b of sides) listen(b, event, e => heldRoll.delete(e.pointerId));
    for (const b of rcsButtons) listen(b, event, releaseRcs);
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
      const roll = Math.sign([...new Set(heldRoll.values())].reduce((sum, n) => sum + n, 0));
      axes.roll ||= roll;
      if (docking && heldRcs.size) {
        const t = { x: 0, y: 0, z: 0 };
        for (const { axis, dir } of heldRcs.values()) t[axis] += dir;
        const x = Math.sign(t.x), y = Math.sign(t.y), z = Math.sign(t.z);
        if (x || y || z) axes.translation = {
          x: x || axes.translation?.x || 0,
          y: y || axes.translation?.y || 0,
          z: z || axes.translation?.z || 0,
        };
      }
    },
    update(s) {
      const nextDock = Boolean(s.dockingMode);
      blocked = Boolean(s.eva || s.crashed);
      if (nextDock !== docking || !enabled()) clear();
      docking = nextDock;
      rcsPad.hidden = !docking;
      root.classList.toggle('mf-eva', Boolean(s.eva));
      setProperty(slider, 'value', String(Math.round(s.throttle * 100)));
      stage.disabled = Boolean(s.stageLocked || blocked);
      stage.querySelector('b').textContent = s.stageLocked ? 'LOCK' : find('.next-stage strong')?.textContent ?? '—';
    },
    dispose() { clear(); cleanups.splice(0).forEach(remove => remove()); },
  };
}
