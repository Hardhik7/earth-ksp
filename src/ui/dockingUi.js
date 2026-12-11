import { dockingScreenBasis } from '../physics/docking.js';
import { dot as dotProduct } from '../physics/vectors.js';
import { setProperty } from './dom.js';
import './docking.css';

export function createDockingUi(controls, command, actions, media) {
  const toggle = document.getElementById('rcs');
  function bind(button, input) {
    button.onclick = event => {
      if (event.detail > 0) button.blur();
      command(input);
    };
  }
  bind(toggle, { toggleRcs: true });
  const mode = document.createElement('button');
  mode.id = 'dock-mode';
  mode.type = 'button';
  mode.textContent = 'Dock';
  mode.title = 'Toggle Docking Mode';
  mode.setAttribute('aria-pressed', 'false');
  mode.hidden = true;
  toggle.after(mode);
  bind(mode, { toggleDockingMode: true });
  const panel = document.createElement('section');
  panel.className = 'dock-panel panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Docking Alignment');
  panel.innerHTML = `<header>Docking Alignment <b hidden>DOCKED</b></header>
    <div class="dock-data"><div class="dock-cross" title="Target offset in craft right/up axes"><i></i></div>
    <dl><div><dt>Range</dt><dd></dd></div><div><dt>Closure</dt><dd></dd></div>
    <div><dt>Axis</dt><dd></dd></div><div><dt>Mono</dt><dd></dd></div></dl></div>
    <footer><button aria-pressed="false" title="25% RCS thrust (CapsLock)">Fine</button><button hidden>Undock</button></footer>
    <small class="dock-hint" hidden>WASD: Translate · ↑↓: Fwd/Back</small>`;
  document.querySelector('.flight-sidebar .warp').after(panel);
  const [fine, release] = panel.querySelectorAll('button');
  const badge = panel.querySelector('b'), dot = panel.querySelector('i');
  const values = panel.querySelectorAll('dd');
  const data = panel.querySelector('.dock-data'), footer = panel.querySelector('footer');
  const hint = panel.querySelector('.dock-hint');
  bind(fine, { toggleFine: true });
  bind(release, { undock: true });

  const pad = document.createElement('div');
  pad.className = 'dock-pad panel';
  pad.hidden = true;
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'RCS translation');
  document.getElementById('flight-interface').append(pad);
  const pointers = new Map();
  function clearPad() {
    for (const key of pointers.values()) controls.setTouchTranslation(key, false);
    pointers.clear();
  }
  for (const [key, label] of [['H','Fwd'], ['K','Up'], ['N','Back'], ['J','Left'], ['I','Down'], ['L','Right']]) {
    const button = document.createElement('button');
    const code = 'Key' + key;
    button.textContent = label;
    pad.append(button);
    button.onpointerdown = e => {
      if (pad.hidden || e.button !== 0) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, code);
      controls.setTouchTranslation(code, true);
    };
    button.onlostpointercapture = button.onpointercancel = button.onpointerup = e => {
      pointers.delete(e.pointerId);
      if (![...pointers.values()].includes(code)) controls.setTouchTranslation(code, false);
    };
  }
  window.addEventListener('blur', clearPad);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearPad(); });
  const clamp = x => Math.max(-1, Math.min(1, x));
  return (s, cameraBasis = null) => {
    const dock = s.docking;
    const hudHidden = actions.isHudHidden();
    toggle.setAttribute('aria-pressed', String(s.rcs));
    mode.hidden = !s.dockingModeAvailable || hudHidden;
    mode.setAttribute('aria-pressed', String(s.dockingMode));
    const blocked = actions.isFreeCam() || hudHidden || actions.inBuilder() || s.crashed;
    const covered = pad.parentElement.matches('.drawer-open, .telemetry-open');
    pad.hidden = !media.matches || !s.rcs || s.docked || blocked || covered;
    if (pad.hidden && pointers.size) clearPad();
    const showAlignment = !!dock && (dock.distance <= 150 || s.docked);
    data.hidden = footer.hidden = !showAlignment;
    hint.hidden = !s.dockingMode;
    panel.hidden = !showAlignment && hint.hidden;
    badge.hidden = release.hidden = !s.docked;
    if (!showAlignment) return;
    fine.setAttribute('aria-pressed', String(s.fine));
    setProperty(values[0], 'textContent', dock.distance.toFixed(2) + ' m');
    setProperty(values[1], 'textContent', dock.closure.toFixed(2) + ' m/s');
    setProperty(values[2], 'textContent', (dock.angle * 180 / Math.PI).toFixed(1) + '°');
    const ratio = s.monopropellant.remaining / (s.monopropellant.capacity || 1);
    setProperty(values[3], 'textContent', Math.round(100 * ratio) + '%');
    const basis = s.dockingMode ? dockingScreenBasis(s.attitude, cameraBasis) : null;
    const lateralX = basis ? dotProduct(dock.offset, basis.right) : dock.x;
    const lateralY = basis ? dotProduct(dock.offset, basis.up) : dock.y;
    const span = Math.max(0.5, dock.distance / 3);
    dot.style.left = (50 + 44 * clamp(lateralX / span)) + '%';
    dot.style.top = (50 - 44 * clamp(lateralY / span)) + '%';
  };
}
