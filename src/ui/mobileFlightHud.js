import { mobilePanels, phoneLandscape } from './mobileLayout.js';
import { orbitalElements } from '../physics/orbit.js';
import { bodyGM } from '../physics/bodies.js';
import { length } from '../physics/vectors.js';
import { burnBudget } from '../rocket/budget.js';

const panels = [['info','ⓘ','Flight Info'],['staging','≣','Staging'],['orbits','◉','Orbits'],['missions','⚑','Missions'],['menu','≡','Menu']];
const menu = [['#open-vab','VAB'],['#map','Map View'],['#display-toggle','Graphics Tier'],['.mp-pill','Online / Multiplayer'],
  ['#dev-toggle','God Mode'],['#summary-vab','End Flight / Recover']];
const modes = [['stability','STB'],['prograde','PRO'],['retrograde','RET'],['radialOut','RAD+'],['normal','NML'],['target','TGT']];
const groups = ['Fuel','Velocity','Performance','Orbit','Auto-pilot / SAS'];
const button = (attr, label) => '<button type="button" '+attr+'>'+label+'</button>';
const go = (selector,label) => button('data-go="'+selector+'"',label);

export function createMobileFlightHud(root, controls, register) {
  const find = selector => root.querySelector(selector);
  const media = matchMedia(phoneLandscape), state = mobilePanels();
  root.insertAdjacentHTML('beforeend', `<nav class="mf mf-rail">${panels.map(([id,icon,label]) =>
    button('data-fly="'+id+'" aria-label="'+label+'" title="'+label+'"',icon)).join('')}</nav>
    <section class="mf mf-panel"><header><b></b>${button('data-close aria-label="Close panel"','×')}</header>
    <div data-page="info">${groups.map(name=>'<details open><summary>'+name.toUpperCase()+'</summary><output></output></details>').join('')}</div>
    <div data-page="menu">${menu.map(pair=>go(...pair)).join('')}</div>
    <div data-page="orbits"></div></section>
    <div class="mf mf-warp">WARP ${go('#warp-down','−')}<output></output>${go('#warp-up','+')}${go('#map','MAP')}</div>
    <button class="mf mf-tab" aria-expanded="false">▲ NAVBALL ▲</button>
    <div class="mf mf-locks">${modes.map(([mode,label])=>button('data-lock="'+mode+'"',label)).join('')}</div>
    <div class="mf mf-roll">${['Q','E'].map(key=>button('data-roll="'+key+'" aria-label="Roll '+key+'"',key)).join('')}</div>
    <output class="mf mf-status"></output>`);
  const preset = find('#orbit-preset');
  find('[data-page=info] details:last-child').insertAdjacentHTML('beforeend', go('#sas','Toggle SAS')+go('#rcs','RCS')+go('#dock-mode','Dock'));
  for (const option of preset.options) if (option.value) {
    const b = document.createElement('button');
    b.textContent = option.text; b.dataset.orbit = option.value; find('[data-page=orbits]').append(b);
  }
  find('[data-page=orbits]').insertAdjacentHTML('beforeend',go('#rendezvous','Rendezvous'));
  document.body.insertAdjacentHTML('beforeend','<button class="rotate-hint" aria-label="Dismiss rotation hint">Rotate phone horizontally for best view　×</button>');
  document.querySelector('.rotate-hint').onclick = e => { e.currentTarget.hidden = true; };
  function paint() {
    root.dataset.fly = state.panel;
    root.classList.toggle('mf-expanded',state.navball);
    find('.mf-tab').setAttribute('aria-expanded',state.navball);
    find('.mf-panel b').textContent = panels.find(([id])=>id===state.panel)?.[2].toUpperCase() ?? '';
    root.querySelectorAll('[data-fly]').forEach(b=>b.setAttribute('aria-expanded',b.dataset.fly===state.panel));
    root.querySelectorAll('[data-page]').forEach(p=>p.hidden=p.dataset.page!==state.panel);
  }
  const show = register('flightMobile', open => {
    if (!open && state.panel) state.toggle(state.panel);
    const missionsVisible = !find('.mission-drawer').hidden;
    if (media.matches && missionsVisible !== (state.panel === 'missions')) find('.mission-pill').click();
    paint();
  });
  root.addEventListener('click',e=>{
    if (!media.matches) return;
    const b=e.target.closest('button'); if (!b) return;
    if (b.dataset.fly) show(Boolean(state.toggle(b.dataset.fly)));
    else if (b.matches('[data-close], .mission-drawer [data-action=close]')) show(false);
    else if (b.matches('.mf-tab')) { state.toggleNavball(); paint(); }
    else if (b.dataset.go) {
      if (b.closest('[data-page=menu], [data-page=orbits]')) show(false);
      find(b.dataset.go).click();
    }
    else if (b.dataset.orbit) { preset.value=b.dataset.orbit; preset.dispatchEvent(new Event('change')); show(false); }
    else if (b.dataset.lock) find('[data-sas="'+b.dataset.lock+'"]').click();
  });
  const heldRoll = new Set();
  function clearRoll() {
    for (const key of heldRoll) controls.setTouchTranslation(key,false);
    heldRoll.clear();
  }
  for (const b of root.querySelectorAll('[data-roll]')) {
    const key = 'Key'+b.dataset.roll;
    const set = held => {
      if (held) heldRoll.add(key);
      else heldRoll.delete(key);
      controls.setTouchTranslation(key,held);
    };
    b.onpointerdown = e=>{ b.setPointerCapture(e.pointerId); set(true); };
    b.onlostpointercapture = b.onpointerup = b.onpointercancel = ()=>set(false);
  }
  function layout() {
    if (!media.matches && state.panel==='missions' && !find('.mission-drawer').hidden) find('.mission-pill').click();
    clearRoll(); state.reset(); show(false);
    find('#touch-cut').textContent=media.matches?'CUT':'0%'; root.classList.toggle('phone-flight',media.matches);
  }
  media.addEventListener('change',layout); layout();
  let next=0, nextBudget=0, stageDeltaV=0;
  return (s,now)=>{
    if (!media.matches) return;
    if (heldRoll.size && (s.eva || s.dockingMode || s.crashed || root.matches('.hud-hidden, :has(#freecam-pill:not([hidden]))'))) clearRoll();
    root.classList.toggle('mf-docking',s.dockingMode);
    if (now<next) return;
    next=now+150;
    const t=s.telemetry, stage=find('.next-stage strong')?.textContent ?? '';
    find('#touch-stage').textContent=s.stageLocked?'Locked':'STAGE '+stage;
    find('.mf-warp output').textContent=find('#warp-rate').textContent;
    const toast=find('.mission-log output'), strip=find('.mission-strip');
    find('.mf-status').textContent=[s.dominantBody.toUpperCase()+' · '+Math.round(t.altitude/1000)+' km', !toast.hidden?toast.textContent:!strip.hidden?strip.textContent:''].filter(Boolean).join(' · ');
    for (const b of root.querySelectorAll('[data-lock]')) {
      b.disabled = find('[data-sas="'+b.dataset.lock+'"]').disabled;
      b.setAttribute('aria-pressed',s.sas && b.dataset.lock===s.sasMode);
    }
    const dockButton = find('[data-go="#dock-mode"]');
    dockButton.hidden = !s.dockingModeAvailable;
    dockButton.setAttribute('aria-pressed',Boolean(s.dockingMode));
    if (state.panel!=='info') return;
    const g=bodyGM(s.dominantBody)/length(s.relative.position)**2*(s.cheats?.gravityMultiplier??1);
    const thrust=s.liquidThrust+s.solidThrust, orbit=orbitalElements(s);
    const apsis=p=>p?Math.round(p.altitude/1000)+' km · '+(p.eta==null?'—':Math.round(p.eta)+' s'):'—';
    if (now>=nextBudget) {
      const budget = burnBudget(s);
      stageDeltaV=budget.actionDeltaV[Math.max(0,s.actionIndex)] ?? 0;
      nextBudget=now+500;
    }
    const values=[Math.round(100*t.fuelRatio)+'% propellant',Math.round(t.surfaceSpeed)+' m/s surface',
      (thrust/1000).toFixed(1)+' kN · TWR '+(g?(thrust/s.wetMass/g).toFixed(2):'—')+'\nStage Δv '+Math.round(stageDeltaV)+' m/s\nGravity '+g.toFixed(2)+' m/s²',
      'Altitude '+Math.round(t.altitude)+' m\nAp '+apsis(orbit?.ap)+'\nPe '+apsis(orbit?.pe),s.sas?s.sasMode:'Off'];
    root.querySelectorAll('[data-page=info] output').forEach((el,i)=>el.textContent=values[i]);
  };
}
