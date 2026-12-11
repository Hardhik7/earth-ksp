import { touchStageEdit } from '../vab/mobileActions.js';
import { setProperty } from './dom.js';
import { burnBudget } from '../rocket/budget.js';
import { feedGauge } from '../rocket/feeds.js';
import { operatingGroups, stagingRows } from '../rocket/stagePlan.js';

const paths = {
  engine: 'M6 3h12v4H6z M9 8h6l-1 3 5 9H5l5-9z',
  srb: 'M9 6l3-5 3 5v12H9z M9 18l-2 4h10l-2-4 M9 9h6',
  stack_decoupler: 'M3 6h18v4H3z M3 14h18v4H3z M7 10v4m5-4v4m5-4v4',
  radial_decoupler: 'M4 3h4v18H4z M16 5h4v14h-4z M8 7l8 3m-8 7 8-3',
  chutes: 'M2 12a10 10 0 0 1 20 0l-4-1-3 1-3-1-3 1-3-1z M3 12l8 8h2l8-8 M8 12l4 8 4-8',
  shield: 'M2 8h20v3q-2 6-10 8Q4 17 2 11z M4 12q8 5 16 0',
};
const icon = type => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[type]}"/></svg>`;
const names = { 'sea-level': 'Core engine', vacuum: 'Vacuum engine', 'booster-cluster': 'Engine cluster',
  srb: 'Solid booster', radial_decoupler: 'Radial release', decoupler: 'Stack release', chutes: 'Parachutes' };
const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

export function chipPartKeys(group = []) {
  return new Set(group.map(part => part.key));
}

export function createStagingStack(root, edit, toggleLock, highlight = () => {}) {
  root.innerHTML = `<header><h2>Staging</h2><button data-op="add" title="Add empty stage" aria-label="Add empty stage">+<span class="mv-stage-label"> Stage</span></button></header>
    <div class="stage-scroll"></div>
    <button class="stage-lock" data-op="lock" title="Toggle stage lock (Alt+L)" aria-pressed="false">
      <i></i><span>Stage lock</span><kbd>Alt L</kbd></button>`;
  const scroll = root.querySelector('.stage-scroll');
  const lock = root.querySelector('.stage-lock');
  let rows, live, previous, dragged, wasFlying, budgetTime = -Infinity;
  let readouts = [], budgets = [];

  let hovered = null;
  function setHover(chip) {
    if (hovered === chip) return;
    hovered = chip;
    const card = chip?.closest('[data-stage]');
    const groups = card ? rows.find(row => row.index === Number(card.dataset.stage)).groups : live;
    highlight(chipPartKeys(chip ? groups[Number(chip.dataset.chip)] : []));
  }
  root.addEventListener('pointerover', event => setHover(event.target.closest('[data-chip]')));
  root.addEventListener('pointerout', event => setHover(root.contains(event.relatedTarget)
    ? event.relatedTarget.closest('[data-chip]') : null));
  function move(group, from, to) {
    if (group && Number.isInteger(to)) edit({ type: 'move', key: group[0].key, from, to });
  }
  root.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn || btn.disabled) return;
    if (event.detail > 0) btn.blur();
    const row = rows?.find(r => r.index === Number(btn.closest('[data-stage]')?.dataset.stage));
    switch (btn.dataset.op) {
      case 'lock': toggleLock(); break;
      case 'add': edit(touchStageEdit('addStage', rows)); scroll.scrollTop = 0; break;
      case 'delete': edit(touchStageEdit('cleanup', rows, rows.indexOf(row))); break;
      case 'move': {
        const chip = btn.closest('[data-chip]');
        const action = Number(btn.dataset.to) > row.index ? 'moveStageUp' : 'moveStageDown';
        const change = touchStageEdit(action, rows, rows.indexOf(row), Number(chip.dataset.chip));
        if (change) edit(change);
        break;
      }
    }
  });
  root.addEventListener('dragstart', event => {
    const chip = event.target.closest('[draggable="true"]');
    if (!chip) return;
    const from = Number(chip.closest('[data-stage]').dataset.stage);
    const group = rows.find(r => r.index === from).groups[Number(chip.dataset.chip)];
    dragged = { from, group };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', group[0].key);
  });
  const clearDrop = () => root.querySelector('.stage-drop')?.classList.remove('stage-drop');
  root.addEventListener('dragover', event => {
    const row = event.target.closest('[data-stage]');
    clearDrop();
    if (!dragged || !row || Number(row.dataset.stage) === dragged.from) return;
    event.preventDefault();
    row.classList.add('stage-drop');
  });
  root.addEventListener('drop', event => {
    const row = event.target.closest('[data-stage]');
    if (dragged && row) {
      event.preventDefault();
      move(dragged.group, dragged.from, Number(row.dataset.stage));
    }
    dragged = null;
    clearDrop();
  });
  root.addEventListener('dragend', () => { dragged = null; clearDrop(); });

  function chip(group, index, rowIndex, flying) {
    const part = group[0];
    const name = part.branch && part.type === 'engine' ? 'Side engine' : names[part.id] ?? part.name;
    const motor = ['engine', 'srb'].includes(part.type);
    const pending = rowIndex >= 0;
    const gauge = flying && (motor ? !pending : ['shield', 'chutes'].includes(part.type));
    const arrows = [['↑', rows[rowIndex - 1]], ['↓', rows[rowIndex + 1]]].map(([arrow, row]) =>
      `<button data-op="move" ${row ? 'data-to="' + row.index + '"' : 'disabled'} aria-label="Move ${name} ${arrow}">${arrow}</button>`).join('');
    return `<div class="stage-chip" data-chip="${index}" draggable="${pending}" title="${part.name}">
      ${icon(part.type)}<span class="chip-name">${name}</span>${group.length > 1 ? '<b>×' + group.length + '</b>' : ''}
      ${gauge ? (motor ? '<meter min="0" max="1" aria-label="Feed propellant"></meter>' : '<small></small>') : ''}
      ${pending ? '<span class="stage-arrows">' + arrows + '</span>' : ''}</div>`;
  }

  function draw(state, flying) {
    dragged = null;
    setHover(null);
    rows = stagingRows(state);
    live = flying ? operatingGroups(state) : [];
    const atBottom = !previous || scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 3;
    const top = scroll.scrollTop;
    scroll.innerHTML = rows.map(({ index, groups }, i) => `<section data-stage="${index}" class="stage-card ${i === rows.length - 1 ? 'next-stage' : ''}">
      <header><strong>S${index}</strong>${i === rows.length - 1 ? '<span class="stage-next">Next</span>' : ''}
        <output aria-label="Stage delta-v"></output>${groups.length ? '' : '<button data-op="delete" aria-label="Delete empty stage">×</button>'}</header>
      ${groups.map((g, j) => chip(g, j, i, flying)).join('') || '<span class="empty-stage">Empty</span>'}</section>`).join('')
      + (live.length ? '<section class="stage-live"><header>Active systems</header>' +
        live.map((g, j) => chip(g, j, -1, true)).join('') + '</section>' : '');
    budgets = [...scroll.querySelectorAll('output')];
    readouts = [];
    for (const el of scroll.querySelectorAll('.stage-chip')) {
      const output = el.querySelector('meter, small');
      if (!output) continue;
      const card = el.closest('[data-stage]');
      const groups = card ? rows.find(r => r.index === Number(card.dataset.stage)).groups : live;
      readouts.push([output, groups[Number(el.dataset.chip)]]);
    }
    scroll.scrollTop = atBottom ? scroll.scrollHeight : top;
  }

  function update(state, flying = false, predicted) {
    const changed = !previous || flying !== wasFlying || state.vehicle !== previous.vehicle ||
      state.actionIndex !== previous.actionIndex || state.stageAssignments !== previous.stageAssignments ||
      state.emptyStages !== previous.emptyStages || (flying && live.some(g => g.some(p =>
        (p.type === 'srb' || p.type === 'engine') && !state.ignited[p.key])));
    if (changed) draw(state, flying);
    const now = performance.now();
    if (changed || now - budgetTime > 500) {
      const estimates = predicted ?? burnBudget(state).actionDeltaV;
      budgets.forEach((el, i) => { setProperty(el, 'textContent', 'Δv ' + n.format(estimates[rows[i].index] ?? 0) + ' m/s'); });
      budgetTime = now;
    }
    for (const [output, group] of readouts) {
      const p = group[0];
      if (output.tagName === 'METER') {
        const { remaining, capacity } = feedGauge(state, group);
        setProperty(output, 'value', capacity ? remaining / capacity : 0);
        setProperty(output, 'title', n.format(remaining) + ' / ' + n.format(capacity) + ' kg');
      } else {
        const phase = state.chute.phase;
        const chute = phase === 'main' || phase === 'drogue' ? phase + ' deployed' : phase;
        const label = p.type === 'shield' ? (state.deployedShields[p.key] ? 'Deployed · ' : '') +
          n.format(state.ablator[p.section]) + ' kg' : chute;
        setProperty(output, 'title', p.type === 'shield' ? label + ' ablator' : label);
        setProperty(output, 'textContent', label);
      }
    }
    previous = state;
    wasFlying = flying;
  }
  return {
    update,
    clearHover: () => setHover(null),
    revealNext() { scroll.scrollTop = scroll.scrollHeight; },
    setLocked(value) {
      lock.setAttribute('aria-pressed', String(value));
      lock.querySelector('span').textContent = value ? 'Staging locked' : 'Stage lock';
    },
  };
}
