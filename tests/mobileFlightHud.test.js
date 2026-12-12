import test from 'node:test';
import assert from 'node:assert/strict';
import { mobilePanels } from '../src/ui/mobileLayout.js';
import { createRightDrawers } from '../src/ui/rightDrawers.js';

test('flight starts clear and every pair of rail buttons replaces or dismisses the flyout', () => {
  const names = ['info','staging','orbits','missions','menu'];
  for (const first of names) for (const second of names) {
    const hud = mobilePanels();
    assert.equal(hud.panel,'');
    assert.equal(hud.toggle(first),first);
    assert.equal(hud.toggle(second),first === second ? '' : second);
  }
});

test('navball handle operates independently of the drawer and resets on layout changes', () => {
  const hud = mobilePanels();
  assert.equal(hud.navball,false);
  hud.toggle('staging');
  assert.equal(hud.toggleNavball(),true);
  assert.equal(hud.panel,'staging');
  assert.equal(hud.toggleNavball(),false);
  hud.toggleNavball();
  hud.reset();
  assert.equal(hud.navball,false);
  assert.equal(hud.panel,'');
});

test('phone flyout yields to multiplayer or graphics while desktop drawers stay independent', () => {
  for (const matches of [true,false]) {
    const open = new Set();
    const register = createRightDrawers({ matches, addEventListener() {} },()=>{});
    for (const name of ['flightMobile','settings','mp']) {
      register(name, visible => visible ? open.add(name) : open.delete(name))(true);
    }
    assert.deepEqual([...open],matches ? ['mp'] : ['flightMobile','settings','mp']);
  }
});

import { parseHTML } from 'linkedom';
import { readFileSync } from 'node:fs';
import { createMobileFlightHud } from '../src/ui/mobileFlightHud.js';
import { phoneLandscape } from '../src/ui/mobileLayout.js';

test('mounted phone rails toggle the live panels and release the desktop navball on resize', t => {
  const { document } = parseHTML(readFileSync('index.html','utf8'));
  const listeners = [];
  const media = { matches:true, addEventListener(_, fn) { listeners.push(fn); } };
  t.mock.method(globalThis,'fetch',()=>assert.fail('HUD initialization must be local'));
  t.after(()=>{ delete globalThis.document; delete globalThis.matchMedia; });
  globalThis.document = document;
  globalThis.matchMedia = query => { assert.equal(query,phoneLandscape); return media; };
  const root = document.querySelector('#flight-interface');
  root.insertAdjacentHTML('beforeend','<button class="mission-pill"></button><section class="mission-drawer" hidden></section>');
  const find = s => root.querySelector(s);
  const mission = find('.mission-drawer');
  find('.mission-pill').onclick = ()=>{ mission.hidden = !mission.hidden; };
  const ball = find('#navball'), parent = ball.parentNode;
  const update = createMobileFlightHud(root,{},createRightDrawers(media,()=>{}));
  const staging = document.querySelector('#staging-stack'), rail = find('.flight-rail');
  rail.append(staging);
  const snapshot = createSimulation('orbit').snapshot();
  const tick = () => update(snapshot,performance.now() + 500);
  tick();
  assert.equal(root.dataset.fly,'');
  for (const name of ['staging','info','orbits','missions','menu']) {
    find('[data-fly="'+name+'"]').click();
    assert.equal(root.dataset.fly,name);
    assert.equal(root.querySelectorAll('.mf-rail [aria-expanded=true]').length,1);
    assert.equal(mission.hidden,name !== 'missions');
    assert.equal(staging.parentNode,name === 'staging' ? find('[data-page=staging]') : rail);
    if (name === 'info') {
      const sections = [...find('[data-page=info]').querySelectorAll('details')];
      assert.deepEqual(sections.map(d=>d.querySelector('summary').textContent),
        ['FUEL','VELOCITY','PERFORMANCE','ORBIT','AUTO-PILOT']);
      sections[0].removeAttribute('open'); sections[2].setAttribute('open','');
      tick();
      assert.equal(sections[0].hasAttribute('open'),false);
      assert.equal(sections[2].hasAttribute('open'),true);
      assert.match(sections[2].querySelector('output').textContent,/Stage \u0394v/);
      assert.doesNotMatch(sections.map(d=>d.textContent).join(''),/NaN|Infinity/);
    }
  }
  find('[data-fly=menu]').click();
  assert.equal(root.dataset.fly,'');
  find('[data-pause]').click(); assert.equal(update.isPaused(),true);
  find('[data-pause]').click(); assert.equal(update.isPaused(),false);
  find('[data-pod]').click(); assert.equal(find('.mf-locks').hidden,false);
  find('[data-fly=staging]').click(); assert.equal(find('.mf-locks').hidden,true);
  const tab = find('.mf-tab');
  assert.equal(tab.getAttribute('aria-expanded'),'false');
  tab.click();
  assert.equal(tab.getAttribute('aria-expanded'),'true');
  media.matches = false;
  listeners.forEach(fn=>fn());
  assert.equal(root.classList.contains('phone-flight'),false);
  assert.equal(ball.hidden,false);
  assert.equal(ball.parentNode,parent);
  assert.equal(staging.parentNode,rail);
  assert.equal(tab.getAttribute('aria-expanded'),'false');
  find('[data-fly=staging]').click();
  assert.equal(root.dataset.fly,'');
});

import { bindFlightControls, controlMarkup } from '../src/ui/mobileFlightControls.js';
import { createSimulation } from '../src/physics/simulation.js';
import { infoValues, capsuleValues } from '../src/ui/mobileFlightTelemetry.js';

test('flight info and capsule follow the active body and handle zero gravity and empty supplies', () => {
  for (const preset of [false, 'lunar-orbit','mars-landing','neptune-orbit']) {
    const s = createSimulation(preset).snapshot();
    const info = Object.fromEntries(infoValues(s,1234).flat());
    assert.equal(info['Stage Δv'],'1,234 m/s');
    assert.equal(info.Body,s.dominantBody.toUpperCase());
    assert.match(info['Active stage'],/^\d+%$/);
    assert.ok(parseFloat(info.Gravity)>0);
    assert.ok(Number.isFinite(Number(info.TWR)));
    assert.doesNotMatch(JSON.stringify(info),/NaN|Infinity|undefined/);
    if (preset) for (const key of ['Periapsis','Apoapsis']) assert.match(info[key],/km| m|—/);
    const cap = capsuleValues(s);
    assert.match(cap.speed,/^(SRF|ORBIT|TGT) · [\d,]+ m\/s$/);
    assert.match(cap.altitude,preset && preset.includes('orbit') ? /^ASL/ : /^AGL/);
    s.cheats = { gravityMultiplier:0 };
    s.monopropellant.capacity = 0;
    const empty = Object.fromEntries(infoValues(s,0).flat());
    assert.equal(empty.TWR,'—');
    assert.equal(empty.Monoprop,'—');
  }
});

test('mobile docking mode replaces virtual joystick with discrete 6-DOF RCS buttons and preserves roll/desktop', t => {
  const win = new EventTarget();
  globalThis.window = win;
  t.after(() => { delete globalThis.window; });
  const { document, Event } = parseHTML('<main>' + controlMarkup + '</main>');
  const root = document.querySelector('main'), find = selector => root.querySelector(selector);
  const media = { matches: true }, throttles = [];
  let stages = 0;
  const pilot = bindFlightControls(root, { setThrottle: n => throttles.push(n), requestStage: () => stages++ }, media);
  assert.equal(find('.mf-stick'), null);
  const slider = find('input'), rcsPad = find('.mf-rcs');
  const qBtn = find('[data-side="1"]'), eBtn = find('[data-side="-1"]');
  const btn = label => [...root.querySelectorAll('.mf-rcs button')].find(b => b.textContent === label);
  const event = (el, type, id) => el.dispatchEvent(Object.assign(new Event(type), { pointerId: id, button: 0 }));
  const axes = () => { const a = { pitch: 0, yaw: 0, roll: 0 }; pilot.apply(a); return a; };
  const neutral = axes();
  const update = options => pilot.update({ throttle: 0, ...options });
  const input = n => { slider.value = String(n); event(slider, 'input'); };
  input(-5); input(42); input(110); find('[data-cap="0"]').click(); find('[data-cap="1"]').click();
  assert.deepEqual(throttles, [0, .42, 1, 0, 1]);
  find('.mf-stage').click(); find('.mf-stage').click();
  assert.equal(stages, 1);
  assert.equal(rcsPad.hidden, true);
  event(btn('UP'), 'pointerdown', 1);
  assert.deepEqual(axes(), neutral);
  event(qBtn, 'pointerdown', 2);
  assert.equal(axes().roll, 1);
  event(qBtn, 'pointercancel', 2);
  assert.deepEqual(axes(), neutral);
  event(eBtn, 'pointerdown', 3);
  assert.equal(axes().roll, -1);
  event(eBtn, 'lostpointercapture', 3);
  assert.deepEqual(axes(), neutral);
  update({ dockingMode: true });
  assert.equal(rcsPad.hidden, false);
  assert.equal(qBtn.textContent, 'Q');
  assert.equal(eBtn.textContent, 'E');
  const expected = {
    UP: { x: 0, y: 0, z: 1 }, DOWN: { x: 0, y: 0, z: -1 },
    LEFT: { x: -1, y: 0, z: 0 }, RIGHT: { x: 1, y: 0, z: 0 },
    FWD: { x: 0, y: 1, z: 0 }, BACK: { x: 0, y: -1, z: 0 },
  };
  for (const [label, vec] of Object.entries(expected)) {
    const b = btn(label);
    event(b, 'pointerdown', 10);
    assert.deepEqual(axes(), { ...neutral, translation: vec });
    event(b, 'pointerup', 10);
    assert.deepEqual(axes(), neutral);
  }
  event(btn('FWD'), 'pointerdown', 11);
  event(btn('LEFT'), 'pointerdown', 12);
  event(qBtn, 'pointerdown', 13);
  assert.deepEqual(axes(), { pitch: 0, yaw: 0, roll: 1, translation: { x: -1, y: 1, z: 0 } });
  event(btn('LEFT'), 'pointercancel', 12);
  assert.deepEqual(axes(), { pitch: 0, yaw: 0, roll: 1, translation: { x: 0, y: 1, z: 0 } });
  event(btn('FWD'), 'lostpointercapture', 11);
  event(qBtn, 'pointerup', 13);
  assert.deepEqual(axes(), neutral);
  event(btn('UP'), 'pointerdown', 14);
  win.dispatchEvent(new globalThis.Event('blur'));
  assert.deepEqual(axes(), neutral);
  event(btn('RIGHT'), 'pointerdown', 15);
  update({ dockingMode: false });
  assert.equal(rcsPad.hidden, true);
  assert.deepEqual(axes(), neutral);
  update({ dockingMode: true });
  event(btn('BACK'), 'pointerdown', 16);
  update({ eva: {} });
  assert.equal(root.classList.contains('mf-eva'), true);
  assert.deepEqual(axes(), neutral);
  input(10); assert.equal(throttles.length, 5);
  update({});
  assert.equal(root.classList.contains('mf-eva'), false);
  assert.deepEqual(axes(), neutral);
  media.matches = false;
  const desktop = { pitch: -.8, yaw: .1, roll: 1, translation: { x: 0, y: 1, z: 0 } };
  const before = structuredClone(desktop);
  input(10); event(btn('UP'), 'pointerdown', 17); pilot.apply(desktop);
  assert.deepEqual(desktop, before);
  media.matches = true;
  pilot.dispose(); input(10); event(btn('UP'), 'pointerdown', 18);
  assert.deepEqual(axes(), neutral);
  assert.equal(throttles.length, 5);
});
