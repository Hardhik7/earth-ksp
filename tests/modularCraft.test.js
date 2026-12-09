import assert from 'node:assert/strict';
import test from 'node:test';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/presets.js';
import { engineering } from '../src/rocket/vehicle.js';
import { SURFACE_GRAVITY as g0 } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { add, dot, length, rotate, scale, sub, vec } from '../src/physics/vectors.js';

const near = (actual, expected, tol = 1e-7) => assert.ok(Math.abs(actual - expected) < tol, `${actual} vs ${expected}`);
const heavy = presets[2].craft;

for (const symmetry of [2, 4]) {
  const vehicle = compileCraft({ ...heavy, radial: [{ ...heavy.radial[0], symmetry }] });
  const nodes = vehicle.flatMap(s => s.nodes);
  const mounts = nodes.filter(p => p.type === 'radial_decoupler');
  const boosters = nodes.filter(p => p.type === 'srb');
  const originalMass = nodes.reduce((sum, p) => sum + p.dryMass + (p.capacity ?? 0) + (p.ablator ?? 0), 0);

  test(symmetry + ' radial branches contribute individual fuel, thrust and staged rocket-equation delta-v', () => {
    assert.equal(mounts.length, symmetry);
    assert.equal(boosters.length, symmetry);
    for (const p of boosters) assert.ok(mounts.some(m => m.key === p.parent && m.parent === 'core'));
    const core = vehicle[0].engine, srb = boosters[0];
    const flow = core.thrust / (g0 * core.isp);
    const srbFlow = srb.thrust / (g0 * srb.isp);
    const t = srb.capacity / srbFlow;
    const afterBurn = originalMass - t * (flow + symmetry * srbFlow);
    const mixed = (core.thrust + symmetry * srb.thrust) / (flow + symmetry * srbFlow) * Math.log(originalMass / afterBurn);
    const afterDrop = afterBurn - symmetry * (srb.dryMass + mounts[0].dryMass);
    const coreDv = core.isp * g0 * Math.log(afterDrop / (afterDrop - vehicle[0].tank.capacity + t * flow));
    const upper = vehicle[1], upperDry = upper.nodes.reduce((m, p) => m + p.dryMass + (p.ablator ?? 0), 0);
    const upperDv = upper.engine.isp * g0 * Math.log((upperDry + upper.tank.capacity) / upperDry);
    const stats = engineering(vehicle);
    near(stats.mass, originalMass);
    near(stats.totalDeltaV, mixed + coreDv + upperDv);
  });

  test(symmetry + ' outward releases preserve the burning core, inherited hull positions and system momentum', () => {
    const sim = createSimulation(true, vehicle);
    sim.step({ stage: true, throttle: 1 });
    const before = sim.snapshot();
    near(before.solidThrust, symmetry * boosters[0].thrust);
    sim.applyCommands({ stage: true });
    const after = sim.snapshot();
    assert.equal(after.activeStage, 0);
    assert.equal(after.actionIndex, 1);
    assert.equal(after.debris.length, symmetry);
    assert.ok(after.vehicle[0].dragArea < before.vehicle[0].dragArea);
    assert.equal(after.engines.length, 1);
    near(after.liquidThrust, before.liquidThrust);
    near(after.solidThrust, 0);
    near(after.fuel[0], before.fuel[0]);
    let momentum = scale(after.velocity, after.wetMass);
    let mass = after.wetMass;
    for (const piece of after.debris) {
      const mount = piece.nodes.find(p => p.type === 'radial_decoupler');
      const outward = rotate(mount.outward, before.attitude);
      const spent = piece.dryMass + piece.fuel;
      near(dot(sub(piece.velocity, before.velocity), outward), mount.separationImpulse / spent);
      assert.ok(length(piece.angularVelocity) > 0);
      near(piece.fuel, before.solids[0] / symmetry);
      const local = vec(mount.x, mount.y - before.comY, mount.z);
      const oldWorld = add(before.position, rotate(local, before.attitude));
      const detachedLocal = sub(vec(mount.x, mount.y, mount.z), piece.pivot);
      near(length(sub(oldWorld, add(piece.position, rotate(detachedLocal, piece.attitude)))), 0);
      momentum = add(momentum, scale(piece.velocity, spent));
      mass += spent;
    }
    near(mass, before.wetMass);
    near(length(sub(momentum, scale(before.velocity, before.wetMass))), 0, 1e-5);
    sim.step();
    assert.notDeepEqual(sim.snapshot().debris[0].attitude, after.debris[0].attitude);
    sim.applyCommands({ stage: true });
    const upper = sim.snapshot();
    assert.equal(upper.debris.length, symmetry + 1);
    assert.equal(upper.activeStage, 1);
    assert.equal(upper.engines[0].part.key, vehicle[1].engine.key);
  });
}

for (const crossfeed of [false, true]) test('liquid side stacks burn through exact feed boundaries, crossfeed=' + crossfeed, () => {
  const craft = { core: [{ id: 'trainer', stageIndex: 0 }, { id: 'kerolox-small', key: 'core' }, { id: 'pod-small' }],
    radial: [{ parent: 'core', symmetry: 2, stageIndex: 1, crossfeed, parts: [
      { id: 'trainer', stageIndex: 0 }, { id: 'kerolox-small', capacity: 0.5 }, { id: 'fairing' }] }] };
  const vehicle = compileCraft(craft);
  const sim = createSimulation(true, vehicle);
  const engine = vehicle[0].engine;
  const flow = engine.thrust / (engine.isp * g0);
  const dt = 1 / 60;
  sim.step({ stage: true, throttle: 1 });
  const end = sim.snapshot();
  const expectedBurn = crossfeed ? 3 * flow * dt : 1 + flow * dt;
  near(end.propellant.core, 11001 - expectedBurn);
  assert.equal(end.engines.length, crossfeed ? 3 : 1);
  for (const p of vehicle[0].nodes.filter(p => p.branch && p.type === 'tank')) assert.equal(end.propellant[p.key], 0);
  sim.applyCommands({ stage: true });
  const released = sim.snapshot();
  near(released.liquidThrust, engine.thrust);
  assert.equal(released.debris.length, 2);
  for (const d of released.debris) assert.deepEqual(d.nodes.map(p => p.type), ['radial_decoupler', 'engine', 'tank', 'nose']);
});

test('actions on upper body mounts, recovery equipment and standalone fins follow their own stage indices', () => {
  const vehicle = compileCraft({ core: [{ id: 'trainer', stageIndex: 0 }, { id: 'kerolox-small' },
    { id: 'decoupler', stageIndex: 2 }, { id: 'shield', stageIndex: 3 }, { id: 'pod-small', key: 'pod' },
    { id: 'chutes', stageIndex: 4 }], radial: [
    { parent: 'pod', symmetry: 4, stageIndex: 1, parts: [{ id: 'srb', stageIndex: 0 }] },
    { parent: 'pod', symmetry: 2, parts: ['fin'] }] });
  const sim = createSimulation(true, vehicle);
  for (let action = 0; action <= 4; action++) {
    sim.applyCommands({ stage: true });
    const state = sim.snapshot();
    assert.equal(state.actionIndex, action);
    assert.equal(state.chute.phase, action === 4 ? 'armed' : 'packed');
    assert.equal(Boolean(state.deployedShields[vehicle[1].shield.key]), action >= 3);
    assert.equal(state.vehicle[1].nodes.filter(p => p.type === 'fin').length, 2);
  }
});
