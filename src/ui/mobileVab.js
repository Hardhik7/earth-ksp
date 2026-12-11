import { catalog } from '../rocket/catalog.js';
import { radialNames } from '../rocket/vabEditor.js';
import { autoStack } from '../vab/mobileActions.js';
import './mobileVab.css';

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
  const media = matchMedia('(pointer: coarse), (max-width: 960px), (max-height: 520px)');
  const select = find('.launch-site-select'), home = select.parentElement;
  const com = find('.vab-com'), check = find('#vab-check');
  const launch = check.parentElement, hangar = com.parentElement;
  const settings = document.createElement('div');
  settings.className = 'mobile-settings mv';
  find('.vab-presets').prepend(settings);
  let drawer = '', active = true;
  function open(name = '') {
    drawer = name;
    root.dataset.drawer = name;
    for (const key of ['parts', 'presets', 'stages']) {
      find('[data-mobile="' + key + '"]').setAttribute('aria-expanded', String(name === key));
    }
  }
  function layout() {
    open();
    root.classList.toggle('mobile-vab', media.matches);
    if (media.matches) settings.append(select, com, check);
    else {
      home.prepend(select);
      hangar.append(com);
      launch.prepend(check);
    }
    api.input(active ? media.matches ? 'mobile' : 'desktop' : null);
  }
  media.addEventListener('change', layout);
  function statsStrip(stats, problem) {
    const values = [compact.format(stats.mass) + ' kg', stats.twr.toFixed(2), compact.format(stats.totalDeltaV) + ' m/s'];
    find('.mv-strip').querySelectorAll('output').forEach((output, i) => { output.textContent = values[i]; });
    find('[data-mobile="launch"]').disabled = Boolean(problem);
  }
  function actions({ held, pickedKey, mount, protectedRoot, key }) {
    const bar = find('.mv-actions');
    if (held) {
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
    if (['parts', 'stages', 'presets'].includes(mobile)) return open(drawer === mobile ? '' : mobile);
    api.command(mobile);
  });
  layout();
  return { statsStrip, actions, active(value) { active = value; layout(); } };
}
