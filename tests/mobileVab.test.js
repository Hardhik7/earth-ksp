import test from 'node:test';
import assert from 'node:assert/strict';
import { createVabEditor } from '../src/rocket/vabEditor.js';
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { createViewport } from '../src/vab/viewport.js';
import { craftModel } from '../src/vab/model.js';
import { presets } from '../src/rocket/presets.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { engineering } from '../src/rocket/vehicle.js';
import { stagingRows } from '../src/rocket/stagePlan.js';
import { startPlacement } from '../src/vab/placement.js';
import { autoStack, touchStageEdit } from '../src/vab/mobileActions.js';
import { createGestureReducer, bindVabTouch } from '../src/render/vabTouch.js';

const vehicle = editor => compileCraft(editor.craft);
const rows = editor => stagingRows({ vehicle: vehicle(editor), activeStage: 0, actionIndex: -1,
  emptyStages: editor.craft.emptyStages });

test('tap attach and Auto-Stack commit through the editor and deleting the mount restores the craft', () => {
  for (const automatic of [true, false]) {
    const editor = createVabEditor(presets[0]);
    const original = engineering(vehicle(editor)), originalRows = rows(editor);
    const held = startPlacement(editor, vehicle(editor), 'srb');
    held.commit(automatic ? autoStack(held, 'hopper') : { parent: 'hopper', angle: 0.7 }, { symmetry: 1 });
    for (const symmetry of [1, 2, 4]) {
      editor.setSymmetry(0, symmetry);
      const built = vehicle(editor), stats = engineering(built);
      assert.equal(built[0].nodes.filter(p => p.type === 'srb').length, symmetry);
      assert.equal(stats.mass, original.mass + symmetry * 17200);
      assert.ok(Number.isFinite(stats.twr) && stats.twr > original.twr);
      assert.ok(Number.isFinite(stats.totalDeltaV) && stats.totalDeltaV !== original.totalDeltaV);
      assert.ok(rows(editor).some(row => row.groups.some(g => g[0].type === 'radial_decoupler' && g.length === symmetry)));
    }
    startPlacement(editor, vehicle(editor), null, { moving: true, index: 0 }).discard();
    assert.deepEqual(engineering(vehicle(editor)), original);
    assert.deepEqual(rows(editor), originalRows);
  }
});

test('a tap on the projected radial marker commits to the highlighted host', () => {
  const editor = createVabEditor(presets[0]), built = vehicle(editor);
  const model = craftModel(built), scene = new Scene();
  scene.add(model.group);
  const camera = new PerspectiveCamera(40, 667 / 320, 0.1, 300);
  camera.position.set(0, 4, 18);
  const center = new Vector3(0, 4, 0);
  camera.lookAt(center);
  const canvas = { ownerDocument: { createElement: () => ({ style: {} }) }, parentElement: { append() {} } };
  const held = startPlacement(editor, built, 'srb'), options = { symmetry: 1 };
  const view = createViewport({ camera, scene, canvas, center, actions: { drop: target => held.commit(target, options) } });
  view.setModel(model, built);
  view.touchNodes(true);
  view.configure(held, options);
  view.refresh(667, 320);
  const host = built[0].nodes.find(p => p.key === 'hopper');
  const screen = new Vector3(0, host.y, 0).project(camera);
  view.point({ x: (1 + screen.x) * 667 / 2, y: (1 - screen.y) * 160 });
  view.refresh(667, 320);
  view.click();
  assert.equal(editor.craft.radial[0].parent, host.key);
  view.configure(null);
  model.dispose();
});

test('stack auto-placement and subassembly moves retain their order and support cancellation', () => {
  const editor = createVabEditor(presets[0]);
  const held = startPlacement(editor, vehicle(editor), 'kerolox-small');
  held.commit(autoStack(held, 'hopper'), {});
  assert.equal(editor.craft.core[2].key, editor.selected.key);
  const moving = { assembly: true, moving: true };
  editor.select('hopper');
  const pickup = startPlacement(editor, vehicle(editor), null, moving);
  const keys = editor.craft.core.map(p => p.key);
  assert.equal(pickup.base[0].nodes.length, 2);
  assert.deepEqual(editor.craft.core.map(p => p.key), keys);
  pickup.commit({ index: 1 }, {});
  assert.deepEqual(editor.craft.core.map(p => p.key), [keys[2], keys[0], keys[1], keys[3]]);
  startPlacement(editor, vehicle(editor), null, moving).discard();
  assert.deepEqual(editor.craft.core.map(p => p.key), [keys[3]]);
  assert.ok(Number.isFinite(engineering(vehicle(editor)).totalDeltaV));
});

test('stage arrows move the whole symmetry set and empty stage cleanup keeps assignments valid', () => {
  const editor = createVabEditor(presets[2]);
  const before = rows(editor);
  function edit(action, row, group) {
    assert.ok(editor.editStages(touchStageEdit(action, rows(editor), row, group)));
    const plan = rows(editor);
    const keys = plan.flatMap(r => r.groups.flat().map(p => p.key));
    assert.equal(new Set(keys).size, keys.length);
    for (const r of plan) for (const p of r.groups.flat()) assert.equal(p.stageIndex, r.index);
  }
  edit('addStage');
  const stage = rows(editor).findIndex(r => r.groups.some(g => g[0].type === 'srb'));
  const group = rows(editor)[stage].groups.findIndex(g => g[0].type === 'srb');
  edit('moveStageUp', stage, group);
  const moved = rows(editor)[stage - 1].groups.findIndex(g => g[0].type === 'srb');
  assert.equal(rows(editor)[stage - 1].groups[moved].length, 2);
  edit('moveStageDown', stage - 1, moved);
  edit('cleanup', 0);
  assert.deepEqual(rows(editor), before);
});

const camera = () => ({ azimuth: 0, elevation: 0, distance: 20, minDistance: 2, maxDistance: 40,
  y: 5, bottom: 0, top: 10, unitsPerPixel: 0.1 });

test('tap slop, sustained orbit, pinch limits, vertical pan and pointer cancellation', () => {
  const c = camera(), g = createGestureReducer();
  const send = (type, id, x, y) => g.event(type, id, x, y, c);
  send('pointerdown', 1, 0, 0);
  send('pointermove', 1, 7, 0);
  assert.equal(c.azimuth, 0);
  assert.ok(send('pointerup', 1, 7, 0));
  send('pointerdown', 1, 0, 0);
  send('pointermove', 1, 8, 5);
  assert.ok(c.azimuth < 0 && c.elevation > 0);
  assert.ok(!send('pointerup', 1, 0, 0));
  send('pointerdown', 1, 0, 0);
  send('pointerdown', 2, 20, 0);
  send('pointermove', 2, 2000, 0);
  assert.equal(c.distance, 2);
  send('pointermove', 2, 0, 0);
  assert.equal(c.distance, 40);
  send('pointermove', 1, 0, 200);
  send('pointermove', 2, 0, 200);
  assert.equal(c.y, 10);
  const initialDistance = c.distance;
  send('pointermove', 1, -20, 200);
  send('pointermove', 2, 20, 200);
  const distance = c.distance;
  send('pointermove', 1, -20, -200);
  send('pointermove', 2, 20, -200);
  assert.equal(c.y, 0);
  assert.ok(distance < initialDistance);
  assert.ok(Object.values(c).every(Number.isFinite));
  assert.ok(!send('pointercancel', 1));
  assert.ok(!send('pointerup', 2, 0, 200));
  assert.equal(g.count, 0);
});

test('disposing the canvas binding releases capture and prevents subsequent callbacks', () => {
  const canvas = new EventTarget(), captures = new Set();
  canvas.setPointerCapture = id => captures.add(id);
  canvas.hasPointerCapture = id => captures.has(id);
  canvas.releasePointerCapture = id => captures.delete(id);
  let calls = 0;
  const dispose = bindVabTouch(canvas, camera, () => calls++, () => assert.fail());
  const down = Object.assign(new Event('pointerdown'), { pointerId: 2, clientX: 10, clientY: 10, button: 0 });
  canvas.dispatchEvent(down);
  dispose();
  assert.equal(captures.size, 0);
  canvas.dispatchEvent(down);
  assert.equal(calls, 1);
});

test('both VAB rails share a drawer and the design stepper clamps to valid stage budgets', async () => {
  const { mobilePanels } = await import('../src/ui/mobileLayout.js');
  const { designStage } = await import('../src/ui/mobileDesign.js');
  const panels = mobilePanels(), editor = createVabEditor(presets[2]);
  const before = structuredClone(editor.craft), stats = engineering(vehicle(editor));
  for (const name of ['parts','design','stages','presets','properties','menu','edit']) {
    assert.equal(panels.toggle(name),name);
    assert.equal(panels.panel,name);
  }
  assert.equal(panels.toggle('edit'),'');
  for (let i = -1; i <= stats.designStages.length; i++) {
    const s = designStage(stats,i);
    assert.equal(s.index,Math.max(0,Math.min(stats.designStages.length-1,i)));
    assert.ok(Object.values(s).every(n=>Number.isFinite(n) && n>=0));
    if (s.deltaV > 0) assert.ok(s.time > 0);
  }
  assert.deepEqual(editor.craft,before);
});

test('mounted VAB routes selection through the catalog and restores desktop controls', async t => {
  const { parseHTML } = await import('linkedom');
  const { createMobileVab } = await import('../src/ui/mobileVab.js');
  const { document } = parseHTML('<main><header><p id="vab-check"></p><div><select class="launch-site-select"></select></div></header><section class="vab-presets"></section><aside><button class="vab-com"></button></aside><button data-action="hold"></button></main>');
  const listeners = [], inputs = [];
  const media = { matches:true, addEventListener(_, fn) { listeners.push(fn); } };
  globalThis.document = document;
  globalThis.matchMedia = ()=>media;
  t.after(()=>{ delete globalThis.document; delete globalThis.matchMedia; });
  const root = document.querySelector('main'), find = s => root.querySelector(s);
  const select = find('select'), original = select.parentNode;
  const vab = createMobileVab(root,{ input:mode=>inputs.push(mode), command:()=>assert.fail() });
  vab.statsStrip(engineering(vehicle(createVabEditor(presets[2]))),null);
  for (const name of ['parts','design','stages','presets','parts']) {
    find('.mv-edge [data-mobile="'+name+'"]').click();
    assert.equal(root.dataset.drawer,name);
    assert.equal(root.querySelectorAll('.mv-edge [aria-expanded=true]').length,1);
  }
  find('[data-mobile=design]').click();
  const stepper = () => find('[data-sheet=design] nav').textContent;
  const initial = stepper();
  find('[data-mobile=next]').click();
  assert.notEqual(stepper(),initial);
  find('[data-mobile=prev]').click();
  assert.equal(stepper(),initial);
  find('.mv-left [data-mobile=parts]').click();
  find('[data-action=hold]').click();
  assert.equal(root.dataset.drawer,'');
  media.matches = false;
  listeners.forEach(fn=>fn());
  assert.equal(inputs.at(-1),'desktop');
  assert.equal(select.parentNode,original);
  find('.mv-right [data-mobile=design]').click();
  assert.equal(root.dataset.drawer,'');
});
