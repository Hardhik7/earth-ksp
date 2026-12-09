import { compileCraft } from '../rocket/assembly.js';
import { presets, stackProblem } from '../rocket/builder.js';
import { createVabEditor } from '../rocket/vabEditor.js';
import { engineering, stackHeight } from '../rocket/vehicle.js';
import { button, number, palette, stackRows } from './vabPanels.js';

export function createBuilder(root, preview, launch) {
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
  const hangar = preview(find('.vab-scene'));
  const editor = createVabEditor();
  const options = { category: 1, side: 'above', symmetry: 2, crossfeed: false };
  let currentPreset = 1, showCom = false;
  let vehicle, problem;

  function rebuild() {
    vehicle = compileCraft(editor.craft);
    const stats = engineering(vehicle);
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
    hangar.update(vehicle, stats.comY);
  }

  function drawEditor() {
    const panel = palette(editor, options);
    find('.vab-tabs').innerHTML = panel.tabs;
    find('.vab-options').innerHTML = panel.options;
    find('#vab-destination').textContent = panel.hint;
    find('.vab-parts').innerHTML = panel.cards;
    const list = find('.vab-stack'), scroll = list.scrollTop;
    list.innerHTML = stackRows(editor);
    list.scrollTop = scroll;
    const { core } = editor.craft;
    const i = core.indexOf(editor.selected);
    find('[data-action="up"]').disabled = i < 0 || i === core.length - 1;
    find('[data-action="down"]').disabled = i <= 0;
    find('[data-action="remove"]').disabled = i < 0;
  }

  root.addEventListener('click', event => {
    const control = event.target.closest('button[data-action]');
    if (!control || control.disabled) return;
    const { action, id, key, value } = control.dataset;
    const index = Number(control.dataset.index);
    switch (action) {
      case 'launch': if (!problem) launch(vehicle); return;
      case 'com':
        showCom = !showCom;
        control.setAttribute('aria-pressed', String(showCom));
        hangar.showCenter(showCom);
        return;
      case 'tab': options.category = index; break;
      case 'side': options.side = value; break;
      case 'symmetry': options.symmetry = Number(value); break;
      case 'feed': options.crossfeed = !options.crossfeed; break;
      case 'select': editor.select(key); break;
      default:
        currentPreset = null;
        switch (action) {
          case 'preset': currentPreset = index; editor.load(presets[index]); break;
          case 'insert': editor.insert(id, options.side); break;
          case 'attach': editor.attach(id, options.symmetry, options.crossfeed); break;
          case 'up': editor.move(1); break;
          case 'down': editor.move(-1); break;
          case 'remove': editor.remove(); break;
          case 'unmount': editor.removeMount(index); break;
          case 'mount-symmetry': editor.setSymmetry(index, Number(value)); break;
          case 'mount-feed': editor.setCrossfeed(index, !editor.craft.radial[index].crossfeed); break;
          default: return;
        }
        rebuild();
    }
    drawEditor();
    const selected = find('.vab-node.selected');
    if (['preset', 'insert', 'attach', 'up', 'down', 'remove'].includes(action)) {
      const list = find('.vab-stack');
      if (selected) {
        const offset = selected.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (offset < 0) list.scrollTop += offset;
        else if (offset + selected.offsetHeight > list.clientHeight) list.scrollTop += offset + selected.offsetHeight - list.clientHeight;
      }
    }
    if (event.detail === 0) {
      const replacement = [...root.querySelectorAll('button:enabled')].find(other =>
        Object.entries(control.dataset).every(([k, v]) => other.dataset[k] === v));
      (replacement ?? selected?.querySelector('button') ?? find('[data-action="tab"]')).focus({ preventScroll: true });
    }
  });
  rebuild();
  drawEditor();
}
