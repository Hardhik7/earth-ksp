import assert from 'node:assert/strict';
import test from 'node:test';
import { createSimulation } from '../src/physics/simulation.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { budgetState, burnBudget } from '../src/rocket/budget.js';
import { stackProblem } from '../src/rocket/builder.js';
import { attachedParts, feedGauge } from '../src/rocket/feeds.js';
import { presets } from '../src/rocket/presets.js';
import { operatingGroups, stagingRows } from '../src/rocket/stagePlan.js';
import { createVabEditor } from '../src/rocket/vabEditor.js';
import { createControls } from '../src/ui/controls.js';
import { startPlacement } from '../src/vab/placement.js';

const preview = editor => budgetState(compileCraft(editor.craft));
const indices = state => stagingRows(state).map(r => r.index);
const group = (state, id) => stagingRows(state).flatMap(r => r.groups).find(g => g[0].id === id);
const keys = parts => parts.map(p => p.key).sort();
const move = (state, id, to) => {
  const row = stagingRows(state).find(r => r.groups.some(g => g[0].id === id));
  return { type: 'move', from: row.index, key: group(state, id)[0].key, to };
};

for (const preset of presets) test(preset.name + ' has one chip membership per actionable instance', () => {
  const initial = preview(createVabEditor(preset));
  assert.equal(stackProblem(initial.vehicle), '');
  const rows = stagingRows(initial);
  const actions = attachedParts(initial).filter(p => Number.isInteger(p.stageIndex));
  assert.deepEqual(keys(rows.flatMap(r => r.groups.flat())), keys(actions));
  assert.deepEqual(indices(initial), [...new Set(actions.map(p => p.stageIndex))].sort((a, b) => b - a));
  assert.equal(rows.at(-1).index, 0);
  const budget = burnBudget(initial);
  assert.ok(Math.abs(Object.values(budget.actionDeltaV).reduce((a, b) => a + b, 0) - budget.totalDeltaV) < 1e-8);
  const sim = createSimulation(true, initial.vehicle);
  const fireOrder = [];
  while (stagingRows(sim.snapshot()).length) {
    sim.applyCommands({ stage: true });
    fireOrder.push(sim.snapshot().actionIndex);
    assert.ok(fireOrder.length <= rows.length);
  }
  assert.deepEqual(fireOrder, indices(initial).reverse());
});

for (const symmetry of [2, 4]) test(symmetry + ' radial sets execute the edited four-action flight plan', () => {
  const craft = structuredClone(presets[2].craft);
  craft.core = craft.core.filter(p => !['shield', 'capsule-mount'].includes(p.id));
  const editor = createVabEditor({ craft });
  editor.setSymmetry(0, symmetry);
  let state = preview(editor);
  assert.deepEqual(indices(state), [3, 2, 1, 0]);
  assert.equal(group(state, 'radial_decoupler').length, symmetry);
  assert.equal(group(state, 'srb').length, symmetry);

  // Put both motors in S0 using the same edit commands as drop and arrow controls.
  editor.editStages(move(state, 'srb', 2));
  assert.equal(group(preview(editor), 'srb')[0].stageIndex, 2);
  editor.editStages(move(preview(editor), 'srb', 0));
  editor.editStages(move(preview(editor), 'vacuum', 3));
  editor.editStages({ type: 'add' });
  state = preview(editor);
  assert.deepEqual(indices(state), [4, 3, 2, 1, 0]);
  assert.equal(editor.editStages({ type: 'delete', from: 1 }), false);
  assert.equal(editor.editStages({ type: 'delete', from: 4 }), true);
  state = preview(editor);

  const sim = createSimulation(true, state.vehicle);
  sim.step({ stage: true, throttle: 1 });
  const burning = sim.snapshot();
  const active = [...group(state, 'sea-level'), ...group(state, 'srb')];
  assert.deepEqual(keys(burning.engines.map(e => e.part)), keys(active));
  assert.deepEqual(keys(operatingGroups(burning).flat()), keys(active));
  const solid = feedGauge(burning, group(state, 'srb'));
  assert.equal(solid.remaining, burning.solids[0]);
  assert.ok(solid.remaining > 0 && solid.remaining < solid.capacity);
  assert.deepEqual(indices(burning), [3, 2, 1]);

  sim.applyCommands({ editStage: { type: 'add' } });
  sim.applyCommands({ editStage: move(sim.snapshot(), 'vacuum', 4) });
  sim.applyCommands({ editStage: move(sim.snapshot(), 'vacuum', 2) });
  sim.applyCommands({ editStage: { type: 'delete', from: 4 } });
  sim.applyCommands({ stage: true });
  const released = sim.snapshot();
  assert.equal(released.actionIndex, 1);
  assert.equal(released.debris.length, symmetry);
  assert.deepEqual(keys(released.debris.flatMap(d => d.nodes)), keys([...group(state, 'srb'), ...group(state, 'radial_decoupler')]));
  assert.deepEqual(keys(operatingGroups(released).flat()), keys(group(state, 'sea-level')));

  sim.applyCommands({ stage: true });
  const upper = sim.snapshot();
  assert.equal(upper.actionIndex, 2);
  assert.equal(upper.activeStage, 1);
  assert.deepEqual(keys(upper.engines.map(e => e.part)), keys(group(state, 'vacuum')));
  assert.ok(upper.debris.at(-1).nodes.some(p => p.key === group(state, 'decoupler')[0].key));
  assert.equal(upper.chute.phase, 'packed');
  sim.applyCommands({ stage: true });
  assert.equal(sim.snapshot().chute.phase, 'armed');
  assert.deepEqual(indices(sim.snapshot()), []);
  assert.equal(group(preview(editor), 'vacuum')[0].stageIndex, 3);
});

test('snap placement, sidebar removal and symmetry preserve custom mount assignments across renumbering', () => {
  const editor = createVabEditor(presets[2]);
  const placement = startPlacement(editor, preview(editor).vehicle, 'srb');
  placement.commit({ parent: 'core', angle: 1, surfaceRadius: 2, offsetY: 0 }, { symmetry: 4 });
  let state = preview(editor);
  const mounts = stagingRows(state).find(r => r.index === 1).groups;
  assert.deepEqual(mounts.map(g => g.length), [2, 4]);
  editor.editStages({ type: 'move', key: mounts[1][0].key, from: 1, to: 3 });
  editor.removeMount(0);
  editor.setSymmetry(0, 2);
  editor.insert('fairing');
  editor.remove();
  state = preview(editor);
  const remaining = group(state, 'radial_decoupler');
  assert.equal(remaining.length, 2);
  assert.ok(remaining.every(p => p.stageIndex === 3));
  assert.ok(group(state, 'srb').every(p => p.stageIndex === 0));
});

test('explicit empty stages survive launch, can fire, and compact after deletion in flight', () => {
  const editor = createVabEditor(presets[0]);
  editor.editStages({ type: 'add' });
  editor.editStages({ type: 'add' });
  editor.editStages(move(preview(editor), 'trainer', 2));
  const sim = createSimulation(true, preview(editor).vehicle);
  sim.applyCommands({ stage: true });
  assert.equal(sim.snapshot().actionIndex, 0);
  assert.deepEqual(sim.snapshot().ignited, {});
  sim.applyCommands({ editStage: { type: 'delete', from: 1 } });
  assert.deepEqual(indices(sim.snapshot()), [1]);
  sim.applyCommands({ stage: true });
  assert.equal(sim.snapshot().actionIndex, 1);
  assert.equal(sim.snapshot().ignited['core-0'], true);
});

test('per-action vacuum budget follows booster ignition and the radial release within one core section', () => {
  const editor = createVabEditor(presets[2]);
  let state = preview(editor);
  const before = burnBudget(state);
  assert.ok(before.actionDeltaV[0] > 0 && before.actionDeltaV[1] > 0);
  assert.ok(Math.abs(before.actionDeltaV[0] + before.actionDeltaV[1] - before.deltaV[0]) < 1e-8);
  editor.editStages(move(state, 'srb', 1));
  state = preview(editor);
  const after = burnBudget(state);
  // The release now ejects the still-full solids before they can ignite.
  assert.equal(after.actionDeltaV[1] ?? 0, 0);
  assert.ok(after.totalDeltaV < before.totalDeltaV);
});

test('liquid feed gauges count shared crossfeed once and switch to the core at depletion', () => {
  const editor = createVabEditor(presets[0]);
  editor.attach('liquid', 4, true);
  const state = preview(editor);
  const motors = attachedParts(state).filter(p => p.type === 'engine');
  const side = attachedParts(state).filter(p => p.branch && p.type === 'tank');
  const capacity = side.reduce((sum, p) => sum + p.capacity, 0);
  assert.deepEqual(feedGauge(state, motors), { remaining: capacity, capacity });
  state.propellant[side[0].key] = 0;
  assert.deepEqual(feedGauge(state, [motors[0]]), { remaining: capacity - side[0].capacity, capacity });
  for (const tank of side) state.propellant[tank.key] = 0;
  assert.deepEqual(feedGauge(state, motors), { remaining: 11000, capacity: 11000 });
});

test('Alt+L cancels queued Space, blocks ignition and separation, and unlocks the same next stage', t => {
  const listeners = {};
  const oldWindow = globalThis.window, oldButton = globalThis.HTMLButtonElement;
  globalThis.window = { addEventListener(type, fn) { listeners[type] = fn; } };
  globalThis.HTMLButtonElement = class {};
  t.after(() => { globalThis.window = oldWindow; globalThis.HTMLButtonElement = oldButton; });
  const sim = createSimulation(true, compileCraft(presets[2].craft));
  const controls = createControls({
    inBuilder: () => false, inMap: () => false, isStageLocked: () => sim.snapshot().stageLocked,
    toggleStageLock: () => sim.applyCommands({ stageLocked: !sim.snapshot().stageLocked }),
  });
  const press = (code, opts = {}) => listeners.keydown({ code, preventDefault() {}, ...opts });
  const space = () => { press('Space'); sim.applyCommands(controls.read().commands); };
  const lock = () => press('KeyL', { altKey: true });
  press('Space');
  lock();
  assert.equal(controls.read().commands.stage, undefined);
  press('KeyL', { altKey: true, repeat: true });
  space();
  sim.step({ stage: true, throttle: 1 });
  assert.equal(sim.snapshot().actionIndex, -1);
  lock();
  space();
  assert.equal(sim.snapshot().actionIndex, 0);
  lock();
  space();
  assert.equal(sim.snapshot().debris.length, 0);
  lock();
  space();
  assert.equal(sim.snapshot().debris.length, 2);
});
