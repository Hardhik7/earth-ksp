import { catalog } from '../rocket/catalog.js';
import { radialNames } from '../rocket/vabEditor.js';
import { autoStack } from '../vab/mobileActions.js';
import { designReadout, designStage } from './mobileDesign.js';
import { phoneLandscape, mobilePanels } from './mobileLayout.js';

const btn = (action, label, attrs = '') => `<button type="button" data-mobile="${action}" ${attrs}>${label}</button>`;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function createMobileVab(root, api) {
  const find = s => root.querySelector(s);
  root.insertAdjacentHTML('beforeend', `<div class="mv-strip mv">
    <div class="mv-readout"><small>Mass</small><output></output></div>
    <div class="mv-readout"><small>TWR</small><output></output></div>
    <div class="mv-readout"><small>Total Δv</small><output></output></div>
    ${btn('fit','⌖','aria-label="Fit rocket in view" title="Fit"')}${btn('presets','Presets')}
    ${btn('launch','Launch')}${btn('exit','Exit')}</div>
    <nav class="mv-tools mv">${btn('parts','Parts')}${btn('stages','Stages')}</nav>
    <div class="mv-actions mv" aria-live="polite"></div>`);
  const phone = matchMedia(phoneLandscape), panels = mobilePanels();
  const icon = (id, symbol, name) => btn(id,symbol,'aria-label="'+name+'" title="'+name+'"');
  root.insertAdjacentHTML('beforeend', `<nav class="mv-edge mv-left">
    ${icon('menu','≡','Menu')}${icon('edit','↖','Select / Edit part')}${icon('parts','＋','Add parts')}
    ${icon('properties','◇','Part properties')}${icon('stages','≣','Staging')}${icon('fit','⌖','Fit rocket')}</nav>
    <nav class="mv-edge mv-right">${icon('launch','▶','Launch')}${icon('design','ⓘ','Design info')}${icon('presets','▤','Presets')}</nav>
    <section class="mv-sheet"><header><b></b>${icon('close','×','Close panel')}</header>
    <div data-sheet="menu">${btn('exit','Exit VAB')}</div>
    <div data-sheet="edit">Tap a part to select it. ${btn('move','Move selected part')}</div>
    <div data-sheet="properties"></div><div data-sheet="design"></div></section>`);
  let estimates, selection, stage = 0;
  const media = matchMedia('(pointer: coarse), (max-width: 960px), (max-height: 520px)');
  const select = find('.launch-site-select'), home = select.parentElement;
  const com = find('.vab-com'), check = find('#vab-check');
  const launch = check.parentElement, hangar = com.parentElement;
  const settings = document.createElement('div');
  settings.className = 'mobile-settings mv';
  find('.vab-presets').prepend(settings);
  let active = true;
  function open(name = '') {
    root.dataset.drawer = name;
    if (!name) panels.reset();
    find('.mv-sheet b').textContent = ({ stages:'Staging', parts:'Add parts', design:'Design info', edit:'Edit part', properties:'Part properties' })[name] ?? name;
    root.querySelectorAll('[data-sheet]').forEach(p => p.hidden = p.dataset.sheet !== name);
    root.querySelectorAll('.mv-edge button,.mv-tools button').forEach(b => b.setAttribute('aria-expanded', b.dataset.mobile === name));
  }
  function layout() {
    open();
    root.classList.toggle('phone-vab',phone.matches);
    root.classList.toggle('mobile-vab', media.matches);
    if (media.matches) settings.append(select, com, check);
    else {
      home.prepend(select);
      hangar.append(com);
      launch.prepend(check);
    }
    if (selection) actions(selection);
    api.input(active ? media.matches ? 'mobile' : 'desktop' : null);
  }
  phone.addEventListener('change', layout);
  media.addEventListener('change', layout);
  function statsStrip(stats, problem) {
    const values = [compact.format(stats.mass) + ' kg', stats.twr.toFixed(2), compact.format(stats.totalDeltaV) + ' m/s'];
    find('.mv-strip').querySelectorAll('output').forEach((output, i) => { output.textContent = values[i]; });
    root.querySelectorAll('[data-mobile=launch]').forEach(b => b.disabled = Boolean(problem));
    estimates = stats; stage = designStage(stats, stage).index;
    find('[data-sheet=design]').innerHTML = designReadout(stats,stage);
  }
  function actions(current) {
    selection = current;
    const { held, pickedKey, mount, protectedRoot, key, part, symmetry } = current;
    const bar = find('.mv-actions');
    const spec = held && catalog[held.id] || part;
    find('[data-sheet=properties]').innerHTML = spec ? '<strong>'+spec.name+'</strong><p>'+Math.round(spec.dryMass)+' kg dry</p>'+
      (spec.thrust ? Math.round(spec.thrust/1000)+' kN' : '')+' '+(spec.capacity ? spec.capacity+' kg fuel' : '')+
      (mount || held?.radial ? btn('symmetry','Symmetry '+(held ? symmetry : mount.symmetry)+'×') : '') : 'Select a part';
    find('[data-sheet=edit] button').disabled = !pickedKey || protectedRoot;
    if (phone.matches && (held || pickedKey)) {
      bar.innerHTML = icon('autoStack','⇧','Auto-Stack')+icon('symmetry','✣','Symmetry')+
        (held ? icon('cancel','×','Cancel placement') : icon('delete','⌫','Delete'));
      bar.children[0].disabled = !held || !autoStack(held,key);
      bar.children[1].disabled = !(held ? held.radial : mount);
      bar.children[2].disabled = !held && protectedRoot;
    } else if (held) {
      const name = radialNames[held.id] ?? catalog[held.id].name;
      bar.innerHTML = '<span>Tap a glowing node to attach ' + name + '</span>' +
        btn('autoStack', 'Auto-Stack', autoStack(held, key) ? '' : 'disabled') + btn('cancel', 'Cancel');
    } else if (pickedKey) {
      bar.innerHTML = btn('move', 'Move', protectedRoot ? 'disabled' : '') +
        (mount ? btn('symmetry', 'Symmetry ' + mount.symmetry + '×') : '') + btn('delete', 'Delete', protectedRoot ? 'disabled' : '');
    } else bar.replaceChildren();
  }
  root.addEventListener('click', e => {
    if (!media.matches) return;
    if (e.target.closest('[data-action="hold"], [data-action="preset"]')) open();
    const control = e.target.closest('[data-mobile]');
    if (!control || control.disabled) return;
    const { mobile } = control.dataset;
    if (['parts','stages','presets','menu','edit','properties','design'].includes(mobile)) return open(panels.toggle(mobile));
    if (mobile === 'close') return open();
    if (mobile === 'prev' || mobile === 'next') {
      stage = designStage(estimates,stage + (mobile === 'prev' ? -1 : 1)).index;
      find('[data-sheet=design]').innerHTML = designReadout(estimates,stage);
      return;
    }
    if (mobile === 'move') open();
    api.command(mobile);
  });
  layout();
  return { statsStrip, actions, active(value) { active = value; layout(); } };
}
