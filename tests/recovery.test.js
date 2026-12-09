import assert from 'node:assert/strict';
import test from 'node:test';
import { EARTH_RADIUS } from '../src/physics/constants.js';
import { groundVelocity } from '../src/physics/earthFrame.js';
import { resolveContact, updateChute, updateThermal } from '../src/physics/recovery.js';
import { createSimulation } from '../src/physics/simulation.js';
import { createState } from '../src/physics/state.js';
import { compileStack, presets } from '../src/rocket/builder.js';
import { attachedDryMass, engineering } from '../src/rocket/vehicle.js';

function orbitalReturn(stack) {
  const flight = createSimulation(true, compileStack(stack));
  flight.applyCommands({ sasMode: 'retrograde', armChutes: true });
  for (let i = 0; i < 600; i++) flight.step();
  for (let i = 0; i < 1800; i++) flight.step({ throttle: 1 });
  flight.applyCommands({ stage: true, throttle: 0 });
  flight.applyCommands({ stage: true });
  assert.ok(flight.advanceRails(20000) > 0);
  return flight;
}

function flyToResult(flight) {
  for (let i = 0; i < 90000; i++) {
    flight.step();
    if (i % 100 === 0 && flight.snapshot().mission.result) break;
  }
  return flight.snapshot();
}

function capsule(shielded = true) {
  const parts = shielded ? ['shield', 'orbital-pod', 'chutes'] : ['orbital-pod', 'chutes'];
  return createState(true, compileStack([parts]));
}

function descent(state, altitude, speed) {
  state.position = { x: EARTH_RADIUS + altitude, y: 0, z: 0 };
  state.velocity = { ...groundVelocity(state.position), x: -speed };
}

test('orbital presets carry recovery equipment and at least 9600 m/s', () => {
  for (const preset of presets.slice(1)) {
    const vehicle = compileStack(preset.stack);
    const pod = vehicle.at(-1);
    assert.ok(pod.shield.ablator > 0 && pod.chutes);
    assert.ok(engineering(vehicle).totalDeltaV >= 9600);
  }
});

test('only the windward ablator protects the capsule inside the 35 degree cone', () => {
  for (const [shielded, angle, survives] of [[true, 34, true], [true, 36, false], [false, 0, false]]) {
    const s = capsule(shielded);
    const tilt = (-90 + angle) * Math.PI / 360;
    s.attitude = { x: 0, y: 0, z: Math.sin(tilt), w: Math.cos(tilt) };
    descent(s, 45000, 7200);
    const initialMass = attachedDryMass(0, s.fuel, s.vehicle, s.solids, s.ablator);
    for (let i = 0; i < 6000 && !s.mission.result; i++) updateThermal(s, 1 / 60);
    const mass = attachedDryMass(0, s.fuel, s.vehicle, s.solids, s.ablator);
    assert.equal(s.mission.result, survives ? null : 'Reentry Burnup');
    if (survives) assert.ok(s.ablator[0] > 0 && mass < initialMass);
    else assert.equal(mass, initialMass);
  }
});

test('exhausting the liner exposes the skin for the rest of the heating interval', () => {
  const s = capsule();
  descent(s, 45000, 7200);
  s.ablator[0] = 0.001;
  for (let i = 0; i < 6000 && !s.mission.result; i++) updateThermal(s, 1 / 60);
  assert.equal(s.ablator[0], 0);
  assert.equal(s.mission.result, 'Reentry Burnup');
});

test('chutes require arming, descent, and both speed and altitude gates', () => {
  const s = capsule();
  function check(height, speed, phase) {
    descent(s, height, speed);
    updateChute(s, 1 / 60);
    assert.equal(s.chute.phase, phase);
  }
  check(2000, 70, 'packed');
  s.chute.phase = 'armed';
  check(7500, -100, 'armed');
  check(8001, 300, 'armed');
  check(7800, 650, 'armed');
  check(7800, 640, 'drogue');
  for (let i = 0; i < 200; i++) updateChute(s, 1 / 60);
  check(2501, 100, 'drogue');
  check(2490, 280, 'drogue');
  check(2490, 279, 'main');
  assert.ok(s.chute.inflation > 0 && s.chute.inflation < 0.01);
});

test('touchdown rating uses total surface-relative speed at contact', () => {
  const s = capsule();
  descent(s, 2, 0);
  s.velocity.y = 12;
  resolveContact(s, 0);
  assert.equal(s.mission.result, 'Safe Touchdown');
  s.velocity.y += 0.001;
  resolveContact(s, 0);
  assert.equal(s.mission.result, 'Crash');
});

test('orbital deorbit burn, capsule separation and armed retrograde return end at canopy terminal speed', () => {
  const flight = orbitalReturn(presets[1].stack);
  const pod = flight.snapshot();
  assert.equal(pod.debris.length, 2);
  assert.equal(pod.vehicle.at(-1).engine, undefined);
  assert.equal(pod.ablator.at(-1), 260);
  const end = flyToResult(flight);
  assert.equal(end.mission.result, 'Safe Splashdown');
  assert.ok(end.mission.impactSpeed >= 6 && end.mission.impactSpeed <= 8);
  assert.equal(end.chute.phase, 'main');
  assert.ok(end.ablator.at(-1) > 0 && end.ablator.at(-1) < 260);
  assert.ok(end.mission.orbitAchieved && end.mission.peakHeating > 1e6 && end.mission.peakG > 1);
  flight.step({ throttle: 1, stage: true });
  const after = flight.snapshot();
  assert.notDeepEqual(after.debris[0].position, end.debris[0].position);
  assert.ok(after.time > end.time);
  assert.deepEqual(after.mission, end.mission);
  assert.equal(after.throttle, 0);
  assert.equal(after.activeStage, end.activeStage);
  assert.equal(JSON.parse(JSON.stringify(end)).mission.result, end.mission.result);
});

test('removing the heatshield in the VAB causes burnup on the same retrograde return', () => {
  const stack = presets[1].stack.map(parts => parts.filter(id => id !== 'shield'));
  const flight = orbitalReturn(stack);
  const end = flyToResult(flight);
  assert.equal(end.mission.result, 'Reentry Burnup');
  assert.ok(end.crashed && end.telemetry.altitude > 0 && end.skinTemperature.at(-1) > 1150);
  flight.applyCommands({ throttle: 1, stage: true });
  flight.step();
  const after = flight.snapshot();
  assert.ok(after.time > end.time);
  assert.deepEqual(after.mission, end.mission);
  assert.equal(after.throttle, 0);
  assert.equal(after.activeStage, end.activeStage);
});
