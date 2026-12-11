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
  createMobileFlightHud(root,{},createRightDrawers(media,()=>{}));
  assert.equal(root.dataset.fly,'');
  for (const name of ['staging','info','orbits','missions','menu']) {
    find('[data-fly="'+name+'"]').click();
    assert.equal(root.dataset.fly,name);
    assert.equal(root.querySelectorAll('.mf-rail [aria-expanded=true]').length,1);
    assert.equal(mission.hidden,name !== 'missions');
  }
  find('[data-fly=menu]').click();
  assert.equal(root.dataset.fly,'');
  const tab = find('.mf-tab');
  assert.equal(tab.getAttribute('aria-expanded'),'false');
  tab.click();
  assert.equal(tab.getAttribute('aria-expanded'),'true');
  media.matches = false;
  listeners.forEach(fn=>fn());
  assert.equal(root.classList.contains('phone-flight'),false);
  assert.equal(ball.hidden,false);
  assert.equal(ball.parentNode,parent);
  assert.equal(tab.getAttribute('aria-expanded'),'false');
  find('[data-fly=staging]').click();
  assert.equal(root.dataset.fly,'');
});
