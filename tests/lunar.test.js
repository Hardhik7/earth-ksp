import assert from 'node:assert/strict';
import test from 'node:test';
import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS, MOON_GM, MOON_MEAN_MOTION,
  MOON_ORBIT_RADIUS, MOON_RADIUS, MOON_SOI } from '../src/physics/constants.js';
import { inertialState, moonAt, switchPrimary } from '../src/physics/bodies.js';
import { NORTH_AXIS, groundVelocity, rotateEarth } from '../src/physics/earthFrame.js';
import { predictEncounter } from '../src/physics/encounter.js';
import { outboundCrossingTime, propagateKepler } from '../src/physics/kepler.js';
import { editNode, placeNode } from '../src/physics/maneuver.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { createSimulation, simulateFlight } from '../src/physics/simulation.js';
import { createState } from '../src/physics/state.js';
import { add, cross, dot, length, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { compileStack, presets } from '../src/rocket/builder.js';
import { engineering } from '../src/rocket/vehicle.js';

const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`);
const distance = (a, b) => length(sub(a, b));
const preset = presets.find(p => p.name === 'Lunar Mission');

function transfer(phaseOffset) {
  const state = createState(true);
  const r = EARTH_RADIUS + 200_000;
  const a = (r + MOON_ORBIT_RADIUS) / 2;
  const apoTime = Math.PI * Math.sqrt(a ** 3 / EARTH_GM);
  const phase = MOON_MEAN_MOTION * apoTime - Math.PI + phaseOffset;
  state.position = rotateEarth(vec(r), phase);
  state.velocity = rotateEarth(vec(0, 0, -Math.sqrt(EARTH_GM * (2 / r - 1 / a))), phase);
  return state;
}

test('lunar ephemeris is circular, prograde, and tidally locked at arbitrary epochs', () => {
  const period = 2 * Math.PI / MOON_MEAN_MOTION;
  near(period / 86400, 27.45, 0.02);
  for (const t of [0, period / 4, 8.61 * period]) {
    const moon = moonAt(t);
    near(length(moon.position), MOON_ORBIT_RADIUS, 1e-6);
    near(distance(moon.velocity, sub(moonAt(t + 0.5).position, moonAt(t - 0.5).position)), 0, 1e-5);
    near(distance(rotateEarth(vec(-1), moon.angle), scale(unit(moon.position), -1)), 0, 1e-12);
    near(distance(moon.position, moonAt(t + period).position), 0, 1e-5);
  }
});

test('both SOI frame changes preserve the same ECI state, fuel and epoch', () => {
  const t = 324965.7;
  const moon = moonAt(t);
  const state = { position: add(moon.position, scale(unit(vec(2, 1, -1)), MOON_SOI)),
    velocity: add(moon.velocity, vec(-730, 140, 22)), dominantBody: 'earth', fuel: 123, time: t };
  const original = inertialState(state, t);
  for (const expected of ['moon', 'earth']) {
    switchPrimary(state, t);
    assert.equal(state.dominantBody, expected);
    const actual = inertialState(state, t);
    near(distance(actual.position, original.position), 0, 1e-7);
    near(distance(actual.velocity, original.velocity), 0, 1e-11);
    assert.equal(state.fuel, 123);
    assert.equal(state.time, t);
  }
});

test('a phased TLI and its maneuver preview find the same moving-Moon encounter', () => {
  const departure = transfer(0.27);
  const hit = predictEncounter(departure, 0);
  const speed = Math.sqrt(EARTH_GM / length(departure.position));
  const dv = length(departure.velocity) - speed;
  near(dv, 3150, 20);
  const parking = { ...departure, velocity: scale(unit(departure.velocity), speed) };
  Object.assign(parking, propagateKepler(parking, -120), { time: -120 });
  const node = editNode(placeNode(parking, 0), { axis: 'prograde', value: dv });
  near(node.encounter.epoch, hit.epoch, 1e-5);
  near(distance(hit.position, moonAt(hit.epoch).position), MOON_SOI, 1e-4);
  near(hit.closest, hit.periapsis + MOON_RADIUS, 1e-8);
  const pe = propagateKepler(hit.lunar, orbitalElements(hit.lunar).pe.eta);
  near(length(pe.position) - MOON_RADIUS, hit.periapsis, 1e-5);
  const miss = predictEncounter(transfer(1.5), 0);
  assert.ok(!miss.position && miss.closest > MOON_SOI);
});

test('high warp stops before both SOI crossings on a free return and catches Earth reentry', () => {
  const departure = transfer(0.27);
  const sim = simulateFlight(departure);
  const hit = predictEncounter(departure, 0);
  near(sim.advanceRails(1e6), hit.epoch - 30, 1e-5);
  assert.equal(sim.warpInterrupted, true);
  for (let i = 0; i < 1860; i++) sim.step();
  const flyby = sim.snapshot();
  assert.equal(flyby.dominantBody, 'moon');
  const expected = propagateKepler(hit.lunar, flyby.time - hit.epoch);
  near(distance(flyby.relative.position, expected.position), 0, 0.002);
  near(distance(flyby.relative.velocity, expected.velocity), 0, 1e-7);
  const exit = outboundCrossingTime(flyby.relative, MOON_SOI);
  const exitState = propagateKepler(flyby.relative, exit);
  const eci = inertialState({ ...exitState, dominantBody: 'moon' }, flyby.time + exit);
  near(sim.advanceRails(1e6), exit - 30, 1e-6);
  assert.equal(sim.warpInterrupted, true);
  for (let i = 0; i < 1860; i++) sim.step();
  const returning = sim.snapshot();
  assert.equal(returning.dominantBody, 'earth');
  const reference = propagateKepler(eci, returning.time - flyby.time - exit);
  near(distance(reference.position, returning.position), 0, 0.002);
  near(distance(reference.velocity, returning.velocity), 0, 1e-7);
  sim.advanceRails(2e6);
  near(sim.snapshot().telemetry.altitude, ATMOSPHERE_TOP, 1e-4);
  assert.deepEqual(sim.snapshot().fuel, departure.fuel);
});

test('100 km lunar orbit coasts in vacuum at high warp and stops for an unarmed node', () => {
  const sim = createSimulation('lunar-orbit');
  const period = 2 * Math.PI * Math.sqrt((MOON_RADIUS + 100_000) ** 3 / MOON_GM);
  sim.advanceRails(period * 8.25);
  const state = sim.snapshot();
  near(state.telemetry.altitude, 100_000, 1e-6);
  near(state.telemetry.orbitalSpeed, Math.sqrt(MOON_GM / (MOON_RADIUS + 100_000)), 1e-8);
  near(length(state.telemetry.referenceVelocity), state.telemetry.orbitalSpeed, 1e-8);
  assert.equal(state.telemetry.dynamicPressure, 0);
  sim.applyCommands({ nodeEpoch: state.time + 500, editNode: { axis: 'prograde', value: 100 } });
  assert.equal(sim.burnWarpArmed, false);
  const stop = sim.snapshot().burn.warpStop;
  sim.advanceRails(100_000);
  near(sim.snapshot().time, stop, 1e-8);
  assert.equal(sim.warpInterrupted, true);
});

test('lunar landing legs permit a soft touchdown and subsequent liftoff, and hard impacts crash', () => {
  const lander = compileStack([preset.stack.at(-1)]);
  for (const [deployed, descent, safe] of [[false, 1, true], [false, 5, true], [true, 5, true], [true, 16, false]]) {
    const state = createState('lunar-orbit', lander);
    state.position = vec(MOON_RADIUS + 0.1);
    state.velocity = add(groundVelocity(state.position, 'moon'), vec(-descent));
    const sim = simulateFlight(state);
    if (deployed) sim.applyCommands({ toggleLegs: true });
    sim.applyCommands({ armChutes: true });
    for (let i = 0; i < 10; i++) sim.step();
    const ground = sim.snapshot();
    near(ground.telemetry.altitude, 0, 1e-7);
    assert.equal(ground.crashed, !safe);
    assert.equal(ground.landed, safe);
    assert.equal(ground.heatFlux, 0);
    assert.equal(ground.chute.phase, 'armed');
    if (safe) {
      assert.equal(ground.mission.result, null);
      near(ground.telemetry.surfaceSpeed, 0, 1e-9);
      sim.step({ throttle: 1 });
      assert.ok(!sim.snapshot().landed && sim.snapshot().telemetry.altitude > 0);
    }
  }
});

test('lunar rails stop at the first surface contact during a long warp step', () => {
  const state = createState('lunar-orbit');
  state.velocity = scale(state.velocity, 0.93);
  const sim = simulateFlight(state);
  const period = 2 * Math.PI * Math.sqrt(orbitalElements(state).a ** 3 / MOON_GM);
  assert.ok(length(propagateKepler(state, period).position) > MOON_RADIUS);
  const dt = sim.advanceRails(period * 20);
  assert.ok(dt > 0 && dt < period);
  const contact = sim.snapshot();
  near(contact.telemetry.altitude, 0, 1e-6);
  assert.equal(contact.crashed, false);
  near(distance(contact.relative.velocity, propagateKepler(state, dt).velocity), 0, 1e-8);
  sim.step();
  const impact = sim.snapshot();
  assert.equal(impact.mission.result, 'Crash');
  near(impact.mission.impactSpeed, contact.telemetry.surfaceSpeed, 1e-6);
});

test('Lunar Mission carries a powered, recoverable lander within its launch delta-v budget', () => {
  const vehicle = compileStack(preset.stack);
  const stats = engineering(vehicle);
  assert.ok(stats.totalDeltaV >= 15500 && stats.totalDeltaV <= 16500);
  assert.ok(stats.twr > 1 && vehicle.length >= 3);
  const lander = vehicle.at(-1);
  assert.ok(lander.engine && lander.legs && lander.shield && lander.chutes);
});

test('Moon orbits prograde in Earth equatorial plane and receives an in-plane LEO TLI burn', () => {
  const period = 2 * Math.PI / MOON_MEAN_MOTION;
  const padPos = vec(EARTH_RADIUS);
  const padNormal = unit(cross(padPos, groundVelocity(padPos, 'earth')));
  const leo = createState(true);
  const leoNormal = unit(cross(leo.position, leo.velocity));
  near(dot(leoNormal, NORTH_AXIS), 1, 1e-15);
  near(dot(padNormal, NORTH_AXIS), 1, 1e-15);

  for (let i = 0; i <= 64; i++) {
    const moon = moonAt(period * i / 64 - period / 7);
    near(dot(moon.position, NORTH_AXIS), 0, 1e-9);
    near(dot(moon.velocity, NORTH_AXIS), 0, 1e-12);
    const lunarNormal = unit(cross(moon.position, moon.velocity));
    near(dot(lunarNormal, NORTH_AXIS), 1, 1e-15);
    near(dot(lunarNormal, leoNormal), 1, 1e-15);
  }

  const lunarStart = createState('lunar-orbit');
  near(dot(lunarStart.position, NORTH_AXIS), 0, 1e-9);
  near(dot(unit(cross(lunarStart.position, lunarStart.velocity)), NORTH_AXIS), 1, 1e-15);
  const lunarEci = inertialState(lunarStart, 0);
  near(dot(lunarEci.position, NORTH_AXIS), 0, 1e-9);
  near(dot(unit(cross(lunarEci.position, lunarEci.velocity)), NORTH_AXIS), 1, 1e-15);

  const r = length(leo.position);
  const a = (r + MOON_ORBIT_RADIUS) / 2;
  const vCirc = Math.sqrt(EARTH_GM / r);
  const dv = Math.sqrt(EARTH_GM * (2 / r - 1 / a)) - vCirc;
  const transferTime = Math.PI * Math.sqrt(a ** 3 / EARTH_GM);
  const phase = ((MOON_MEAN_MOTION * transferTime - Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const departureEpoch = phase / (vCirc / r - MOON_MEAN_MOTION);
  const node = editNode(placeNode(leo, departureEpoch), { axis: 'prograde', value: dv });
  assert.ok(node.encounter?.position, 'Expected equatorial prograde TLI burn from LEO to intersect Moon SOI');
  near(dot(node.encounter.position, NORTH_AXIS), 0, 1e-6);
  near(dot(node.encounter.lunar.position, NORTH_AXIS), 0, 1e-6);
  near(dot(node.encounter.lunar.velocity, NORTH_AXIS), 0, 1e-9);

  const tliSim = simulateFlight({ ...node.postBurn, dominantBody: 'earth', vehicle: leo.vehicle,
    fuel: [...leo.fuel], solids: [...leo.solids], ablator: [...leo.ablator],
    skinTemperature: [...leo.skinTemperature], chute: { ...leo.chute },
    mission: { ...leo.mission }, attitude: leo.attitude, angularVelocity: leo.angularVelocity,
    activeStage: 0, throttle: 0, sas: true, sasMode: 'stability', velocityMode: 'auto',
    landed: false, crashed: false, time: departureEpoch, debris: [] });
  tliSim.advanceRails(1e6);
  assert.equal(tliSim.warpInterrupted, true);
  for (let i = 0; i < 2400 && tliSim.snapshot().dominantBody === 'earth'; i++) tliSim.step();
  const captured = tliSim.snapshot();
  assert.equal(captured.dominantBody, 'moon');
  assert.ok(length(captured.relative.position) <= MOON_SOI);
  near(dot(captured.position, NORTH_AXIS), 0, 1e-6);
  near(dot(unit(cross(captured.position, captured.velocity)), NORTH_AXIS), 1, 1e-12);
});
