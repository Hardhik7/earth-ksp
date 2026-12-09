import { catalog, partGroups } from '../rocket/catalog.js';
import { isRadialHost, mountKind, radialNames } from '../rocket/vabEditor.js';

const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const number = n => formatter.format(n);
export const button = (action, label, content, attrs = '') =>
  `<button type="button" data-action="${action}" aria-label="${label}" ${attrs}>${content}</button>`;
const pressed = value => `aria-pressed="${value}"`;
const icon = type => `<span class="part-icon ${type}" aria-hidden="true"></span>`;
const pair = (action, values, current, label, attr = '') => `<span class="vab-pair" role="group" aria-label="${label}" data-label="${label}">` +
  values.map(([value, text]) => button(action, label + ' ' + text, text,
    `data-value="${value}" ${pressed(current === value)} ${attr}`)).join('') + '</span>';
const counts = [[2, '2×'], [4, '4×']];
const feed = (action, on, attr = '') => button(action, 'Fuel crossfeed', 'Fuel crossfeed ' + (on ? 'on' : 'off'),
  `class="vab-feed" ${pressed(on)} ${attr}`);

function description(part) {
  if (part.type === 'tank') return number(part.capacity / 1000) + ' t propellant';
  if (part.type === 'engine') return number(part.thrust / 1000) + ' kN · ' + part.isp + ' s Isp';
  if (part.type === 'shield') return part.ablator + ' kg ablator';
  if (part.type === 'chutes') return 'Drogue and main canopy';
  return number(part.dryMass) + ' kg dry';
}

export function palette(editor, { category, side, symmetry, crossfeed }, held) {
  const [label, ids] = partGroups[category];
  const hasMount = ids.includes('radial_decoupler');
  const items = [...ids];
  if (hasMount) items.push('liquid');
  const host = isRadialHost(editor.selected);
  const controls = [];
  if (held ? !held.radial && !held.moving : items.some(id => !radialNames[id])) controls.push(pair('side', [['above', 'Above'], ['below', 'Below']], side, 'Insert'));
  if (held?.radial || items.some(id => radialNames[id])) controls.push(pair('symmetry', counts, symmetry, 'Symmetry'));
  if (hasMount || held?.id === 'liquid') controls.push(feed('feed', crossfeed));
  if (held && !held.moving) controls.push(button('place-selected', 'Place at sidebar selection',
    held.radial ? 'Attach to selected' : 'Insert ' + side, held.radial && !host ? 'disabled' : ''));
  const cards = items.map(id => {
    const radial = Boolean(radialNames[id]);
    const part = catalog[id];
    const name = radial ? radialNames[id] : part.name;
    const detail = id === 'liquid' ? 'Radial decoupler · nose, tank, sea-level engine'
      : id === 'srb' ? 'Radial decoupler · solid motor'
      : radial ? 'Standalone radial set' : description(part);
    return button('hold', 'Pick up ' + name,
      icon(part?.type ?? 'booster') + `<span><strong>${name}</strong><small>${detail}</small></span><b aria-hidden="true">+</b>`,
      `data-id="${id}" ${pressed(held?.id === id)}`);
  }).join('');
  return {
    tabs: partGroups.map(([name], i) => button('tab', name, name, `data-index="${i}" ${pressed(label === name)}`)).join(''),
    options: controls.join(''),
    hint: held ? (radialNames[held.id] ?? catalog[held.id].name) + (held.radial ? ' · Click a body surface · X symmetry · Esc cancel' : ' · Click a green joint · Esc cancel')
      : editor.selected ? 'Selected · ' + catalog[editor.selected.id].name : 'Choose a part to start the core.',
    cards,
  };
}

function radialRow(mount, index, selected, active) {
  const kind = mountKind(mount);
  const attr = `data-index="${index}"`;
  const title = radialNames[kind];
  const tools = selected ? `<div class="vab-mount-tools">
    ${pair('mount-symmetry', counts, mount.symmetry, title + ' symmetry', attr)}
    ${kind === 'liquid' ? feed('mount-feed', Boolean(mount.crossfeed), attr) : ''}
    ${button('unmount', 'Remove ' + title, 'Remove', attr)}</div>` : '';
  return `<div class="vab-mount">${button('select-mount', 'Select ' + title, mount.symmetry + '× ' + title, attr + ' ' + pressed(active))}${tools}</div>`;
}

export function stackRows(editor, selectedMount) {
  const { core, radial } = editor.craft;
  if (!core.length) return '<p class="vab-empty">The core is empty. Insert a part from the catalog.</p>';
  return core.map((spec, i) => {
    const part = catalog[spec.id], selected = spec === editor.selected;
    const stage = spec.section;
    const heading = core[i + 1]?.section !== stage ? `<h3>Stage ${stage + 1}</h3>` : '';
    const row = button('select', 'Select ' + part.name, icon(part.type) + part.name,
      `class="vab-core-part" data-key="${spec.key}" ${pressed(selected)}`);
    const mounts = radial.map((m, j) => m.parent === spec.key ? radialRow(m, j, selected, j === selectedMount) : '').join('');
    return heading + `<article class="vab-node${selected ? ' selected' : ''}">${row}${mounts}</article>`;
  }).reverse().join('');
}
