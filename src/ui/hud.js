const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const get = id => document.getElementById(id);
const velocityOrder = ['auto', 'surface', 'orbit'];

export function createHud({ setStart, reset, toggleSas, toggleMap, changeWarp, setSas, setVelocityMode, toggleMute }) {
  const pad = get('pad');
  const orbit = get('orbit');
  const sas = get('sas');
  const status = get('flight-status');
  const site = get('site');
  const map = get('map');
  const audioToggle = get('audio-toggle');
  const audioLabel = audioToggle?.querySelector('.audio-label');
  const navReadout = get('nav-readout');
  const controlsToggle = get('controls-toggle');
  const controlsDrawer = get('controls-drawer');
  const sasModes = [...document.querySelectorAll('[data-sas]')];
  let currentVelocityMode = 'auto';

  const clickables = [
    [pad, () => setStart(false)],
    [orbit, () => setStart(true)],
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
    'stage', 'throttle', 'fuel', 'twr', 'mission-time', 'warp-rate', 'warp-mode',
  ].map(id => [id, get(id)]));
  const throttleMeter = get('throttle-meter');
  const fuelMeter = get('fuel-meter');
  const lastValues = new Map();
  function put(element, value) {
    if (lastValues.get(element) === value) return;
    element.textContent = value;
    lastValues.set(element, value);
  }

  return (snapshot, { orbitStart, mapView, warp, achieved, muted = false }) => {
    currentVelocityMode = snapshot.velocityMode;
    const { altitude, surfaceSpeed, orbitalSpeed, fuelRatio, peakTwr, pitch, dynamicPressure } = snapshot.telemetry;
    const kilometers = altitude >= 1000;
    const percent = value => `${Math.round(value * 100)}%`;
    put(outputs.altitude, kilometers ? (altitude / 1000).toFixed(1) : integer.format(altitude));
    put(outputs['altitude-unit'], kilometers ? 'km' : 'm');
    put(outputs['surface-speed'], integer.format(surfaceSpeed));
    put(outputs['orbital-speed'], integer.format(orbitalSpeed));
    put(outputs.pitch, `${(pitch * 180 / Math.PI).toFixed(1)}°`);
    put(outputs.pressure, (dynamicPressure / 1000).toFixed(1));
    put(outputs['max-q'], (snapshot.maxQ / 1000).toFixed(1));
    put(outputs.stage, `${snapshot.activeStage + 1} / ${snapshot.fuel.length}`);
    put(outputs.throttle, percent(snapshot.throttle));
    put(outputs.fuel, percent(fuelRatio));
    put(outputs.twr, peakTwr.toFixed(2));
    throttleMeter.value = snapshot.throttle;
    fuelMeter.value = fuelRatio;
    put(status, snapshot.mission.result ?? (snapshot.landed ? 'On pad' : 'In flight'));
    status.classList.toggle('impact', snapshot.crashed);
    sas.firstChild.nodeValue = snapshot.sas ? 'SAS on ' : 'SAS off ';
    sas.setAttribute('aria-pressed', snapshot.sas);
    pad.setAttribute('aria-pressed', !orbitStart);
    orbit.setAttribute('aria-pressed', orbitStart);
    map.setAttribute('aria-pressed', mapView);
    for (const button of sasModes) button.setAttribute('aria-pressed', snapshot.sas && button.dataset.sas === snapshot.sasMode);
    put(site, orbitStart ? 'Circular orbit start · 500 km' : 'Equator · 0° N / 0° E');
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
}
