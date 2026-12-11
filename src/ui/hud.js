import { getLaunchSite } from '../physics/launchSites.js';
import { setAttribute, setProperty } from './dom.js';
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const get = id => document.getElementById(id);
const defaultVelocityOrder = ['auto', 'surface', 'orbit'];
const targetVelocityOrder = ['surface','orbit','target'];
const cameraLabels = { horizon: 'Horizon', orbital: 'Orbital' };
const sasModeLabels = {
  stability: '◎ STB', prograde: '⊕ PRG', retrograde: '⊗ RET',
  normal: '△ NRM', antinormal: '▽ ANM', radialIn: '⊙ RIN', radialOut: '⊘ ROT',
  target: '⌖ TGT', antitarget: '✕ ATG', maneuver: '◇ MNV',
};

export function setFlightHudHidden(flight, hidden) {
  if (hidden && flight.contains(document.activeElement)) document.activeElement.blur?.();
  flight.classList.toggle('hud-hidden', hidden);
  flight.setAttribute('aria-hidden', String(hidden));
}

export function createHud({ setStart, reset, toggleSas, toggleMap, changeWarp, setSas, setVelocityMode, toggleMute, cycleFocus, toggleLegs }) {
  const pad = get('pad');
  const orbit = get('orbit');
  const sas = get('sas');
  const sasState = get('sas-state');
  const sasActiveMode = get('sas-active-mode');
  const sasExpand = get('sas-expand');
  const sasGrid = get('sas-grid');
  const rendezvous = get('rendezvous');
  const status = get('flight-status');
  const site = get('site');
  const mobileSite = get('mobile-site');
  const map = get('map');
  const audioToggle = get('audio-toggle');
  const audioLabel = audioToggle?.querySelector('.audio-label');
  const navReadout = get('nav-readout');
  const controlsToggle = get('controls-toggle');
  const controlsDrawer = get('controls-drawer');
  const cameraToast = get('camera-toast');
  let toastFadeTimer = null;
  let toastHideTimer = null;
  const sasModes = [...document.querySelectorAll('[data-sas]')];
  let velocityOrder = defaultVelocityOrder;
  let currentVelocityMode = 'auto';

  const clickables = [
    [pad, () => setStart(false)],
    [orbit, () => setStart(true)],
    [get('mars-orbit'), () => setStart('mars-orbit')],
    [get('lunar-orbit'), () => setStart('lunar-orbit')],
    ...(rendezvous ? [[rendezvous, () => setStart('rendezvous')]] : []),
    [get('map-focus'), cycleFocus],
    [get('leg-control'), toggleLegs],
    [sas, toggleSas],
    [get('reset'), reset],
    [map, toggleMap],
    [get('warp-down'), () => changeWarp(-1)],
    [get('warp-up'), () => changeWarp(1)],
    ...(audioToggle && toggleMute ? [[audioToggle, toggleMute]] : []),
    ...(navReadout ? [[navReadout, () => {
      const next = velocityOrder[(velocityOrder.indexOf(currentVelocityMode) + 1) % velocityOrder.length];
      setVelocityMode(next);
    }]] : []),
    ...sasModes.map(button => [button, () => setSas(button.dataset.sas)]),
  ];
  for (const [button, action] of clickables) {
    button.addEventListener('click', event => {
      if (event.detail > 0) button.blur();
      action();
    });
  }

  if (sasExpand && sasGrid) {
    sasExpand.addEventListener('click', event => {
      if (event.detail > 0) sasExpand.blur();
      const open = sasGrid.hidden;
      sasGrid.hidden = !open;
      sasExpand.setAttribute('aria-expanded', String(open));
      sasExpand.textContent = open ? '▾' : '▴';
    });
  }

  if (controlsToggle && controlsDrawer) {
    controlsToggle.addEventListener('click', event => {
      if (event.detail > 0) controlsToggle.blur();
      const open = controlsDrawer.hidden;
      controlsDrawer.hidden = !open;
      controlsToggle.setAttribute('aria-expanded', String(open));
    });
  }

  const outputs = Object.fromEntries([
    'altitude', 'altitude-unit', 'surface-speed', 'orbital-speed', 'pitch', 'pressure', 'max-q',
    'mission-time', 'warp-rate', 'warp-mode',
  ].map(id => [id, get(id)]));
  const lastValues = new Map();
  function put(element, value) {
    if (lastValues.get(element) === value) return;
    element.textContent = value;
    lastValues.set(element, value);
  }

  function hideCameraToast() {
    clearTimeout(toastFadeTimer);
    clearTimeout(toastHideTimer);
    if (!cameraToast) return;
    cameraToast.classList.remove('visible');
    cameraToast.hidden = true;
  }

  function showCameraMode(mode) {
    if (!cameraToast) return;
    clearTimeout(toastFadeTimer);
    clearTimeout(toastHideTimer);
    cameraToast.textContent = `Camera: ${cameraLabels[mode] ?? mode}`;
    cameraToast.hidden = false;
    cameraToast.classList.add('visible');
    toastFadeTimer = setTimeout(() => cameraToast.classList.remove('visible'), 1500);
    toastHideTimer = setTimeout(() => { cameraToast.hidden = true; }, 1800);
  }

  const update = (snapshot, { orbitStart, mapView, warp, achieved, muted = false }) => {
    velocityOrder = snapshot.target ? targetVelocityOrder : defaultVelocityOrder;
    currentVelocityMode = snapshot.target && snapshot.velocityMode === 'auto' ? snapshot.telemetry.velocityMode : snapshot.velocityMode;
    const { altitude, surfaceSpeed, orbitalSpeed, pitch, dynamicPressure } = snapshot.telemetry;
    const kilometers = altitude >= 1000;
    put(outputs.altitude, kilometers ? (altitude / 1000).toFixed(1) : integer.format(altitude));
    put(outputs['altitude-unit'], kilometers ? 'km' : 'm');
    put(outputs['surface-speed'], integer.format(surfaceSpeed));
    put(outputs['orbital-speed'], integer.format(orbitalSpeed));
    put(outputs.pitch, `${(pitch * 180 / Math.PI).toFixed(1)}°`);
    put(outputs.pressure, (dynamicPressure / 1000).toFixed(1));
    put(outputs['max-q'], (snapshot.maxQ / 1000).toFixed(1));
    put(status, snapshot.mission.result ?? (snapshot.lunarTouchdown ? 'Landed' : snapshot.landed ? 'On pad' : 'In flight'));
    status.classList.toggle('impact', snapshot.crashed);
    setProperty(sasState, 'textContent', snapshot.sas ? 'SAS ON' : 'SAS OFF');
    setProperty(sasActiveMode, 'textContent', sasModeLabels[snapshot.sasMode] ?? '◎ STB');
    setAttribute(sas, 'aria-pressed', snapshot.sas);
    setAttribute(pad, 'aria-pressed', !orbitStart);
    setAttribute(orbit, 'aria-pressed', orbitStart === true);
    setAttribute(get('mars-orbit'), 'aria-pressed', orbitStart === 'mars-orbit');
    setAttribute(get('lunar-orbit'), 'aria-pressed', orbitStart === 'lunar-orbit');
    if (rendezvous) setAttribute(rendezvous, 'aria-pressed', orbitStart === 'rendezvous');
    put(get('soi'), 'SOI: ' + snapshot.dominantBody.toUpperCase());
    const legs = get('leg-control');
    setProperty(legs, 'hidden', !snapshot.vehicle.some((stage, i) => i >= snapshot.activeStage && stage.legs));
    setAttribute(legs, 'aria-pressed', snapshot.legsDeployed);
    setProperty(legs.firstChild, 'nodeValue', snapshot.legsDeployed ? 'Retract legs ' : 'Deploy legs ');
    setAttribute(map, 'aria-pressed', mapView);
    const hasTarget = Boolean(snapshot.target);
    const hasManeuver = Boolean(snapshot.maneuver && (snapshot.burn?.remaining ?? 0) >= 1e-8 && !snapshot.crashed);
    for (const button of sasModes) {
      const mode = button.dataset.sas;
      setAttribute(button, 'aria-pressed', snapshot.sas && mode === snapshot.sasMode);
      button.disabled = (mode === 'target' || mode === 'antitarget') ? !hasTarget
        : mode === 'maneuver' ? !hasManeuver : false;
    }
    const base = getLaunchSite(snapshot.selectedLaunchSiteId);
    const location = orbitStart === 'mars-orbit' ? 'Mars orbit start / 300 km' : orbitStart === 'lunar-orbit' ? 'Lunar orbit start / 100 km'
      : orbitStart === 'rendezvous' ? 'Rendezvous start · 500 km (30 m)'
      : orbitStart ? 'Circular orbit start · 500 km'
      : `Pad ${base.label} · ${base.latitude}° N / ${base.longitude}° E`;
    put(site, location);
    put(mobileSite, location);
    setAttribute(site, 'title', orbitStart ? location : base.name);
    const seconds = Math.floor(snapshot.time);
    put(outputs['mission-time'], `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`);
    put(outputs['warp-rate'], `${warp}×`);
    put(outputs['warp-mode'], achieved === null ? (warp > 4 ? 'Rails' : 'Physics') : `${achieved.toFixed(1)}× actual`);
    if (audioToggle && lastValues.get(audioToggle) !== muted) {
      lastValues.set(audioToggle, muted);
      audioToggle.setAttribute('aria-checked', String(!muted));
      audioToggle.title = muted ? 'Unmute flight audio' : 'Mute flight audio';
      if (audioLabel) audioLabel.textContent = muted ? 'Muted' : 'Sound';
    }
  };
  return Object.assign(update, { showCameraMode, hideCameraToast });
}
