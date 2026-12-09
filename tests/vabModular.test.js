import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCraft } from '../src/rocket/assembly.js';
import { stackProblem } from '../src/rocket/builder.js';
import { budgetState } from '../src/rocket/budget.js';
import { poweredSegment } from '../src/rocket/feeds.js';
import { massProperties } from '../src/rocket/massProperties.js';
import { presets } from '../src/rocket/presets.js';
import { engineering } from '../src/rocket/vehicle.js';
import { createVabEditor } from '../src/rocket/vabEditor.js';
import { EARTH_GM, EARTH_RADIUS } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';

const nodes = editor => compileCraft(editor.craft).flatMap(stage => stage.nodes);
const coreIds = editor => nodes(editor).filter(p => !p.branch).map(p => p.id);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`);

for (const preset of presets) test(preset.name + ' opens as an independent native blueprint', () => {
  const editor = createVabEditor();
  editor.load(preset);
  const original = compileCraft(preset.craft);
  const compiled = compileCraft(editor.craft);
  assert.deepEqual(compiled.map(s => s.nodes), original.map(s => s.nodes));
  assert.deepEqual(engineering(compiled), engineering(original));
  assert.equal(stackProblem(compiled), '');
  const s = structuredClone(preset.craft);
  editor.attach('liquid', 4, true);
  editor.move(1);
  editor.remove();
  assert.deepEqual(preset.craft, s);
  editor.load(preset);
  assert.deepEqual(nodes(editor), original.flatMap(section => section.nodes));
});

test('insert above/below, move and delete individual instances, including the last core part', () => {
  const editor = createVabEditor(presets[0]);
  const originalTank = editor.selected.key;
  editor.insert('kerolox-small', 'below');
  const extraTank = editor.selected.key;
  assert.notEqual(extraTank, originalTank);
  assert.deepEqual(nodes(editor).map(p => p.key), ['core-0', extraTank, originalTank, 'core-2']);
  editor.insert('fairing', 'above');
  editor.move(1);
  assert.deepEqual(coreIds(editor), ['trainer', 'kerolox-small', 'kerolox-small', 'fairing', 'pod-small']);
  editor.move(-1);
  assert.equal(nodes(editor)[2].id, 'fairing');
  editor.remove();
  editor.select(extraTank);
  editor.remove();
  assert.deepEqual(coreIds(editor), ['trainer', 'kerolox-small', 'pod-small']);
  while (editor.selected) editor.remove();
  assert.equal(engineering(compileCraft(editor.craft)).mass, 0);
  editor.insert('pod-small', 'below');
  assert.deepEqual(coreIds(editor), ['pod-small']);
});

for (const kind of ['liquid', 'srb']) test(kind + ' mounts expand, feed and release at 2× and 4×', () => {
  const editor = createVabEditor(presets[1]);
  editor.attach(kind, 2);
  for (const symmetry of [2, 4]) {
    editor.setSymmetry(0, symmetry);
    for (const crossfeed of kind === 'liquid' ? [false, true] : [false]) {
      editor.setCrossfeed(0, crossfeed);
      const vehicle = compileCraft(editor.craft);
      const { nodes } = vehicle[0];
      const mounts = nodes.filter(p => p.type === 'radial_decoupler');
      assert.equal(mounts.length, symmetry);
      for (const mount of mounts) {
        assert.equal(mount.parent, editor.selected.key);
        assert.equal(mount.stageIndex, 1);
        const branch = nodes.filter(p => p.branch === mount.key);
        assert.deepEqual(branch.map(p => p.type), kind === 'liquid'
          ? ['radial_decoupler', 'engine', 'tank', 'nose'] : ['radial_decoupler', 'srb']);
        assert.equal(branch[1].stageIndex, 0);
        assert.ok(branch.every(p => p.crossfeed === crossfeed));
      }
      const flight = createSimulation(true, vehicle);
      flight.step({ stage: true, throttle: 1 });
      const burning = flight.snapshot();
      assert.equal(burning.engines.length, symmetry + 1);
      if (kind === 'liquid') assert.equal(burning.propellant.core === vehicle[0].nodes.find(p => p.key === 'core').capacity, crossfeed);
      flight.applyCommands({ stage: true });
      assert.equal(flight.snapshot().debris.length, symmetry);
      flight.applyCommands({ stage: true });
      assert.equal(flight.snapshot().activeStage, 1);
      assert.equal(flight.snapshot().engines[0].part.id, 'vacuum');
    }
  }
  editor.removeMount(0);
  assert.ok(nodes(editor).every(p => !p.branch));
  assert.equal(compileCraft(editor.craft)[0].decoupler.stageIndex, 1);
});

test('fins and legs follow their host across a stage boundary and disappear with it', () => {
  const editor = createVabEditor(presets[1]);
  editor.attach('fin', 2);
  editor.attach('legs', 4);
  editor.move(1);
  const compiled = compileCraft(editor.craft);
  const attached = compiled[1].nodes.filter(p => p.branch);
  assert.deepEqual(attached.map(p => p.type), ['fin', 'fin', ...Array(4).fill('landing_legs')]);
  assert.ok(attached.every(p => p.parent === editor.selected.key));
  assert.ok(attached.every(p => p.stageIndex === undefined));
  editor.setSymmetry(0, 4);
  editor.removeMount(1);
  assert.equal(nodes(editor).filter(p => p.type === 'fin').length, 4);
  editor.remove();
  assert.equal(editor.craft.radial.length, 0);
  assert.ok(nodes(editor).every(p => !p.branch));
});

test('new engines, cuts, radial groups and recovery receive consecutive Space actions', () => {
  const editor = createVabEditor(presets[0]);
  editor.insert('decoupler');
  editor.insert('vacuum');
  editor.insert('methalox-small');
  editor.select('core-2');
  editor.insert('chutes');
  editor.select('hopper');
  editor.attach('srb', 4);
  editor.attach('liquid', 2);
  const vehicle = compileCraft(editor.craft);
  assert.equal(stackProblem(vehicle), '');
  const flight = createSimulation(true, vehicle);
  const stage = () => { flight.applyCommands({ stage: true }); return flight.snapshot(); };
  flight.step({ stage: true, throttle: 1 });
  assert.equal(flight.snapshot().engines.length, 7);
  assert.equal(stage().debris.length, 2);
  assert.equal(stage().debris.length, 6);
  assert.equal(stage().engines[0].part.id, 'vacuum');
  assert.equal(stage().chute.phase, 'armed');
});

test('wet CoM and per-stage estimates track edited geometry and remaining payload', () => {
  const editor = createVabEditor(presets[1]);
  const before = engineering(compileCraft(editor.craft));
  editor.attach('liquid', 4);
  editor.select('upper');
  editor.insert('methalox-medium');
  const vehicle = compileCraft(editor.craft);
  const stats = engineering(vehicle);
  const initial = budgetState(vehicle);
  assert.ok(stats.mass > before.mass);
  assert.notEqual(stats.comY, before.comY);
  near(stats.comY, massProperties(initial).comY);
  near(stats.twr, stats.stageTwr[0]);
  near(stats.totalDeltaV, stats.deltaV.reduce((a, b) => a + b));
  const upperCore = editor.craft.core.filter(p => p.section === 1)
    .map(p => ({ ...p, section: 0, stageIndex: p.id === 'vacuum' ? 0 : p.stageIndex }));
  const upper = budgetState(compileCraft({ core: upperCore }));
  const expected = poweredSegment(upper, 1, Infinity, true).thrust / (upper.wetMass * EARTH_GM / EARTH_RADIUS ** 2);
  near(stats.stageTwr[1], expected);
});

test('a capsule release requires hardware below it and can be repaired in place', () => {
  const editor = createVabEditor(presets[1]);
  editor.select('core-5');
  editor.move(-1);
  editor.move(-1);
  assert.match(stackProblem(compileCraft(editor.craft)), /below its capsule release/);
  editor.move(1);
  editor.move(1);
  assert.equal(stackProblem(compileCraft(editor.craft)), '');
});
