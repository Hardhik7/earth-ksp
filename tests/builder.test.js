import assert from 'node:assert/strict';
import test from 'node:test';
import { ATMOSPHERE_TOP, PHYSICS_STEP, SURFACE_GRAVITY } from '../src/physics/constants.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { createSimulation } from '../src/physics/simulation.js';
import { rotate, vec } from '../src/physics/vectors.js';
import { compileStack, presets, stackProblem } from '../src/rocket/builder.js';
import { attachedDryMass, engineering } from '../src/rocket/vehicle.js';

test('presets build valid launch vehicles using their configured parts', () => {
  const estimates = presets.map(preset => {
    const vehicle = compileStack(preset.stack);
    const stats = engineering(vehicle);
    assert.equal(stackProblem(vehicle), '');
    assert.ok(stats.twr > 1);
    const flight = createSimulation(false, vehicle);
    const initial = flight.snapshot();
    assert.equal(initial.vehicle, vehicle);
    assert.deepEqual(initial.fuel, vehicle.map(stage => stage.tank.capacity));
    flight.step({ throttle: 1 });
    assert.equal(flight.snapshot().landed, false);
    return stats;
  });
  assert.ok(Math.abs(estimates[1].totalDeltaV - 9700) < 25);
  assert.ok(estimates[0].totalDeltaV < 9400);
});

test('solid boosters stay lit under throttle cut and split exactly at burnout', () => {
  const vehicle = compileStack(presets[2].stack);
  const flight = createSimulation(true, vehicle);
  flight.step({ throttle: 1 });
  const ignition = flight.snapshot();
  assert.ok(ignition.liquidThrust > 0 && ignition.solidThrust > 0);
  const massFlow = vehicle[0].booster.thrust / (vehicle[0].booster.isp * SURFACE_GRAVITY);
    const fullSteps = Math.floor(ignition.solids[0] / massFlow / PHYSICS_STEP);
  for (let i = 0; i < fullSteps; i++) flight.step({ throttle: 0 });
  const burning = flight.snapshot();
  assert.equal(burning.liquidThrust, 0);
  assert.ok(burning.solidThrust > 0 && burning.solids[0] > 0);
  assert.equal(flight.advanceRails(10), 0);
  flight.step();
  const burnout = flight.snapshot();
  assert.equal(burnout.solids[0], 0);
  assert.equal(burnout.solidThrust, 0);
  assert.deepEqual(burnout.fuel, ignition.fuel);
});

test('custom stage separation transfers all attached mass, including unspent solid fuel', () => {
  const vehicle = compileStack(presets[2].stack);
  const flight = createSimulation(true, vehicle);
  flight.step({ throttle: 1 });
  const before = flight.snapshot();
  const mass = state => {
    const i = state.activeStage;
    return attachedDryMass(i, state.fuel, vehicle, state.solids) + state.fuel[i] + state.solids[i];
  };
  flight.applyCommands({ stage: true });
  const after = flight.snapshot();
  const [debris] = after.debris;
  assert.ok(Math.abs(mass(before) - mass(after) - debris.dryMass - debris.fuel) < 1e-8);
  assert.deepEqual(debris.position, before.position);
  assert.deepEqual(debris.velocity, after.velocity);
  assert.equal(after.solidLit, false);
});

test('LEO Orbiter preset can reach a bound orbit above the atmosphere', () => {
  const vehicle = compileStack(presets[1].stack);
  const simulation = createSimulation(false, vehicle);
  let flight = simulation.snapshot();
  for (let i = 0; i < 23_000; i++) {
    const { time, activeStage, position, attitude, fuel } = flight;
    if (activeStage === 1 && fuel[1] === 0) break;
    const progress = Math.min(1, Math.max(0, (time - 14) / (77 - 14)));
    const burned = 1 - fuel[1] / vehicle[1].tank.capacity;
    const targetPitch = activeStage === 0 ? 90 - 30 * progress : burned <= 0.55
      ? 60 + (16.7 - 60) * burned / 0.55
      : 16.7 + (-20 - 16.7) * (burned - 0.55) / 0.45;
    const axis = rotate(vec(0, 1, 0), attitude);
    const current = Math.atan2(-axis.z, axis.x);
    const desired = Math.atan2(-position.z, position.x) + (90 - targetPitch) * Math.PI / 180;
    const pitch = Math.max(-1, Math.min(1, (desired - current) / (0.52 * PHYSICS_STEP)));
    simulation.step({ throttle: 1, pitch, stage: activeStage === 0 && fuel[0] === 0 });
    flight = simulation.snapshot();
    assert.equal(flight.crashed, false);
  }
  assert.deepEqual(flight.fuel, [0, 0]);
  const orbit = orbitalElements(flight);
  assert.ok(orbit.bound && orbit.pe.altitude > ATMOSPHERE_TOP);
});

