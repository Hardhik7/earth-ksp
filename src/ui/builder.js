import { compileCraft } from '../rocket/assembly.js';
import { catalog, compileStack, partGroups, presets, stackProblem } from '../rocket/builder.js';
import { engineering, stackHeight } from '../rocket/vehicle.js';

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const delta = value => integer.format(value) + ' m/s';
const icon = type => '<span class="part-icon ' + type + '" aria-hidden="true"></span>';
const button = (label, action, attributes = '', content = label) =>
  '<button type="button" data-action="' + action + '" aria-label="' + label + '" ' + attributes + '>' + content + '</button>';
const groupLabels = ['Pods', 'Tanks', 'Recovery', 'Engines', 'Couplers'];

function canAdd(parts, part) {
  if (part.type === 'tank') {
    return parts.every(existing => existing.type !== 'tank' || existing.id.split('-')[0] === part.id.split('-')[0]);
  }
  return parts.every(existing => existing.type !== part.type);
}

export function createBuilder(root, preview, launch) {
  root.innerHTML = `
    <header class="vab-header">
      <div class="vab-brand"><span class="mission-mark" aria-hidden="true"></span><div>
        <span class="vab-kicker">Earth Flight / Vehicle Assembly</span><h1>VAB Lite</h1>
      </div></div>
      <div class="vab-launch"><p id="vab-check" aria-live="polite"></p>
        <button class="vab-go" data-action="launch" type="button">LAUNCH <span aria-hidden="true">↗</span></button>
      </div>
    </header>
    <section class="vab-presets" aria-label="Rocket presets"></section>
    <div class="vab-workspace">
      <section class="vab-library" aria-labelledby="vab-parts">
        <header><h2 id="vab-parts">Parts catalog</h2><p id="vab-destination"></p></header>
        <div class="vab-tabs" role="group" aria-label="Part categories"></div>
        <div class="vab-parts"></div>
      </section>
      <section class="vab-hangar" aria-label="Assembly hangar">
        <div class="vab-scene"></div>
        <div class="vab-view-label"><span></span> Assembly hangar</div>
        <div class="vab-view-footer"><span id="vab-dimensions"></span><span>Drag to orbit</span></div>
      </section>
      <section class="vab-assembly" aria-labelledby="vab-stack-heading">
        <header><div><h2 id="vab-stack-heading">Stage stack</h2><p>Stage 1 fires first</p></div>
          <button type="button" data-action="new">+ Stage</button>
        </header>
        <div class="vab-stack"></div>
      </section>
    </div>
    <section class="vab-stats" aria-label="Engineering estimates">
      <div><span>Total mass</span><output id="vab-mass"></output></div>
      <div><span>Liftoff TWR</span><output id="vab-twr"></output></div>
      <div><span>Total ideal Δv</span><output id="vab-delta"></output></div>
      <p id="vab-leo"></p>
    </section>`;
  const find = selector => root.querySelector(selector);
  const showRocket = preview(find('.vab-scene'));
  let stack;
  let selected;
  let category = 1;
  let currentPreset;
  let vehicle;
  let valid;

  function loadPreset(index) {
    stack = presets[index].stack.map(parts => [...parts]);
    selected = 0;
    currentPreset = index;
  }

  function draw({ updatePreview = true } = {}) {
    vehicle = currentPreset == null ? compileStack(stack, { legacyThrottleStaging: false }) : compileCraft(presets[currentPreset].craft);
    const stats = engineering(vehicle);
    const problem = stackProblem(vehicle);
    valid = !problem;
    find('#vab-check').textContent = problem || (stats.twr > 1
      ? 'Ready for the launchpad' : 'Low liftoff thrust · TWR should exceed 1.00');
    find('.vab-go').disabled = !valid;
    find('#vab-mass').textContent = integer.format(stats.mass) + ' kg';
    find('#vab-twr').textContent = stats.twr.toFixed(2) + '×';
    find('#vab-delta').textContent = delta(stats.totalDeltaV);
    const leo = stats.totalDeltaV >= 9600;
    const badge = find('#vab-leo');
    badge.classList.toggle('vab-leo-ready', leo);
    badge.textContent = leo ? '✓ LEO Δv target met' : 'LEO Δv target · 9,600 m/s';
    find('#vab-dimensions').textContent = stackHeight(vehicle).toFixed(1) +
      ' m tall · ' + vehicle.length + (vehicle.length === 1 ? ' stage' : ' stages');
    find('.vab-presets').innerHTML = '<span class="vab-kicker">Flight presets</span>' + presets.map((preset, i) =>
      button(preset.name, 'preset', 'data-index="' + i + '" aria-pressed="' + (i === currentPreset) + '"',
        '<strong>' + preset.name + '</strong><small>' + preset.detail + '</small>')).join('');
    find('.vab-tabs').innerHTML = groupLabels.map((label, i) =>
      button(partGroups[i][0], 'tab', 'data-index="' + i + '" aria-pressed="' + (i === category) + '"', label)).join('');
    find('#vab-destination').textContent = 'Add parts to Stage ' + (selected + 1);
    find('.vab-parts').innerHTML = partGroups[category][1].map(id => {
      const part = catalog[id];
      const allowed = canAdd(vehicle[selected].parts, part);
      const detail = part.type === 'shield' ? part.ablator + ' kg ablator'
        : part.type === 'chutes' ? 'Drogue + main canopy'
        : part.type === 'booster' ? 'Symmetric pair'
        : part.type === 'tank' ? integer.format(part.capacity) + ' kg propellant'
          : part.type === 'engine' ? integer.format(part.thrust / 1000) + ' kN thrust'
            : integer.format(part.dryMass) + ' kg dry';
      return button('Add ' + part.name, 'part', 'data-id="' + id + '"' +
        (allowed ? '' : ' disabled title="Use one fuel type and one of each other part type per stage"'),
      icon(part.type) + '<span><strong>' + part.name + '</strong><small>' + detail +
        '</small></span><b aria-hidden="true">+</b>');
    }).join('');
    const stackList = find('.vab-stack');
    const scroll = stackList.scrollTop;
    stackList.innerHTML = vehicle.map((stage, i) => stageCard(stage, i, stats.deltaV[i])).reverse().join('');
    stackList.scrollTop = scroll;
    if (updatePreview) showRocket(vehicle);
  }

  function stageCard(stage, i, budget) {
    const name = 'Stage ' + (i + 1);
    const attributes = 'data-index="' + i + '" ';
    return '<article class="vab-stage' + (i === selected ? ' selected' : '') + '"><div class="vab-stage-head">' +
      button('Select ' + name, 'select', attributes + 'aria-pressed="' + (i === selected) + '"',
        '<strong>' + name + '</strong><small>' + delta(budget) + ' Δv</small>') +
      '<div class="vab-order">' +
      button('Move ' + name + ' up', 'up', attributes + (i === stack.length - 1 ? 'disabled' : ''), '↑') +
      button('Move ' + name + ' down', 'down', attributes + (i === 0 ? 'disabled' : ''), '↓') +
      button('Remove ' + name, 'delete', attributes + (stack.length === 1 ? 'disabled' : ''), '×') +
      '</div></div><ul>' + (stage.parts.length ? stage.parts.map((part, position) =>
        '<li>' + icon(part.type) + '<span>' + part.name + '</span>' +
        button('Remove ' + part.name + ' from ' + name, 'remove', attributes + 'data-position="' + position + '"', '×') +
        '</li>').join('') : '<li class="vab-empty">Pick parts from the catalog.</li>') + '</ul></article>';
  }

  root.addEventListener('click', event => {
    const control = event.target.closest('button[data-action]');
    if (!control || control.disabled) return;
    const { action, id, position } = control.dataset;
    const index = Number(control.dataset.index);
    if (action === 'launch') {
      if (valid) launch(vehicle);
      return;
    }
    if (action === 'tab') category = index;
    else if (action === 'select') selected = index;
    else if (action === 'preset') loadPreset(index);
    else {
      currentPreset = null;
      if (action === 'new') {
        stack.unshift(['decoupler']);
        selected = 0;
      }
      if (action === 'delete') {
        stack.splice(index, 1);
        selected = Math.min(index, stack.length - 1);
      }
      if (action === 'up' || action === 'down') {
        const destination = index + (action === 'up' ? 1 : -1);
        [stack[index], stack[destination]] = [stack[destination], stack[index]];
        selected = destination;
      }
      if (action === 'remove') {
        stack[index].splice(Number(position), 1);
        selected = index;
      }
      if (action === 'part') stack[selected].push(id);
    }
    const keyboard = event.detail === 0;
    draw({ updatePreview: action !== 'tab' && action !== 'select' });
    if (keyboard) {
      const equivalent = [...root.querySelectorAll('button')].find(item =>
        item.getAttribute('aria-label') === control.getAttribute('aria-label') &&
        item.dataset.action === action && !item.disabled);
      (equivalent ?? find('[data-action="select"][aria-pressed="true"]'))?.focus();
    }
  });
  loadPreset(1);
  draw();
}
