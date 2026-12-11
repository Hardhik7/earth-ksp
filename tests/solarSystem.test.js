import test from 'node:test';
import assert from 'node:assert/strict';
import { AU, atmosphereDensity, bodies, heliocentricState, parentState, transferPhase } from '../src/physics/solarSystem.js';
import { switchPrimary } from '../src/physics/soi.js';
import { soiCrossingTime } from '../src/physics/encounter.js';
import { propagateKepler } from '../src/physics/kepler.js';
import { closestApproach } from '../src/physics/rendezvous.js';
import { createSimulation } from '../src/physics/simulation.js';
import { groundVelocity } from '../src/physics/earthFrame.js';
import { add, dot, length, scale, sub, unit, vec } from '../src/physics/vectors.js';

function near(value, expected, tolerance) {
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} vs ${expected} (tolerance ${tolerance})`);
}
const references = [
  ['venus', 0.723, 35020, 6.16e8], ['earth', 1, 29785, 9.25e8], ['mars', 1.524, 24130, 5.77e8],
];
test('circular ephemerides retain physical radii, speeds and direction at positive and negative epochs', () => {
  for (const time of [-4e10, -123.456, 0, 4e6, 1e11]) {
    assert.equal(length(heliocentricState('sun', time).position), 0);
    assert.equal(length(heliocentricState('sun', time).velocity), 0);
    for (const [id, a, speed, soi] of references) {
      const { position, velocity } = heliocentricState(id, time);
      near(length(position) / AU, a, 0.0005);
      near(length(velocity), speed, 10);
      near(dot(unit(position), unit(velocity)), 0, 1e-14);
      near(bodies[id].soi, soi, 1e6);
      const before = heliocentricState(id, time - 1).position;
      const after = heliocentricState(id, time + 1).position;
      near(length(sub(scale(sub(after, before), 0.5), velocity)), 0, 0.001);
    }
    const moon = heliocentricState('moon', time);
    near(length(sub(moon.position, heliocentricState('earth', time).position)), bodies.moon.a, 0.0001);
  }
});

function solarCraft(state, t) {
  const primary = heliocentricState(state.dominantBody, t);
  return { position: add(state.position, primary.position), velocity: add(state.velocity, primary.velocity) };
}
for (const [id] of references) {
  test(id + ' entry and escape preserve heliocentric state and solar specific energy', () => {
    const time = 1.23456789e7;
    const craft = { dominantBody: id, position: scale(unit(vec(-3, 1, 4)), bodies[id].soi),
      velocity: vec(-2420, 54, 180) };
    const original = solarCraft(craft, time);
    for (const next of ['sun', id]) {
      switchPrimary(craft, time);
      assert.equal(craft.dominantBody, next);
      const actual = solarCraft(craft, time);
      near(length(sub(actual.position, original.position)), 0, 0.0001);
      near(length(sub(actual.velocity, original.velocity)), 0, 1e-9);
      const energy = s => dot(s.velocity,s.velocity)/2 - bodies.sun.mu/length(s.position);
      near(energy(actual), energy(original), 1e-5);
    }
  });
}

for (const [id, rho, height, top] of [['venus', 65, 15900, 250000], ['mars', 0.02, 11100, 125000]]) {
  test(id + ' density, pressure and solid-surface landing use the local primary', () => {
    near(atmosphereDensity(id, -20), rho, 0);
    near(atmosphereDensity(id, height), rho / Math.E, 1e-12);
    assert.ok(atmosphereDensity(id, top - 1) > 0);
    assert.equal(atmosphereDensity(id, top), 0);
    assert.equal(atmosphereDensity(id, top + 1e5), 0);
    const sim = createSimulation('mars-orbit');
    sim.mutateState(s => {
      s.dominantBody = id;
      s.position = vec(bodies[id].radius + height);
      s.velocity = add(groundVelocity(s.position,id), vec(-200));
    });
    near(sim.snapshot().telemetry.dynamicPressure, 20000 * rho / Math.E, 1e-7);
    sim.mutateState(s => {
      s.position = vec(bodies[id].radius + 1);
      s.velocity = add(groundVelocity(s.position,id), vec(-1));
      s.cheats.unbreakable = true;
    });
    sim.step({}, 1);
    const landed = sim.snapshot();
    assert.ok(landed.landed);
    near(landed.telemetry.radarAltitude, 0, 1e-7);
    assert.equal(landed.mission.result, 'Safe Touchdown');
  });
}

test('Mars orbit starts at 300 km and stays circular across a long rails step', () => {
  const sim = createSimulation('mars-orbit');
  for (const dt of [0, 500000]) {
    near(sim.advanceRails(dt), dt, 1e-6);
    const s = sim.snapshot();
    assert.equal(s.dominantBody, 'mars');
    near(s.telemetry.altitude, 300000, 1e-6);
    near(s.telemetry.orbitalSpeed, 3410, 5);
    near(s.relative.position.y, 0, 0);
    near(s.telemetry.dynamicPressure, 0, 0);
  }
});

for (const id of ['mars','venus']) {
  test('a full Hohmann transfer warp finds ' + id + ' between endpoints and hands off in flight', () => {
    const phase = transferPhase(id, 0);
    near(phase.ideal * 180 / Math.PI, id === 'mars' ? 44 : -54, 1);
    const n = body => 2 * Math.PI / bodies[body].orbitalPeriod;
    const launch = (phase.ideal - phase.current) / (n(id) - n('earth'));
    const departure = parentState('earth', launch);
    const a = (AU + bodies[id].a) / 2;
    const transit = Math.PI * Math.sqrt(a ** 3 / bodies.sun.mu);
    const craft = { dominantBody: 'sun', position: departure.position,
      velocity: scale(unit(departure.velocity), Math.sqrt(bodies.sun.mu * (2 / AU - 1 / a))) };
    const coast = 7 * 86400;
    const start = propagateKepler(craft, coast);
    const epoch = launch + coast;
    const crossing = soiCrossingTime(start, epoch, transit * 1.3);
    assert.ok(crossing < transit - coast && crossing > 0.8 * transit - coast);
    const target = { ...parentState(id, epoch), dominantBody: 'sun' };
    near(closestApproach(start, target).distance, 0, 2);
    const sim = createSimulation(true);
    sim.mutateState(s => Object.assign(s, start, { time: epoch }));
    near(sim.advanceRails(transit * 1.3), crossing - 30, 0.0001);
    sim.step({}, 31);
    assert.equal(sim.snapshot().dominantBody, id);
  });
}

for (const [id] of references) {
  test(id + ' escape splits rails and switches to Sun gravity during flight', () => {
    const sim = createSimulation(true);
    const speed = 2500;
    sim.mutateState(s => Object.assign(s, {
      dominantBody: id, position: vec(0, bodies[id].soi - speed * 60, 0),
      velocity: vec(100, speed, 0), time: 3e7,
    }));
    const before = sim.snapshot();
    const exit = soiCrossingTime(before.relative, before.time, 400);
    near(sim.advanceRails(400), exit - 30, 1e-6);
    sim.step({}, 31);
    const after = sim.snapshot();
    assert.equal(after.dominantBody, 'sun');
    near(after.wetMass, before.wetMass, 0);
    near(sim.advanceRails(86400), 86400, 1e-6);
  });
}
