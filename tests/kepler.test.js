import assert from 'node:assert/strict';
import test from 'node:test';
import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS } from '../src/physics/constants.js';
import { inboundCrossingTime, propagateKepler } from '../src/physics/kepler.js';
import { orbitalElements, trajectoryPoint } from '../src/physics/orbit.js';
import { createSimulation } from '../src/physics/simulation.js';
import { cross, dot, length, sub, vec } from '../src/physics/vectors.js';

const energy = ({ position, velocity }) => dot(velocity, velocity) / 2 - EARTH_GM / length(position);
const momentum = ({ position, velocity }) => cross(position, velocity);

test('universal variables conserve invariants and reverse across the escape-speed boundary', () => {
  const radius = EARTH_RADIUS + 500_000;
  for (const factor of [0.85, 1 - 1e-9, 1, 1 + 1e-9, 1.2]) {
    const start = { position: vec(radius), velocity: vec(0, 0, -factor * Math.sqrt(2 * EARTH_GM / radius)) };
    const coast = propagateKepler(start, 15_000);
    const reversed = propagateKepler(coast, -15_000);
    assert.ok(Math.abs(energy(coast) - energy(start)) < 1e-5);
    assert.ok(length(sub(momentum(coast), momentum(start))) / length(momentum(start)) < 1e-11);
    assert.ok(length(sub(reversed.position, start.position)) < 0.001);
    assert.ok(length(sub(reversed.velocity, start.velocity)) < 1e-6);
  }
});

test('eccentric apsis countdowns agree with universal propagation and the map path', () => {
  const radius = EARTH_RADIUS + 500_000;
  const start = { position: vec(radius), velocity: vec(0, 0, -1.15 * Math.sqrt(EARTH_GM / radius)) };
  const after = propagateKepler(start, 600);
  const orbit = orbitalElements(after);
  for (const [apsis, fraction] of [[orbit.ap, 0.5], [orbit.pe, 0]]) {
    assert.ok(apsis.eta > 0);
    assert.ok(length(sub(apsis.position, propagateKepler(after, apsis.eta).position)) < 0.001);
    assert.ok(length(sub(apsis.position, trajectoryPoint(orbit, fraction))) < 0.001);
  }
  const escape = orbitalElements({ ...start, velocity: vec(0, 0, 1.6 * Math.sqrt(EARTH_GM / radius)) });
  assert.equal(escape.ap, null);
  assert.ok(Math.abs(length(trajectoryPoint(escape, 1, 3 * EARTH_RADIUS)) - 3 * EARTH_RADIUS) < 0.001);
});

test('inbound crossing handles outbound ellipses, inbound escapes, and radial falls', () => {
  const boundary = EARTH_RADIUS + ATMOSPHERE_TOP;
  const start = { position: vec(EARTH_RADIUS + 500_000), velocity: vec(1200, 0, -6900) };
  const candidates = [start, { ...start, velocity: vec(-9000, 0, -8000) }, { ...start, velocity: vec(-400) },
    { ...start, velocity: vec(-Math.sqrt(2 * EARTH_GM / length(start.position))) }];
  for (const candidate of candidates) {
    const dt = inboundCrossingTime(candidate, boundary);
    assert.ok(dt > 0 && Number.isFinite(dt));
    const crossing = propagateKepler(candidate, dt);
    assert.ok(Math.abs(length(crossing.position) - boundary) < 1e-5);
    assert.ok(dot(crossing.position, crossing.velocity) < 0);
  }
  assert.equal(inboundCrossingTime({ ...start, velocity: vec(9000, 0, -8000) }, boundary), Infinity);
});

test('rails start from a continuous epoch and stop before an atmospheric passage can be skipped', () => {
  const flight = createSimulation(true);
  flight.applyCommands({ sasMode: 'retrograde' });
  for (let i = 0; i < 600; i++) flight.step();
  for (let i = 0; i < 1800; i++) flight.step({ throttle: 1 });
  assert.equal(flight.advanceRails(12_000), 0);
  flight.applyCommands({ throttle: 0 });
  const before = flight.snapshot();
  const entry = inboundCrossingTime(before, EARTH_RADIUS + ATMOSPHERE_TOP);
  const period = 2 * Math.PI * Math.sqrt(orbitalElements(before).a ** 3 / EARTH_GM);
  assert.ok(entry > 0 && entry < period);
  assert.ok(length(propagateKepler(before, period).position) - EARTH_RADIUS > ATMOSPHERE_TOP);
  flight.advanceRails(entry / 2);
  assert.ok(Math.abs(flight.advanceRails(period) - entry / 2) < 1e-8);
  const after = flight.snapshot();
  assert.deepEqual(after.fuel, before.fuel);
  assert.ok(Math.abs(after.time - before.time - entry) < 1e-8);
  assert.ok(Math.abs(after.telemetry.altitude - ATMOSPHERE_TOP) < 1e-6);
  assert.equal(flight.advanceRails(100), 0);
  for (let i = 0; i < 45_000 && !flight.snapshot().crashed; i++) flight.step();
  const impact = flight.snapshot();
  assert.equal(impact.crashed, true);
  assert.ok(Math.abs(impact.telemetry.altitude) < 1e-4);
  assert.equal(impact.telemetry.surfaceSpeed, 0);
  assert.ok(impact.maxQ > 0);
});
