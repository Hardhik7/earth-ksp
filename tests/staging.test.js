import assert from 'node:assert/strict';
import test from 'node:test';
import { PHYSICS_STEP, SURFACE_GRAVITY } from '../src/physics/constants.js';
import { integrate } from '../src/physics/rk4.js';
import { createState } from '../src/physics/state.js';
import { createSimulation } from '../src/physics/simulation.js';
import { vec } from '../src/physics/vectors.js';
import { engineOutput } from '../src/rocket/propulsion.js';
import { stages } from '../src/rocket/parts.js';
import { separate } from '../src/rocket/staging.js';
import { attachedDryMass } from '../src/rocket/vehicle.js';

test('one separation conserves mass and gives both stages the same inherited velocity', () => {
  const flight = createState();
  const initialMass = attachedDryMass(0, flight.fuel) + flight.fuel[0];
  separate(flight);
  separate(flight);
  const [debris] = flight.debris;
  const remainingMass = attachedDryMass(1, flight.fuel) + flight.fuel[1];
  assert.equal(flight.debris.length, 1);
  assert.equal(remainingMass + debris.dryMass + debris.fuel, initialMass);
  assert.deepEqual(debris.velocity, flight.velocity);
  assert.equal(debris.fuel, stages[0].tank.capacity);
  assert.equal(flight.fuel[0], 0);
});

test('burnout splits a powered step without overdrawing fuel', () => {
  const simulation = createSimulation(true);
  const { flow } = engineOutput(stages[0].engine, 1, 1);
  const steps = Math.floor(stages[0].tank.capacity / (flow * PHYSICS_STEP));
  for (let i = 0; i < steps; i++) simulation.step({ throttle: 1 });
  assert.ok(simulation.snapshot().fuel[0] > 0);
  simulation.step();
  const burnout = simulation.snapshot();
  assert.equal(burnout.fuel[0], 0);
  assert.equal(burnout.telemetry.peakTwr, 0);
});

test('coupled vacuum integration matches the Tsiolkovsky delta-v', () => {
  const fuel = stages.map(stage => stage.tank.capacity);
  const { engine } = stages[1];
  const dry = attachedDryMass(1, fuel);
  const { thrust, flow } = engineOutput(engine, 1, fuel[1]);
  let state = { position: vec(), velocity: vec(), fuel: fuel[1] };
  const expected = engine.isp * SURFACE_GRAVITY * Math.log((dry + state.fuel) / dry);
  while (state.fuel > 1e-9) {
    const duration = Math.min(PHYSICS_STEP, state.fuel / flow);
    state = integrate(state, duration, point => ({
      position: point.velocity,
      velocity: vec(thrust / (dry + point.fuel)),
      fuel: -flow,
    }));
  }
  assert.ok(Math.abs(state.velocity.x - expected) < 1e-6);
});
