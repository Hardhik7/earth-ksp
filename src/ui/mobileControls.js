import { orbitalElements } from '../physics/orbit.js';
import { setProperty } from './dom.js';

export function stickAxes(dx, dy, radius) {
  const scale = Math.max(radius, Math.hypot(dx, dy), 1);
  return { pitch: -dy / scale || 0, yaw: -dx / scale || 0 };
}

export function createMobileControls(media, controls, actions) {
  const get = id => document.getElementById(id);
  const stick = get('touch-stick');
  const throttle = get('touch-throttle');
  const stage = get('touch-stage');
  const strip = get('mobile-telemetry');
  const flight = get('flight-interface');
  const burn = get('burn-hud');
  const instruments = flight.querySelector('.flight-instruments');
  const sidebar = flight.querySelector('.flight-sidebar');
  const available = () => media.matches && !actions.inBuilder() && !actions.isHudHidden()
    && !actions.isFreeCam() && !actions.isVehicleLost();
  const canSteer = () => available() && !flight.classList.contains('on-eva') && !flight.classList.contains('mf-docking')
    && (!flight.classList.contains('drawer-open') || Boolean(flight.dataset?.fly));
  let pointer = null;
  function release() {
    pointer = null;
    controls.setTouchAxes(0, 0);
    stick.style.removeProperty('--stick-x');
    stick.style.removeProperty('--stick-y');
  }
  function steer(e) {
    if (pointer !== e.pointerId || !canSteer()) return;
    const rect = stick.getBoundingClientRect();
    const { pitch, yaw } = stickAxes(e.clientX - rect.left - rect.width / 2,
      e.clientY - rect.top - rect.height / 2, rect.width / 2);
    controls.setTouchAxes(pitch, yaw);
    stick.style.setProperty('--stick-x', -yaw * 22 + 'px');
    stick.style.setProperty('--stick-y', -pitch * 22 + 'px');
  }
  stick.onpointerdown = e => {
    if (!canSteer() || pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    stick.setPointerCapture(pointer);
    steer(e);
  };
  stick.onpointermove = steer;
  stick.onlostpointercapture = stick.onpointercancel = stick.onpointerup = e => {
    if (e.pointerId === pointer) release();
  };
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  function setThrottle(value) { if (available()) controls.setThrottle(value); }
  throttle.oninput = () => setThrottle(throttle.valueAsNumber / 100);
  get('touch-max').onclick = () => setThrottle(1);
  get('touch-cut').onclick = () => setThrottle(0);
  let lastStageTap = -Infinity;
  stage.onclick = () => {
    const now = performance.now();
    if (!available() || actions.isStageLocked() || now - lastStageTap < 400) return;
    controls.requestStage();
    lastStageTap = now;
  };
  strip.onclick = () => {
    const open = flight.classList.toggle('telemetry-open');
    strip.setAttribute('aria-expanded', String(open));
  };
  function layout() {
    release();
    (media.matches ? sidebar : instruments).append(burn);
    flight.classList.remove('telemetry-open');
    strip.setAttribute('aria-expanded', 'false');
  }
  media.addEventListener('change', layout);
  layout();
  const altitude = n => Math.abs(n) >= 1000 ? Math.round(n / 1000) + ' km' : Math.round(n) + ' m';
  const values = strip.querySelectorAll('output');
  let lastTelemetry = -Infinity;
  return (snapshot, now) => {
    if (!media.matches) return;
    if (flight.classList.contains('phone-flight')) {
      if (pointer !== null) release();
      return;
    }
    if (pointer !== null && !canSteer()) release();
    const locked = actions.isStageLocked();
    setProperty(stage, 'disabled', locked || !available());
    setProperty(stage, 'textContent', locked ? 'Locked' : 'Stage');
    setProperty(throttle, 'value', String(Math.round(snapshot.throttle * 100)));
    if (now - lastTelemetry < 100) return;
    lastTelemetry = now;
    const orbit = orbitalElements(snapshot);
    setProperty(values[0], 'textContent', altitude(snapshot.telemetry.altitude));
    setProperty(values[1], 'textContent', Math.round(snapshot.telemetry.surfaceSpeed) + ' m/s');
    setProperty(values[2], 'textContent', (orbit?.ap ? altitude(orbit.ap.altitude) : orbit ? '∞' : '—')
      + ' / ' + (orbit?.pe ? altitude(orbit.pe.altitude) : '—'));
    setProperty(values[3], 'textContent', snapshot.dominantBody.toUpperCase());
  };
}
