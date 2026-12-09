import assert from 'node:assert/strict';
import test from 'node:test';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/presets.js';
import { createVabEditor } from '../src/rocket/vabEditor.js';
import { stagingRows } from '../src/rocket/stagePlan.js';
import { createStackView, highlightStack } from '../src/render/rocketView.js';
import { craftModel } from '../src/vab/model.js';
import { bindGestures } from '../src/vab/gestures.js';
import { startPlacement } from '../src/vab/placement.js';
import { chipPartKeys } from '../src/ui/stagingStack.js';
import { createRecoveryHud } from '../src/ui/recoveryHud.js';
import { createSimulation } from '../src/physics/simulation.js';

test('dragging a tank carries the lower stack and mounted boosters through delete or insertion', () => {
  for (const deleting of [true, false]) {
    const editor = createVabEditor(presets[2]);
    editor.select('core');
    const original = structuredClone(editor.craft);
    const vehicle = compileCraft(editor.craft);
    const stop = original.core.findIndex(p => p.key === 'core') + 1;
    const lower = original.core.slice(0, stop).map(p => p.key);
    const upper = original.core.slice(stop).map(p => p.key);
    const held = startPlacement(editor, vehicle, null, { moving: true, assembly: true });
    assert.deepEqual(held.stackParts.filter(p => !p.branch).map(p => p.key), lower);
    assert.deepEqual(held.base.flatMap(s => s.nodes.map(p => p.key)), upper);
    assert.equal(held.stackParts.filter(p => p.branch).length, 4);
    assert.deepEqual(editor.craft, original);
    if (deleting) held.discard();
    else held.commit({ index: 1 }, {});
    assert.deepEqual(editor.craft.core.map(p => p.key), deleting ? upper : [upper[0], ...lower, ...upper.slice(1)]);
    assert.deepEqual(editor.craft.radial.map(m => m.parent), deleting ? [] : ['core']);
    editor.select(editor.craft.core.at(-1).key);
    assert.equal(startPlacement(editor, compileCraft(editor.craft), null, { moving: true, assembly: true }), null);
  }
});

for (const count of [2, 4]) test('staging hover lights exact meshes in both views, symmetry ' + count, () => {
  const editor = createVabEditor(presets[2]);
  editor.setSymmetry(0, count);
  const vehicle = compileCraft(editor.craft);
  const groups = stagingRows({ vehicle, activeStage: 0, actionIndex: -1 }).flatMap(row => row.groups);
  const vab = craftModel(vehicle);
  const flight = createStackView(vehicle);
  assert.equal(groups.find(g => g[0].type === 'srb').length, count);
  for (const [model, highlight] of [[vab, keys => vab.highlight(null, null, keys)],
    [flight, keys => highlightStack(flight.group, keys)]]) {
    const originals = new Map();
    model.group.traverse(mesh => { if (mesh.isMesh) originals.set(mesh, mesh.material); });
    for (const group of [...groups, []]) {
      const keys = chipPartKeys(group);
      highlight(keys);
      for (const p of group) assert.ok([...originals.keys()].some(mesh => mesh.userData.partKey === p.key));
      for (const [mesh, material] of originals) {
        assert.equal(mesh.material !== material, keys.has(mesh.userData.partKey));
      }
    }
  }
});

test('live outcome banner exposes both actions during recovery and clears on reset', t => {
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { addEventListener(type, handler) { this[type] = handler; } });
    return elements.get(id);
  } };
  globalThis.document = document;
  t.after(() => { delete globalThis.document; });
  const actions = [];
  const update = createRecoveryHud(() => {}, () => actions.push('launch'), () => actions.push('vab'));
  const sim = createSimulation();
  for (const result of ['Safe Touchdown', 'Crash', 'Reentry Burnup']) {
    sim.mutateState(s => { s.mission.result = result; s.crashed = result !== 'Safe Touchdown'; });
    const start = sim.snapshot().time;
    update(sim.snapshot());
    sim.step();
    assert.ok(sim.snapshot().time > start);
    assert.equal(elements.get('mission-summary').hidden, false);
    elements.get('summary-vab').click();
    update(sim.snapshot());
    elements.get('summary-launch').click();
  }
  assert.deepEqual(actions, ['vab', 'launch', 'vab', 'launch', 'vab', 'launch']);
  update(createSimulation().snapshot());
  assert.equal(elements.get('mission-summary').hidden, true);
});

test('part drag starts past five pixels and cancellation consumes the later release', () => {
  for (const finish of ['drop', 'Escape', 'right click', 'pointercancel']) {
    const events = {}, actions = [];
    const listen = (name, handler) => { events[name] = handler; };
    const canvas = { ownerDocument: { addEventListener: listen }, addEventListener: listen,
      setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
    bindGestures(canvas, { point() {}, draw() {}, hit: () => 'tank',
      grab(part) { actions.push(part); return true; }, cancel: () => actions.push('cancel'),
      release: () => actions.push('drop'), orbit: () => assert.fail('Part drag orbited the camera') });
    const pointer = x => ({ pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: 20 });
    events.pointerdown(pointer(10));
    events.pointermove(pointer(15));
    assert.deepEqual(actions, []);
    events.pointermove(pointer(16));
    assert.deepEqual(actions, ['tank']);
    if (finish === 'Escape') events.keydown({ key: 'Escape' });
    if (finish === 'right click') events.mousedown({ button: 2 });
    if (finish === 'pointercancel') events.pointercancel();
    events.pointerup(pointer(-20));
    assert.deepEqual(actions, ['tank', finish === 'drop' ? 'drop' : 'cancel']);
  }
});
