import './mobileVab.css';
import { createMobileVab } from './mobileVab.js';
import { autoStack } from '../vab/mobileActions.js';
import { startPlacement, mountIndex } from '../vab/placement.js';
import { symmetryShortcut } from '../vab/snap.js';
import { compileCraft } from '../rocket/assembly.js';
import { presets, stackProblem } from '../rocket/builder.js';
import { createVabEditor } from '../rocket/vabEditor.js';
import { engineering, stackHeight } from '../rocket/vehicle.js';
import { button, number, palette, mountControls } from './vabPanels.js';

export function createBuilder(root, preview, launch, updateStages, exit) {
  root.innerHTML = `
    <header class="vab-header">
      <div class="vab-brand"><span class="mission-mark" aria-hidden="true"></span><div>
        <span class="vab-kicker">Earth Flight</span><h1>Vehicle Assembly Building</h1>
      </div></div>
      <div class="vab-launch"><p id="vab-check" aria-live="polite"></p>
        <div class="vab-launch-actions">
          <select class="launch-site-select" aria-label="Launch base"></select>
          <button class="vab-go" data-action="launch" type="button">Launch <span aria-hidden="true">↗</span></button>
        </div>
      </div>
    </header>
    <section class="vab-presets" aria-label="Flight presets"><span class="vab-kicker">Presets</span>
      ${presets.map((p, i) => button('preset', p.name, `<strong>${p.name}</strong><small>${p.detail}</small>`, `data-index="${i}"`)).join('')}
    </section>
    <div class="vab-workspace">
      <section class="vab-library" aria-labelledby="vab-parts">
        <header><h2 id="vab-parts">Parts catalog</h2></header>
        <div class="vab-tabs" role="group" aria-label="Part categories"></div>
        <div class="mount-pill"></div><div class="vab-options"></div><p id="vab-destination"></p><div class="vab-parts"></div>
      </section>
      <section class="vab-hangar" aria-label="Assembly hangar">
        <div class="vab-scene"></div>
        <div class="vab-view-label"><span></span> Assembly hangar</div>
        <button class="vab-com" type="button" data-action="com" aria-pressed="false"
          aria-label="Show center of mass" title="Show center of mass">⊙ CoM</button>
        <div class="vab-view-footer"><span id="vab-dimensions"></span><span>Drag to orbit · Scroll to zoom</span></div>
      </section>

    </div>
    <section class="vab-stats" aria-label="Engineering estimates">
      <div><span>Wet mass</span><output id="vab-mass"></output></div>
      <div><span>Total Δv</span><output id="vab-delta"></output><small id="vab-leo"></small></div>
      <div><span>Liftoff TWR</span><output id="vab-twr"></output></div>
      <div><span>Parts</span><output id="vab-count"></output></div>
      <div class="vab-stage-budgets"><table aria-label="Stage estimates at full throttle">
        <thead><tr><th>Stage</th><th>Δv (m/s)</th><th>Entry TWR</th></tr></thead><tbody></tbody></table></div>
    </section>`;
  const find = selector => root.querySelector(selector);
  const hangar = preview(find('.vab-scene'), { pick, grab, drop, cancel, discard });
  const editor = createVabEditor();
  const options = { category: 1, side: 'above', symmetry: 2, crossfeed: false };
  let currentPreset = 1, showCom = false;
  let vehicle, problem, pickedKey, held = null, selectedMount = null;

  const mobile = createMobileVab(root, { input: hangar.setInput, command(action) {
    if (action === 'fit') return hangar.fit();
    if (action === 'exit') { cancel(); exit(); return; }
    if (action === 'launch') { find('.vab-go').click(); return; }
    if (action === 'cancel') return cancel();
    if (action === 'autoStack' && held) {
      const target = autoStack(held, editor.selected?.key);
      if (target) drop(target);
      return;
    }
    if (action === 'move' || action === 'delete') {
      const top = !editor.craft.radial[selectedMount] && editor.selected === editor.craft.core.at(-1);
      if (top && editor.craft.core.length === 1) return;
      begin(null, true, !top);
    }
    if (action === 'delete') return discard();
    if (action === 'symmetry' && held?.radial) {
      options.symmetry = options.symmetry === 4 ? 1 : options.symmetry * 2;
    } else if (action === 'symmetry' && selectedMount !== null) {
      const count = editor.craft.radial[selectedMount].symmetry;
      editor.setSymmetry(selectedMount, count === 4 ? 1 : count * 2);
      currentPreset = null;
      rebuild();
    }
    drawEditor();
  } });
  let estimates;
  function refreshStages() {
    updateStages({ vehicle, activeStage: 0, actionIndex: -1, emptyStages: editor.craft.emptyStages }, false, estimates);
  }
  function rebuild(fromDrop = false, stagesOnly = false) {
    vehicle = compileCraft(editor.craft);
    const stats = engineering(vehicle);
    estimates = stats.actionDeltaV;
    refreshStages();
    problem = stackProblem(vehicle);
    mobile.statsStrip(stats, problem);
    find('#vab-check').textContent = problem || (stats.twr > 1 ? 'Ready for the launchpad' : 'Low thrust · liftoff TWR ≤ 1');
    find('.vab-go').disabled = Boolean(problem);
    find('#vab-mass').textContent = number(stats.mass) + ' kg';
    find('#vab-delta').textContent = number(stats.totalDeltaV) + ' m/s';
    find('#vab-leo').textContent = stats.totalDeltaV >= 9600 ? 'LEO target met' : 'LEO target · 9,600 m/s';
    find('#vab-twr').textContent = stats.twr.toFixed(2);
    find('#vab-count').textContent = number(vehicle.reduce((n, s) => n + s.nodes.length, 0));
    find('#vab-dimensions').textContent = stackHeight(vehicle).toFixed(1) + ' m tall';
    find('.vab-stage-budgets tbody').innerHTML = stats.deltaV.map((dv, i) =>
      `<tr><th scope="row">${i + 1}</th><td>${number(dv)}</td><td>${stats.stageTwr[i].toFixed(2)}</td></tr>`).join('');
    for (const node of root.querySelectorAll('[data-action="preset"]')) {
      node.setAttribute('aria-pressed', String(Number(node.dataset.index) === currentPreset));
    }
    if (!stagesOnly) hangar.update(vehicle, stats.comY, false, fromDrop);
  }

  function drawEditor() {
    mobile.actions({ held, pickedKey, symmetry: options.symmetry,
      part: vehicle.flatMap(s => s.nodes).find(p => p.key === (pickedKey ?? editor.selected?.key)), mount: editor.craft.radial[selectedMount], key: editor.selected?.key,
      protectedRoot: selectedMount === null && editor.craft.core.length === 1 });
    const panel = palette(editor, options, held);
    find('.vab-tabs').innerHTML = panel.tabs;
    find('.vab-options').innerHTML = panel.options;
    find('#vab-destination').textContent = panel.hint;
    find('.vab-parts').innerHTML = panel.cards;
    find('.mount-pill').innerHTML = held ? '' : mountControls(editor.craft.radial[selectedMount], selectedMount);
    find('.vab-library').classList.toggle('deleting', Boolean(held?.moving));
    hangar.configure(held, options, { key: pickedKey ?? editor.selected?.key, index: selectedMount });
  }

  function pick(part) {
    pickedKey = part.key;
    selectedMount = mountIndex(part);
    editor.select(selectedMount === null ? part.key : editor.craft.radial[selectedMount].parent);
    drawEditor();
  }

  function grab(part) {
    pick(part);
    begin(null, true);
    drawEditor();
    if (!held) find('#vab-destination').textContent = 'Root protected / keep a part attached';
    return Boolean(held);
  }
  function discard() {
    if (!held?.moving) return;
    held.discard();
    held = pickedKey = selectedMount = currentPreset = null;
    rebuild();
    drawEditor();
  }
  function clearHeld() {
    const detached = held?.moving;
    held = null;
    if (detached) hangar.update(vehicle, engineering(vehicle).comY, true);
  }
  function cancel() {
    if (!held) return;
    clearHeld();
    drawEditor();
  }
  function begin(id, moving, assembly = moving) {
    clearHeld();
    const index = moving ? selectedMount : null;
    if (index !== null) {
      options.symmetry = editor.craft.radial[index].symmetry;
      options.crossfeed = Boolean(editor.craft.radial[index].crossfeed);
    }
    held = startPlacement(editor, vehicle, id, { moving, assembly, key: pickedKey, index });
    if (moving && held) hangar.update(held.base, engineering(held.base).comY, true);
  }
  function drop(target) {
    const index = held.radial ? (held.moving ? selectedMount : editor.craft.radial.length) : null;
    held.commit(target, options);
    pickedKey = null;
    selectedMount = index;
    held = null;
    currentPreset = null;
    rebuild(true);
    drawEditor();
  }
  function removeSelected() {
    pickedKey = null;
    if (selectedMount === null && editor.craft.core.length === 1) return;
    if (selectedMount === null) editor.remove();
    else editor.removeMount(selectedMount);
    selectedMount = null;
  }
  window.addEventListener('keydown', event => {
    if (root.hidden || event.altKey || event.ctrlKey || event.metaKey || event.repeat ||
        event.target?.closest?.('input, textarea, select, [contenteditable=true]')) return;
    if (event.code === 'Escape' && held) cancel();
    else if (event.code === 'KeyX' && held?.radial) {
      options.symmetry = symmetryShortcut(event, options.symmetry);
      drawEditor();
    } else if (['Delete', 'Backspace'].includes(event.code) && !held && editor.selected) {
      removeSelected();
      currentPreset = null;
      rebuild();
      drawEditor();
    } else return;
    event.preventDefault();
  });

  root.addEventListener('contextmenu', event => {
    if (!held || event.target.closest('canvas')) return;
    event.preventDefault();
    cancel();
  });
  root.addEventListener('click', event => {
    const control = event.target.closest('button[data-action]');
    if (!control || control.disabled) return;
    const { action, id, value } = control.dataset;
    const index = Number(control.dataset.index);
    switch (action) {
      case 'launch': if (!problem) { cancel(); launch(vehicle); } return;
      case 'com':
        showCom = !showCom;
        control.setAttribute('aria-pressed', String(showCom));
        hangar.showCenter(showCom);
        return;
      case 'tab': options.category = index; break;
      case 'side': options.side = value; break;
      case 'symmetry': options.symmetry = Number(value); break;
      case 'feed': options.crossfeed = !options.crossfeed; break;
      case 'hold': begin(id, false); break;
      default:
        pickedKey = null;
        const pending = held;
        clearHeld();
        currentPreset = null;
        switch (action) {
          case 'preset': selectedMount = null; currentPreset = index; editor.load(presets[index]); break;
          case 'place-selected':
            if (pending.radial) {
              selectedMount = editor.craft.radial.length;
              editor.attach(pending.id, options.symmetry, options.crossfeed);
            } else {
              selectedMount = null;
              editor.insert(pending.id, options.side);
            }
            break;
          case 'mount-symmetry': editor.setSymmetry(index, Number(value)); break;
          case 'mount-feed': editor.setCrossfeed(index, !editor.craft.radial[index].crossfeed); break;
          default: return;
        }
        rebuild();
    }
    drawEditor();
    if (event.detail === 0) {
      const replacement = [...root.querySelectorAll('button:enabled')].find(other =>
        Object.entries(control.dataset).every(([k, v]) => other.dataset[k] === v));
      (replacement ?? find('[data-action="tab"]')).focus({ preventScroll: true });
    }
  });
  rebuild();
  drawEditor();
  function editStages(edit) {
    if (!editor.editStages(edit)) return;
    currentPreset = null;
    rebuild(false, true);
  }
  return { active(value) { cancel(); pickedKey = null; mobile.active(value); drawEditor(); },
    highlight: hangar.highlight, refreshStages, editStages };
}
