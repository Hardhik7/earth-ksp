import { mobilePanels, phoneLandscape } from './mobileLayout.js';
import { setProperty } from './dom.js';
import { burnBudget } from '../rocket/budget.js';
import { bindFlightControls, controlMarkup } from './mobileFlightControls.js';
import { capsuleValues, infoValues } from './mobileFlightTelemetry.js';

const panels = [['info','ⓘ','Flight Info'],['staging','≣','Staging'],['orbits','◉','Orbits'],['missions','⚑','Missions'],['menu','≡','Menu']];
const menu = [['#display-toggle','Graphics Tier'],['.mp-pill','Online / Multiplayer'],['#dev-toggle','God Mode'],
  ['#dock-mode','Docking Mode'],['#display-perf','Perf HUD (F3)'],['#open-vab','End Flight / VAB'],
  ['#station-toggle','Spawn Target Station'],['#rcs','RCS'],['#leg-control','Landing legs'],
  ['#chute-control','Arm chutes'],['#audio-toggle','Flight audio'],['#pad','Launchpad']];
const modes = [['stability','STB'],['prograde','PRO'],['retrograde','RET'],['radialOut','RAD+'],['normal','NML'],['target','TGT']];
const groups = ['Fuel','Velocity','Performance','Orbit','Auto-pilot'];
const button = (attr, label) => '<button type="button" '+attr+'>'+label+'</button>';
const go = (selector,label) => button('data-go="'+selector+'"',label);

export function createMobileFlightHud(root, controls, register, actions = {}) {
  const find = selector => root.querySelector(selector);
  const media = matchMedia(phoneLandscape), state = mobilePanels();
  const shell = document.createElement('div');
  shell.className = 'mf-shell';
  shell.innerHTML = `<div class="mf-top"><div>${button('data-fly="menu" aria-label="Menu"','≡')}${go('#map','Map')}
    ${go('[data-action=enter]','EVA')}${go('#open-vab','VAB / Recover')}</div><small></small></div>
    <output class="mf-aim"></output>
    <output class="mf-toast" aria-live="polite"></output>
    <div class="mf-warp"><small>MET <output></output></small>${go('#warp-down','−')}<b>1×</b>${go('#warp-up','+')}
      ${button('data-pause aria-pressed="false"','Pause')}</div>
    <nav class="mf-rail">${panels.map(([id,icon,label]) =>
      button('data-fly="'+id+'" aria-label="'+label+'" title="'+label+'"',icon)).join('')}
      ${button('data-sphere aria-label="Show Navsphere" aria-pressed="true" title="Show Navsphere"','&#9678;')}
      ${button('data-pod aria-label="Attitude locks" aria-expanded="false"','SAS')}</nav>
    <div class="mf-locks" hidden>${modes.map(([mode,label])=>button('data-lock="'+mode+'"',label)).join('')}</div>
    <section class="mf-panel"><header><b></b>${button('data-close aria-label="Close panel"','×')}</header>
      <div data-page="info">${groups.map((name,i)=>'<details '+(i===0?'open':'')+'><summary>'+name.toUpperCase()+'</summary><output></output></details>').join('')}</div>
      <div data-page="menu">${menu.map(pair=>go(...pair)).join('')}</div>
      <div data-page="staging"></div><div data-page="orbits"></div></section>
    <div class="mf-capsule">${go('#nav-readout','SRF · 0 m/s')}
      <div class="mf-gauges">${['Throttle','Fuel'].map(label=>'<label>'+label+' <span>0%</span><progress max="100" value="0"></progress></label>').join('')}</div>
      <output></output><button class="mf-tab" aria-expanded="false">▲ NAVBALL ▲</button></div>${controlMarkup}`;
  root.append(shell);
  const pilot = bindFlightControls(root, controls, media, actions);
  const sphereToggle = find('[data-sphere]'), pill = find('.mf-aim');
  const navSphere = {
    mobile: () => media.matches,
    hidden: () => sphereToggle.getAttribute('aria-pressed') !== 'true',
    readout(aim) {
      pill.classList.toggle('visible', Boolean(aim));
      if (!aim) return;
      const degrees = rad => Math.round(rad * 180 / Math.PI);
      const heading = String(degrees(aim.headingRad) % 360).padStart(3,'0'), pitch = degrees(aim.pitchRad);
      pill.textContent = 'HDG ' + heading + '\u00b0 \u00b7 PIT ' + (pitch >= 0 ? '+' : '') + pitch + '\u00b0';
      pill.classList.toggle('snapped', Boolean(aim.snapped));
    },
  };
  const preset = find('#orbit-preset'), pod = find('.mf-locks');
  const autopilot = find('[data-page=info] details:last-child');
  autopilot.insertAdjacentHTML('beforeend',go('#sas','Toggle SAS'));
  for (const original of root.querySelectorAll('#sas-grid [data-sas]')) {
    const lock = document.createElement('button');
    lock.dataset.lock = original.dataset.sas;
    lock.textContent = original.querySelector('span:last-child').textContent;
    autopilot.append(lock);
  }
  for (const option of preset.options) if (option.value) {
    const b = document.createElement('button');
    b.textContent = option.text; b.dataset.orbit = option.value; find('[data-page=orbits]').append(b);
  }
  find('[data-page=orbits]').insertAdjacentHTML('beforeend',go('#rendezvous','Rendezvous'));
  const hint = document.createElement('button');
  hint.className = 'rotate-hint';
  hint.textContent = 'Rotate phone horizontally for best view　×';
  root.append(hint);
  hint.onclick = () => { hint.hidden = true; };
  let paused = false, next = 0, nextBudget = 0, stageDeltaV = 0;
  const borrowed = new Map();
  function mount(selector, page) {
    const el = find(selector), slot = find('[data-page='+page+']');
    if (!el || state.panel !== page) return;
    const marker = document.createComment('flight control');
    el.before(marker); borrowed.set(el, marker); slot.append(el);
  }
  function setPod(open) {
    pod.hidden = !open;
    find('[data-pod]').setAttribute('aria-expanded',open);
  }
  function paint() {
    for (const [el,marker] of borrowed) {
      if (el.closest('[data-page]')) marker.replaceWith(el);
      else marker.remove();
    }
    borrowed.clear();
    mount('#staging-stack','staging'); mount('#flight-launch-site','menu');
    mount('#transfer','orbits'); mount('#map-focus','orbits'); mount('#ca-data','orbits');
    mount('.dock-panel','info'); mount('#node-editor','orbits'); mount('#burn-hud','orbits');
    root.dataset.fly = state.panel;
    root.classList.toggle('mf-expanded',state.navball);
    find('.mf-tab').setAttribute('aria-expanded',state.navball);
    find('.mf-panel b').textContent = panels.find(([id])=>id===state.panel)?.[2].toUpperCase() ?? '';
    shell.querySelectorAll('[data-fly]').forEach(b=>b.setAttribute('aria-expanded',b.dataset.fly===state.panel));
    shell.querySelectorAll('[data-page]').forEach(p=>p.hidden=p.dataset.page!==state.panel);
    next = 0;
  }
  const showPod = register('mobileSas', setPod);
  const show = register('flightMobile', open => {
    if (!open && state.panel) state.toggle(state.panel);
    const missionsVisible = !find('.mission-drawer').hidden;
    if (media.matches && missionsVisible !== (state.panel === 'missions')) find('.mission-pill').click();
    paint();
  });
  function click(e) {
    if (!media.matches) return;
    const b=e.target.closest('button'); if (!b) return;
    if (b === sphereToggle) sphereToggle.setAttribute('aria-pressed', String(navSphere.hidden()));
    else if (b.dataset.fly) show(Boolean(state.toggle(b.dataset.fly)));
    else if (b.matches('[data-close], .mission-drawer [data-action=close]')) show(false);
    else if (b.matches('.mf-tab')) {
      state.toggleNavball(); root.classList.toggle('mf-expanded',state.navball);
      b.setAttribute('aria-expanded',state.navball);
    } else if (b.hasAttribute('data-pod')) {
      showPod(pod.hidden);
    } else if (b.hasAttribute('data-pause')) {
      paused = !paused; next = 0;
    } else if (b.dataset.go) {
      const target = find(b.dataset.go);
      if (b.closest('[data-page=menu], [data-page=orbits]')) show(false);
      target?.click();
    } else if (b.dataset.orbit) {
      preset.value=b.dataset.orbit; preset.dispatchEvent(new Event('change')); show(false);
    } else if (b.dataset.lock) find('[data-sas="'+b.dataset.lock+'"]').click();
  }
  function reset() {
    if (state.panel==='missions' && !find('.mission-drawer').hidden) find('.mission-pill').click();
    pilot.clear(); paused = false; state.reset(); showPod(false); show(false);
    root.classList.toggle('phone-flight',media.matches);
  }
  root.addEventListener('click',click);
  media.addEventListener('change',reset); reset();
  function update(s,now) {
    if (!media.matches) return;
    pilot.update(s);
    if (s.eva && (state.panel === 'staging' || !pod.hidden)) { show(false); showPod(false); }
    if (now < next) return;
    next = now + 125;
    const cap = capsuleValues(s);
    find('.mf-capsule [data-go]').textContent = cap.speed;
    find('.mf-capsule output').textContent = cap.altitude;
    find('.mf-gauges').querySelectorAll('label').forEach((label,i)=>{
      const value = i ? cap.fuel : cap.throttle;
      setProperty(label.querySelector('span'),'textContent',value+'%');
      setProperty(label.querySelector('progress'),'value',value);
    });
    find('.mf-warp output').textContent = find('#mission-time').textContent;
    find('.mf-warp b').textContent = find('#warp-rate').textContent;
    const pause = find('[data-pause]');
    pause.disabled = Boolean(actions.online?.());
    if (pause.disabled) paused = false;
    pause.textContent = paused ? 'Resume' : 'Pause'; pause.setAttribute('aria-pressed',paused);
    find('.mf-top small').textContent = find('.mission-strip')?.dataset.objective ?? '';
    const toast = find('.mission-log output');
    find('.mf-toast').textContent = toast && !toast.hidden ? toast.textContent : '';
    find('.mf-top [data-go*=enter]').hidden = !find('.eva-console') || find('.eva-console').hidden || !!s.eva;
    for (const b of shell.querySelectorAll('[data-lock]')) {
      b.disabled = find('[data-sas="'+b.dataset.lock+'"]').disabled;
      b.setAttribute('aria-pressed',s.sas && b.dataset.lock===s.sasMode);
    }
    const dock = find('[data-go="#dock-mode"]');
    dock.disabled = !s.dockingModeAvailable; dock.setAttribute('aria-pressed',Boolean(s.dockingMode));
    if (state.panel !== 'info') return;
    if (now >= nextBudget) {
      stageDeltaV = burnBudget(s).actionDeltaV[Math.max(0,s.actionIndex)] ?? 0;
      nextBudget = now + 500;
    }
    const values = infoValues(s,stageDeltaV);
    find('[data-page=info]').querySelectorAll('details > output').forEach((el,i)=>{
      el.textContent = values[i].map(([label,value])=>label+'　'+value).join('\n');
    });
  }
  return Object.assign(update, {
    navSphere, applyAxes: pilot.apply, reset,
    isPaused: () => media.matches && paused && !actions.online?.(),
    dispose() {
      reset(); pilot.dispose(); root.removeEventListener('click',click);
      media.removeEventListener?.('change',reset); root.classList.remove('phone-flight'); shell.remove(); hint.remove();
    },
  });
}
