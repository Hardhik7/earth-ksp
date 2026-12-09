import assert from 'node:assert/strict';
import test from 'node:test';
import { bodyRadius } from '../src/physics/bodies.js';
import { EARTH_RADIUS } from '../src/physics/constants.js';
import { groundVelocity } from '../src/physics/earthFrame.js';
import { resolveContact, updateChute, updateThermal } from '../src/physics/recovery.js';
import { createSimulation } from '../src/physics/simulation.js';
import { createState, groundRadius } from '../src/physics/state.js';
import { add, length, sub, vec } from '../src/physics/vectors.js';
import { supportDepth } from '../src/rocket/massProperties.js';
import { compileStack, presets } from '../src/rocket/builder.js';
import { attachedDryMass, engineering } from '../src/rocket/vehicle.js';
import { createControls } from '../src/ui/controls.js';
import { createRecoveryHud } from '../src/ui/recoveryHud.js';
import { createSmokeEffect } from '../src/render/smokeEffect.js';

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

test('main chute rates vertical and horizontal impact separately and resting craft are spared', () => {
  const s = capsule();
  descent(s, 2, 12);
  s.velocity.y = 6.5;
  s.chute = { phase: 'main', inflation: 1 };
  resolveContact(s, 0);
  assert.equal(s.mission.result, 'Safe Touchdown');
  s.velocity.y += 0.001;
  s.chute = { phase: 'main', inflation: 1 };
  resolveContact(s, 0);
  assert.equal(s.mission.result, 'Safe Touchdown');
  s.landed = false;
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
  assert.deepEqual(end.chute, { phase: 'packed', inflation: 0 });
  assert.ok(end.ablator.at(-1) > 0 && end.ablator.at(-1) < 260);
  assert.ok(end.mission.orbitAchieved && end.mission.peakHeating > 1e6 && end.mission.peakG > 1);
  flight.step({ throttle: 1, stage: true });
  const after = flight.snapshot();
  assert.notDeepEqual(after.debris[0].position, end.debris[0].position);
  assert.ok(after.time > end.time);
  assert.deepEqual(after.mission, end.mission);
  assert.equal(after.throttle, 1);
  assert.equal(after.activeStage, end.activeStage);
  assert.equal(JSON.parse(JSON.stringify(end)).mission.result, end.mission.result);
});

test('removing the heatshield in the VAB causes burnup on the same retrograde return', () => {
  const stack = presets[1].stack.map(parts => parts.filter(id => id !== 'shield'));
  const flight = orbitalReturn(stack);
  const end = flyToResult(flight);
  assert.equal(end.mission.result, 'Reentry Burnup');
  assert.ok(end.crashed && end.telemetry.altitude > 0 && end.skinTemperature.at(-1) > 1150);
  assert.ok(end.debris.length > 2);
  flight.applyCommands({ throttle: 1, stage: true });
  flight.step();
  const after = flight.snapshot();
  assert.ok(after.time > end.time);
  assert.deepEqual(after.mission, end.mission);
  assert.equal(after.throttle, 0);
  assert.equal(after.activeStage, end.activeStage);
});

function nearTouchdown(body, speed, { ignite = true, inverted = false, vehicle, legs = body === 'moon' } = {}) {
  const moon = body === 'moon';
  if (moon) vehicle ??= compileStack([presets.at(-1).stack.at(-1)]);
  const flight = createSimulation(moon ? 'lunar-orbit' : false, vehicle);
  if (ignite) flight.applyCommands({ stage: true });
  flight.mutateState(s => {
    s.landed = false;
    s.legsDeployed = legs;
    if (inverted) s.attitude = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
    s.position = vec(bodyRadius(body));
    s.position.x = groundRadius(s.position, s.time, body) + supportDepth(s) + 0.01;
    s.velocity = add(groundVelocity(s.position, body), vec(-speed));
  });
  return flight;
}

function recoveryUi(t, flight) {
  const elements = new Map(), events = {};
  globalThis.document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { addEventListener() {} });
    return elements.get(id);
  } };
  globalThis.window = { addEventListener(type, handler) { events[type] = handler; } };
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  let freeCam = false;
  const controls = createControls({
    inBuilder: () => false, isVehicleLost: () => flight.crashed,
    toggleFreeCam: () => { freeCam = !freeCam; },
  });
  return {
    controls, elements, draw: createRecoveryHud(() => {}, () => {}, () => {}),
    press: code => events.keydown({ code, target: null, preventDefault() {} }),
    isFreeCam: () => freeCam,
  };
}

const bareStack = presets[0].stack[0];
for (const [body, speed] of ['earth', 'moon'].flatMap(body => [1, 6.5].map(speed => [body, speed]))) {
  test(`${body} bare ${speed} m/s hop keeps controls live and clears the banner on liftoff`, t => {
    const flight = nearTouchdown(body, -speed, { vehicle: compileStack([bareStack]), legs: false });
    const ui = recoveryUi(t, flight);
    const before = flight.snapshot();
    assert.ok(before.vehicle.every(stage => !stage.legs && !stage.chutes));
    for (let i = 0; i < 600 && !flight.snapshot().landed && !flight.crashed; i++) flight.step();
    const landed = flight.snapshot();
    ui.draw(landed);
    assert.ok(landed.landed && !landed.crashed);
    assert.ok(Math.abs(landed.mission.impactSpeed - speed) < 0.12);
    assert.equal(landed.debris.length, 0);
    assert.ok(Math.abs(landed.telemetry.radarAltitude) < 1e-7);
    assert.deepEqual(landed.ignited, before.ignited);
    assert.deepEqual(landed.propellant, before.propellant);
    assert.equal(ui.elements.get('mission-status').textContent, 'Landed');
    assert.equal(ui.elements.get('mission-outcome').textContent, 'Safe Touchdown');
    assert.equal(ui.elements.get('summary-vab').textContent, 'Recover / VAB');
    assert.equal(ui.elements.get('mission-summary').hidden, false);
    flight.step({}, 1);
    const settled = flight.snapshot();
    assert.ok(settled.landed && settled.telemetry.surfaceSpeed < 1e-9);
    assert.notDeepEqual(settled.relative.position, landed.relative.position);
    ui.press('KeyT');
    flight.step(ui.controls.read().commands);
    assert.equal(flight.snapshot().sas, !landed.sas);
    ui.press('KeyZ');
    flight.step(ui.controls.read().commands);
    const airborne = flight.snapshot();
    assert.ok(airborne.telemetry.peakTwr > 1);
    assert.ok(!airborne.landed && airborne.liquidThrust > 0 && airborne.telemetry.radarAltitude > 0);
    assert.equal(airborne.mission.result, null);
    ui.draw(airborne);
    assert.equal(ui.elements.get('mission-summary').hidden, true);
  });
}

for (const body of ['earth', 'moon']) {
  test(`${body} legs protect at 10.5 m/s and fail at 16 m/s`, () => {
    for (const [speed, legs, safe] of [[10.5, false, false], [10.5, true, true], [16, true, false]]) {
      const vehicle = compileStack([legs ? [...bareStack, 'legs'] : bareStack]);
      const flight = nearTouchdown(body, speed, { vehicle, legs });
      flight.step();
      const touchdown = flight.snapshot();
      assert.ok(Math.abs(touchdown.mission.impactSpeed - speed) < 0.05);
      assert.equal(touchdown.landed, safe);
      assert.equal(touchdown.crashed, !safe);
      assert.equal(touchdown.debris.length === 0, safe);
    }
  });
}

test('Space can ignite an unused stage after a safe touchdown', t => {
  const flight = nearTouchdown('moon', 1, { ignite: false });
  const ui = recoveryUi(t, flight);
  flight.step();
  flight.mutateState(s => { s.manualStaging = true; });
  flight.step({ throttle: 1 });
  assert.equal(flight.snapshot().landed, true);
  ui.press('Space');
  flight.step(ui.controls.read().commands);
  assert.equal(flight.snapshot().landed, false);
});

test('staging SRBs after touchdown lifts off with the throttle closed', () => {
  const vehicle = compileStack([[...presets[0].stack[0], 'srb']]);
  const flight = nearTouchdown('earth', 1, { ignite: false, vehicle });
  flight.step();
  assert.equal(flight.snapshot().landed, true);
  flight.step({ stage: true });
  const ascent = flight.snapshot();
  assert.ok(!ascent.landed && ascent.solidThrust > 0 && ascent.telemetry.radarAltitude > 0);
  assert.equal(ascent.throttle, 0);
});

test('hard impact scatters tumbling debris, emits dust, and leaves time and Free-Cam running', t => {
  const flight = nearTouchdown('earth', 80);
  const ui = recoveryUi(t, flight);
  const smoke = createSmokeEffect();
  t.after(() => smoke.dispose());
  flight.step();
  const crash = flight.snapshot();
  assert.ok(crash.crashed && !crash.landed);
  assert.ok(crash.debris.length > 1);
  assert.ok(crash.debris.every(piece => length(piece.angularVelocity) > 0));
  assert.ok(length(sub(crash.debris[0].velocity, crash.debris[1].velocity)) > 1);
  ui.draw(crash);
  assert.equal(ui.elements.get('mission-status').textContent, 'Vehicle Lost');
  assert.equal(ui.elements.get('summary-vab').textContent, 'Return to VAB');
  smoke.update(crash);
  assert.ok(smoke.getActiveCount() > 0);
  for (const key of ['KeyZ', 'Space', 'KeyT', 'KeyW', 'F8']) ui.press(key);
  assert.equal(ui.isFreeCam(), true);
  const input = ui.controls.read();
  assert.deepEqual(input.commands, {});
  assert.equal(input.axes.pitch, 0);
  flight.step({ throttle: 1, stage: true, toggleSas: true, pitch: 1 });
  const after = flight.snapshot();
  assert.ok(after.time > crash.time);
  assert.equal(after.throttle, 0);
  assert.equal(after.actionIndex, crash.actionIndex);
  assert.equal(after.sas, crash.sas);
  assert.ok(after.debris.some((piece, i) => length(sub(piece.position, crash.debris[i].position)) > 0));
});

test('an inverted contact destroys the craft even at low descent speed', () => {
  const flight = nearTouchdown('earth', 1, { inverted: true });
  flight.step();
  assert.equal(flight.snapshot().crashed, true);
});
