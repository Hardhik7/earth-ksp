import { setProperty, setAttribute } from '../ui/dom.js';
import { GOD_PRESETS, GRAVITY_MULTIPLIERS } from './godMode.js';
import { SIDEREAL_DAY } from '../physics/constants.js';
import './godMode.css';

function createElement(tag, attrs = {}, text = '') {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') el.className = v;
    else if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  if (text) el.textContent = text;
  return el;
}

export function createGodModeUi(container, handlers, register) {
  const devButton = document.getElementById('dev-toggle');
  const freeCamPill = document.getElementById('freecam-pill');
  const drawer = createElement('aside', {
    id: 'god-mode-drawer',
    className: 'god-drawer',
    'aria-label': 'God Mode Dev Drawer',
    hidden: '',
  });

  const header = createElement('header');
  header.append(createElement('h2', {}, 'God Mode'));
  const closeBtn = createElement('button', { type: 'button', className: 'god-close' }, 'Close');
  header.append(closeBtn);
  drawer.append(header);

  // 1. Teleport Presets
  const presetSec = createElement('section', { className: 'god-section' });
  presetSec.append(createElement('h3', {}, '1-Click Teleport Presets'));
  const presetGrid = createElement('div', { className: 'god-presets' });
  for (const preset of GOD_PRESETS) {
    const btn = createElement('button', { type: 'button', className: 'god-btn', 'data-preset': preset.id });
    btn.append(document.createTextNode(preset.label), createElement('small', {}, preset.detail));
    btn.addEventListener('click', () => { btn.blur(); handlers.onPreset(preset.id); });
    presetGrid.append(btn);
  }
  presetSec.append(presetGrid);
  drawer.append(presetSec);

  // 2. Custom Teleport
  const customSec = createElement('section', { className: 'god-section' });
  customSec.append(createElement('h3', {}, 'Custom Teleport'));
  const row1 = createElement('div', { className: 'god-row' });
  const bodyField = createElement('label', { className: 'god-field' }, 'Body');
  const bodySelect = createElement('select');
  bodySelect.append(createElement('option', { value: 'earth' }, 'Earth'), createElement('option', { value: 'moon' }, 'Moon'));
  bodyField.append(bodySelect);
  const altField = createElement('label', { className: 'god-field' }, 'Alt (km)');
  const altInput = createElement('input', { type: 'number', value: '200', min: '0', step: '10' });
  altField.append(altInput);
  row1.append(bodyField, altField);

  const row2 = createElement('div', { className: 'god-row' });
  const latField = createElement('label', { className: 'god-field' }, 'Lat (-85..85°)');
  const latInput = createElement('input', { type: 'number', value: '0', min: '-85', max: '85', step: '5' });
  latField.append(latInput);
  const lonField = createElement('label', { className: 'god-field' }, 'Lon (-180..180°)');
  const lonInput = createElement('input', { type: 'number', value: '0', min: '-180', max: '180', step: '5' });
  lonField.append(lonInput);
  row2.append(latField, lonField);

  const customBtns = createElement('div', { className: 'god-row' });
  const orbitBtn = createElement('button', { type: 'button', className: 'god-btn' }, 'Set Circular Orbit');
  const hoverBtn = createElement('button', { type: 'button', className: 'god-btn' }, 'Hover / Drop Here');
  const readCustom = mode => ({
    body: bodySelect.value,
    altitudeKm: Number(altInput.value),
    latDeg: Number(latInput.value),
    lonDeg: Number(lonInput.value),
    mode,
  });
  orbitBtn.addEventListener('click', () => { orbitBtn.blur(); handlers.onCustomTeleport(readCustom('orbit')); });
  hoverBtn.addEventListener('click', () => { hoverBtn.blur(); handlers.onCustomTeleport(readCustom('hover')); });
  customBtns.append(orbitBtn, hoverBtn);
  customSec.append(row1, row2, customBtns);
  drawer.append(customSec);

  // 3. Cheats & Time
  const cheatSec = createElement('section', { className: 'god-section' });
  cheatSec.append(createElement('h3', {}, 'Cheats & Time'));
  const makeCheck = (label, key) => {
    const wrap = createElement('label', { className: 'god-toggle-row' });
    const input = createElement('input', { type: 'checkbox' });
    input.addEventListener('change', () => { input.blur(); handlers.onCheatChange(key, input.checked); });
    wrap.append(createElement('span', {}, label), input);
    cheatSec.append(wrap);
    return input;
  };
  const fuelCheck = makeCheck('Infinite Fuel', 'infiniteFuel');
  const unbreakCheck = makeCheck('Unbreakable / No Thermal Damage', 'unbreakable');
  const freezeCheck = makeCheck('Freeze Craft Physics', 'freezePhysics');

  cheatSec.append(createElement('h3', {}, 'Gravity Multiplier'));
  const gravRow = createElement('div', { className: 'god-seg' });
  const gravButtons = GRAVITY_MULTIPLIERS.map(mult => {
    const btn = createElement('button', { type: 'button', 'aria-pressed': String(mult === 1) }, `${mult}×`);
    btn.addEventListener('click', () => { btn.blur(); handlers.onCheatChange('gravityMultiplier', mult); });
    gravRow.append(btn);
    return { mult, btn };
  });
  cheatSec.append(gravRow);

  cheatSec.append(createElement('h3', {}, 'Sun / Time-of-Day'));
  const timeRow = createElement('div', { className: 'god-row' });
  for (const [label, secs] of [['-6h', -21600], ['-1h', -3600], ['+1h', 3600], ['+6h', 21600]]) {
    const btn = createElement('button', { type: 'button', className: 'god-btn' }, label);
    btn.addEventListener('click', () => { btn.blur(); handlers.onAdvanceTime(secs); });
    timeRow.append(btn);
  }
  const timeSlider = createElement('input', {
    type: 'range', className: 'god-time-slider', min: '0', max: String(Math.round(SIDEREAL_DAY)), step: '60', value: '0',
    'aria-label': 'Time of day scrubber',
  });
  let lastSliderTime = 0;
  timeSlider.addEventListener('input', () => {
    const next = Number(timeSlider.value);
    const delta = next - lastSliderTime;
    lastSliderTime = next;
    handlers.onAdvanceTime(delta);
  });
  cheatSec.append(timeRow, timeSlider);
  drawer.append(cheatSec);

  // 4. Free-Cam
  const camSec = createElement('section', { className: 'god-section' });
  camSec.append(createElement('h3', {}, 'Spectator Free-Cam'));
  const camRow = createElement('div', { className: 'god-row' });
  const freeCamBtn = createElement('button', { type: 'button', className: 'god-btn', 'aria-pressed': 'false' }, 'Free-Cam (F8)');
  const tpCraftBtn = createElement('button', { type: 'button', className: 'god-btn' }, 'Teleport Craft to Camera');
  freeCamBtn.addEventListener('click', () => { freeCamBtn.blur(); handlers.onToggleFreeCam(); });
  tpCraftBtn.addEventListener('click', () => { tpCraftBtn.blur(); handlers.onTeleportToCamera(); });
  camRow.append(freeCamBtn, tpCraftBtn);
  camSec.append(camRow);
  drawer.append(camSec);

  container.append(drawer);

  const setOpen = register('dev', next => {
    drawer.hidden = !next;
    devButton?.setAttribute('aria-pressed', String(next));
  });
  devButton?.addEventListener('click', () => { devButton.blur(); setOpen(drawer.hidden); });
  closeBtn.addEventListener('click', () => setOpen(false));

  function sync(cheats, simTime, freeCamActive, freeCamSpeedLabel) {
    setProperty(fuelCheck, 'checked', Boolean(cheats.infiniteFuel));
    setProperty(unbreakCheck, 'checked', Boolean(cheats.unbreakable));
    setProperty(freezeCheck, 'checked', Boolean(cheats.freezePhysics));
    for (const { mult, btn } of gravButtons) {
      setAttribute(btn, 'aria-pressed', cheats.gravityMultiplier === mult);
    }
    const modTime = ((simTime % SIDEREAL_DAY) + SIDEREAL_DAY) % SIDEREAL_DAY;
    lastSliderTime = modTime;
    if (document.activeElement !== timeSlider) setProperty(timeSlider, 'value', String(Math.round(modTime)));
    setAttribute(freeCamBtn, 'aria-pressed', freeCamActive);
    setProperty(tpCraftBtn, 'disabled', !freeCamActive);
    if (freeCamPill) {
      setProperty(freeCamPill, 'hidden', !freeCamActive);
      if (freeCamActive) {
        setProperty(freeCamPill, 'textContent', `FREE CAM · ${freeCamSpeedLabel} · Shift 8× · Scroll Speed · F8 Exit`);
      }
    }
  }

  return {
    toggle: () => setOpen(drawer.hidden),
    setOpen,
    isOpen: () => !drawer.hidden,
    sync,
  };
}
