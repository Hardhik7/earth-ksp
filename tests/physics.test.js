import assert from 'node:assert/strict';
import test from 'node:test';
import { densityAt } from '../src/physics/atmosphere.js';
import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS, EARTH_ROTATION_RATE, KARMAN_ALTITUDE, PHYSICS_STEP } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { cross, dot, length, rotate, unit, vec } from '../src/physics/vectors.js';
import { idealDeltaV } from '../src/rocket/vehicle.js';

test('vehicle budgets and the continuous atmospheric boundary', () => {
  assert.ok(Math.abs(idealDeltaV() - 9600) < 10);
  assert.ok(Math.abs(createSimulation().snapshot().telemetry.peakTwr - 1.35) < 0.001);
  assert.ok(densityAt(KARMAN_ALTITUDE) > 0);
  assert.ok(densityAt(ATMOSPHERE_TOP - 1) > 0);
  assert.equal(densityAt(ATMOSPHERE_TOP), 0);
});

test('500 km coast preserves circular altitude and speed', () => {
  const simulation = createSimulation(true);
  const start = simulation.snapshot().telemetry;
  for (let i = 0; i < 36_000; i++) simulation.step();
  const end = simulation.snapshot().telemetry;
  assert.ok(Math.abs(end.altitude - 500_000) < 0.001);
  assert.ok(Math.abs(end.orbitalSpeed - start.orbitalSpeed) < 0.001);
  assert.ok(Math.abs(end.orbitalSpeed - end.surfaceSpeed - EARTH_ROTATION_RATE * (EARTH_RADIUS + 500_000)) < 1e-7);
});

test('the pad, vehicle, and atmosphere rotate together and liftoff keeps the eastward boost', () => {
  const simulation = createSimulation();
  const start = simulation.snapshot();
  assert.ok(Math.abs(start.telemetry.orbitalSpeed - 465) < 1);
  assert.equal(start.telemetry.dynamicPressure, 0);
  for (let i = 0; i < 3600; i++) simulation.step();
  const pad = simulation.snapshot();
  assert.ok(Math.abs(Math.atan2(-pad.position.z, pad.position.x) - 60 * EARTH_ROTATION_RATE) < 1e-12);
  assert.equal(pad.telemetry.surfaceSpeed, 0);
  assert.equal(pad.maxQ, 0);
  simulation.step({ throttle: 1 });
  const flight = simulation.snapshot();
  assert.equal(flight.landed, false);
  assert.equal(flight.crashed, false);
  assert.ok(Math.abs(flight.velocity.z - pad.velocity.z) < 0.01);
  assert.ok(flight.maxQ > 0);
});

test('SAS tracks both velocity directions and shares the navball reference', () => {
  const simulation = createSimulation(true);
  assert.equal(simulation.snapshot().telemetry.velocityMode, 'orbit');
  simulation.applyCommands({ velocityMode: 'surface', sasMode: 'prograde' });
  for (let i = 0; i < 420; i++) simulation.step();
  let state = simulation.snapshot();
  assert.equal(state.telemetry.velocityMode, 'surface');
  assert.ok(dot(rotate(vec(0, 1, 0), state.attitude), unit(state.telemetry.referenceVelocity)) > 0.999999);
  simulation.applyCommands({ velocityMode: 'auto', sasMode: 'retrograde' });
  for (let i = 0; i < 420; i++) simulation.step();
  state = simulation.snapshot();
  assert.equal(state.telemetry.velocityMode, 'orbit');
  assert.ok(dot(rotate(vec(0, 1, 0), state.attitude), unit(state.telemetry.referenceVelocity)) < -0.999999);
});

test('equatorial ascent with staging raises periapsis above the atmosphere', () => {
  const simulation = createSimulation();
  let flight = simulation.snapshot();
  for (let i = 0; i < 23_000; i++) {
    const { time, activeStage, position, attitude, fuel } = flight;
    if (activeStage === 1 && fuel[1] === 0) break;
    let targetPitch;
    if (activeStage === 0) {
      const progress = Math.min(1, Math.max(0, (time - 10.8) / (67 - 10.8)));
      targetPitch = 90 + (53.7 - 90) * progress;
    } else {
      const fraction = fuel[1] / 86_000;
      targetPitch = fraction > 0.45
        ? 16.7 + (53.7 - 16.7) * (fraction - 0.45) / 0.55
        : -14.2 + (16.7 + 14.2) * fraction / 0.45;
    }
    const axis = rotate(vec(0, 1, 0), attitude);
    const heading = Math.atan2(-axis.z, axis.x);
    const radialHeading = Math.atan2(-position.z, position.x);
    const desiredHeading = radialHeading + (90 - targetPitch) * Math.PI / 180;
    const pitch = Math.max(-1, Math.min(1, (desiredHeading - heading) / (0.52 * PHYSICS_STEP)));
    simulation.step({ throttle: 1, pitch, stage: activeStage === 0 && fuel[0] === 0 });
    flight = simulation.snapshot();
    assert.equal(flight.crashed, false);
  }
  const { position, velocity, fuel, activeStage } = flight;
  assert.equal(activeStage, 1);
  assert.deepEqual(fuel, [0, 0]);
  const radius = length(position);
  const momentum = length(cross(position, velocity));
  const energy = length(velocity) ** 2 / 2 - EARTH_GM / radius;
  const eccentricity = Math.sqrt(1 + 2 * energy * momentum ** 2 / EARTH_GM ** 2);
  const periapsis = momentum ** 2 / (EARTH_GM * (1 + eccentricity)) - EARTH_RADIUS;
  assert.ok(energy < 0 && periapsis > ATMOSPHERE_TOP, `Periapsis: ${periapsis} m`);
  assert.ok(flight.maxQ > 0);
});
