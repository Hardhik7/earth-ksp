import { startPlacement, mountIndex } from '../vab/placement.js';
import { symmetryShortcut } from '../vab/snap.js';
import { compileCraft } from '../rocket/assembly.js';
import { presets, stackProblem } from '../rocket/builder.js';
import { createVabEditor } from '../rocket/vabEditor.js';
import { engineering, stackHeight } from '../rocket/vehicle.js';
import { button, number, palette, stackRows } from './vabPanels.js';

export function createBuilder(root, preview, launch, updateStages) {
  root.innerHTML = `
    <header class="vab-header">
      <div class="vab-brand"><span class="mission-mark" aria-hidden="true"></span><div>
        <span class="vab-kicker">Earth Flight</span><h1>Vehicle Assembly Building</h1>
      </div></div>
      <div class="vab-launch"><p id="vab-check" aria-live="polite"></p>
        <button class="vab-go" data-action="launch" type="button">Launch <span aria-hidden="true">↗</span></button>
      </div>
    </header>
    <section class="vab-presets" aria-label="Flight presets"><span class="vab-kicker">Presets</span>
      ${presets.map((p, i) => button('preset', p.name, `<strong>${p.name}</strong><small>${p.detail}</small>`, `data-index="${i}"`)).join('')}
    </section>
    <div class="vab-workspace">
      <section class="vab-library" aria-labelledby="vab-parts">
        <header><h2 id="vab-parts">Parts catalog</h2></header>
        <div class="vab-tabs" role="group" aria-label="Part categories"></div>
        <div class="vab-options"></div><p id="vab-destination"></p><div class="vab-parts"></div>
      </section>
      <section class="vab-hangar" aria-label="Assembly hangar">
        <div class="vab-scene"></div>
        <div class="vab-view-label"><span></span> Assembly hangar</div>
        <button class="vab-com" type="button" data-action="com" aria-pressed="false"
          aria-label="Show center of mass" title="Show center of mass">⊙ CoM</button>
        <div class="vab-view-footer"><span id="vab-dimensions"></span><span>Drag to orbit · Scroll to zoom</span></div>
      </section>
      <section class="vab-assembly" aria-labelledby="vab-stack-heading">
        <header><div><h2 id="vab-stack-heading">Core stack</h2><p>Tip to nozzle</p></div>
          <div class="vab-order" role="group" aria-label="Edit selected part">
            ${button('pickup', 'Pick up selected part', 'Pick up')}
            ${button('up', 'Move selected part up', '↑', 'title="Move up"')}
            ${button('down', 'Move selected part down', '↓', 'title="Move down"')}
            ${button('remove', 'Remove selected part and its mounts', 'Remove')}
          </div></header>
        <div class="vab-stack"></div>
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
  const hangar = preview(find('.vab-scene'), { pick, drop, cancel });
  const editor = createVabEditor();
  const options = { category: 1, side: 'above', symmetry: 2, crossfeed: false };
  let currentPreset = 1, showCom = false;
  let vehicle, problem, pickedKey, held = null, selectedMount = null;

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
    const panel = palette(editor, options, held);
    find('.vab-tabs').innerHTML = panel.tabs;
    find('.vab-options').innerHTML = panel.options;
    find('#vab-destination').textContent = panel.hint;
    find('.vab-parts').innerHTML = panel.cards;
    const list = find('.vab-stack'), scroll = list.scrollTop;
    list.innerHTML = stackRows(editor, selectedMount);
    list.scrollTop = scroll;
    const { core } = editor.craft;
    const i = core.indexOf(editor.selected);
    find('[data-action="pickup"]').disabled = i < 0 || Boolean(held);
    find('[data-action="up"]').disabled = selectedMount !== null || i < 0 || i === core.length - 1;
    find('[data-action="down"]').disabled = selectedMount !== null || i <= 0;
    find('[data-action="remove"]').disabled = i < 0;
    const picked = pickedKey && vehicle.flatMap(stage => stage.nodes).find(p => p.key === pickedKey);
    find('.vab-assembly header p').textContent = picked ? picked.name + ' · ' + number(picked.dryMass) + ' kg dry' : 'Tip to nozzle';
    hangar.configure(held, options, { key: picked?.key ?? editor.selected?.key, index: picked ? null : selectedMount });
  }

  function revealSelection() {
    const list = find('.vab-stack'), selected = find('.vab-node.selected');
    if (!selected) return;
    const offset = selected.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0) list.scrollTop += offset;
    else if (offset + selected.offsetHeight > list.clientHeight) list.scrollTop += offset + selected.offsetHeight - list.clientHeight;
  }

  function pick(part) {
    pickedKey = part.key;
    selectedMount = mountIndex(part);
    editor.select(selectedMount === null ? part.key : editor.craft.radial[selectedMount].parent);
    drawEditor();
    revealSelection();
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
  function begin(id, moving) {
    clearHeld();
    const index = moving ? selectedMount : null;
    if (index !== null) {
      options.symmetry = editor.craft.radial[index].symmetry;
      options.crossfeed = Boolean(editor.craft.radial[index].crossfeed);
    }
    held = startPlacement(editor, vehicle, id, { moving, index });
    if (moving) hangar.update(held.base, engineering(held.base).comY, true);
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
    revealSelection();
  }
  function removeSelected() {
    pickedKey = null;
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
      revealSelection();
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
    const { action, id, key, value } = control.dataset;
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
      case 'pickup': begin(null, true); break;
      case 'select':
      case 'select-mount':
        pickedKey = null;
        if (held?.moving) clearHeld();
        selectedMount = action === 'select-mount' ? index : null;
        editor.select(selectedMount === null ? key : editor.craft.radial[index].parent);
        break;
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
          case 'up': editor.move(1); break;
          case 'down': editor.move(-1); break;
          case 'remove': removeSelected(); break;
          case 'unmount': selectedMount = null; editor.removeMount(index); break;
          case 'mount-symmetry': editor.setSymmetry(index, Number(value)); break;
          case 'mount-feed': editor.setCrossfeed(index, !editor.craft.radial[index].crossfeed); break;
          default: return;
        }
        rebuild();
    }
    drawEditor();
    const selected = find('.vab-node.selected');
    if (['preset', 'place-selected', 'up', 'down', 'remove'].includes(action)) revealSelection();
    if (event.detail === 0) {
      const replacement = [...root.querySelectorAll('button:enabled')].find(other =>
        Object.entries(control.dataset).every(([k, v]) => other.dataset[k] === v));
      (replacement ?? selected?.querySelector('button') ?? find('[data-action="tab"]')).focus({ preventScroll: true });
    }
  });
  rebuild();
  drawEditor();
  return { refreshStages, editStages(edit) {
    if (!editor.editStages(edit)) return;
    currentPreset = null;
    rebuild(false, true);
  } };
}
