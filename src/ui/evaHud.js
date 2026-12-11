import { setAttribute, setProperty } from './dom.js';
import { canEva } from '../physics/eva.js';
import { flagSite } from '../physics/flagSites.js';
import { graphics } from '../render/graphicsSettings.js';
import './eva.css';

export function createEvaHud(flight, simulation, store, enterView, onFlagPlanted) {
  const panel = document.createElement('section');
  panel.className = 'eva-console'; panel.hidden = true;
  panel.innerHTML = `<button data-action="enter">EVA</button>
    <div class="eva-bar panel" hidden><strong title="WASD to move, Shift to sprint, Space to jump. With the jetpack on, use Space and Ctrl to ascend and descend.">Surface EVA</strong>
      <label>Jetpack fuel <output></output><meter min="0" max="100"></meter></label>
      <button data-action="pack">Jetpack <kbd>R</kbd></button><button data-action="flag">Plant flag <kbd>F</kbd></button>
      <button data-action="light">Light <kbd>L</kbd></button><button data-action="board"></button>
    </div>
    <form class="eva-plaque panel" hidden><label>Site name<input name="site" required maxlength="60"></label>
      <label>Plaque text<textarea name="plaque" rows="2" maxlength="240"></textarea></label>
      <span role="status"></span><div><button type="submit">Confirm</button><button type="button" data-action="cancel">Cancel</button></div>
    </form>
    <div class="eva-touch"><div class="eva-pad">
      <button data-key="KeyW" aria-label="Forward">↑</button><button data-key="KeyA" aria-label="Left">←</button>
      <button data-key="KeyS" aria-label="Backward">↓</button><button data-key="KeyD" aria-label="Right">→</button>
    </div><div><button data-key="Space">Jump / Up</button><button data-key="ControlLeft">Down</button>
      <button data-key="ShiftLeft">Sprint</button></div></div>`;
  flight.append(panel);
  const get = selector => panel.querySelector(selector);
  const buttons = Object.fromEntries(Array.from(panel.querySelectorAll('[data-action]'), b => [b.dataset.action,b]));
  const fuel = get('output'), meter = get('meter');
  const form = get('form'), bar = get('.eva-bar'), held = new Set();
  let draft, owner;
  function cancel() {
    form.hidden = true; draft = null; held.clear();
  }
  function action(name) {
    const sim = simulation();
    if (!sim || flight.hidden) return;
    if (name === 'enter') { enterView(); sim.applyCommands({ enterEva: true }); }
    if (name === 'board') sim.applyCommands({ board: true });
    if (name === 'pack') sim.applyCommands({ jetpack: true });
    if (name === 'light') sim.applyCommands({ helmetLight: true });
    if (name === 'cancel') cancel();
    if (name === 'flag') {
      draft = flagSite(sim.snapshot());
      if (!draft) return;
      owner = sim; held.clear(); form.hidden = false;
      form.elements.site.value = draft.name; form.elements.plaque.value = draft.plaque;
      get('[role=status]').textContent = '';
      form.elements.site.focus(); form.elements.site.select();
    }
  }
  panel.addEventListener('click', ev => {
    const name = ev.target.closest('button')?.dataset.action;
    if (name) action(name);
  });
  form.onsubmit = ev => {
    ev.preventDefault();
    if (!draft || owner !== simulation() || !owner.snapshot().eva?.grounded) return cancel();
    try {
      store.save({ ...draft, name: form.elements.site.value.trim() || draft.name, plaque: form.elements.plaque.value.trim() });
      onFlagPlanted?.(draft.body);
      cancel();
    } catch { get('[role=status]').textContent = 'Site could not be saved to local storage.'; }
  };
  const shortcuts = { KeyR:'pack', KeyB:'board', KeyL:'light', KeyF:'flag' };
  const movement = new Set(['KeyW','KeyA','KeyS','KeyD','Space','ControlLeft','ControlRight','ShiftLeft','ShiftRight']);
  window.addEventListener('keydown', ev => {
    if (flight.hidden || !simulation()?.onEva) return;
    if (draft) {
      ev.stopImmediatePropagation();
      if (ev.code === 'Escape') { ev.preventDefault(); cancel(); }
      return;
    }
    if (ev.metaKey || ev.altKey || ev.target.matches?.('input,textarea,select')) return;
    const name = shortcuts[ev.code];
    if (!name && !movement.has(ev.code)) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    if (name && !ev.repeat) action(name);
    if (movement.has(ev.code)) held.add(ev.code);
  }, true);
  window.addEventListener('keyup', ev => held.delete(ev.code));
  window.addEventListener('blur', () => held.clear());
  for (const b of panel.querySelectorAll('[data-key]')) {
    b.onpointerdown = ev => { ev.preventDefault(); b.setPointerCapture(ev.pointerId); held.add(b.dataset.key); };
    b.onlostpointercapture = () => held.delete(b.dataset.key);
  }
  return {
    input() {
      const down = key => Number(held.has(key));
      return { forward: down('KeyW')-down('KeyS'), right: down('KeyD')-down('KeyA'), up: down('Space'),
        down: down('ControlLeft') || down('ControlRight'), sprint: down('ShiftLeft') || down('ShiftRight'), relief: graphics.id !== 'very-low' };
    },
    update(s) {
      const active = Boolean(s.eva);
      flight.classList.toggle('on-eva', active);
      panel.hidden = !active && !canEva(s);
      buttons.enter.hidden = active; bar.hidden = !active;
      if (!active || (draft && owner !== simulation())) cancel();
      if (!active) return;
      const e = s.eva;
      setProperty(fuel,'textContent', Math.ceil(e.fuel) + '%');
      setProperty(meter,'value',e.fuel);
      buttons.board.disabled = e.distance > 12;
      setProperty(buttons.board,'textContent','Board rocket · '+e.distance.toFixed(1)+' m (B)');
      buttons.flag.disabled = !e.grounded;
      setAttribute(buttons.pack,'aria-pressed',e.jetpack);
      setAttribute(buttons.light,'aria-pressed',e.light);
    },
  };
}
