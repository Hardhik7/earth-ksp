import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Scene, Vector3 } from 'three';
import { EARTH_RADIUS, PHYSICS_STEP, MOON_RADIUS } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { moonAt } from '../src/physics/bodies.js';
import { steeringRate } from '../src/physics/attitude.js';
import { groundVelocity } from '../src/physics/earthFrame.js';
import { createState, PAD_HEIGHT } from '../src/physics/state.js';
import { add, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/presets.js';
import { createRocketView } from '../src/render/rocketView.js';
import { createPlumeEffect } from '../src/render/plumeEffect.js';

const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);
const axis = q => rotate(vec(0, 1), q);
const active = s => s.vehicle.slice(s.activeStage).flatMap(stage => stage.nodes);

test('live wet mass and longitudinal CoM follow each attached tank and preserve the retained hull at separation', () => {
  const sim = createSimulation(true, compileCraft(presets[1].craft));
  const start = sim.snapshot();
  for (let i = 0; i < 1200; i++) sim.step({ throttle: 1 });
  const drained = sim.snapshot();
  assert.ok(drained.comY > start.comY && drained.wetMass < start.wetMass);
  const top = active(drained).find(p => p.type === 'pod');
  const podLocation = s => add(s.position,
    scale(axis(s.attitude), top.y - s.vehicle[s.activeStage].base - s.comY));
  sim.applyCommands({ stage: true });
  const upper = sim.snapshot();
  near(length(sub(podLocation(upper), podLocation(drained))), 0);
  assert.ok(upper.comY < drained.comY);
  for (const s of [start, drained, upper]) {
    let mass = 0, moment = 0;
    for (const p of active(s)) {
      const m = p.dryMass + (s.propellant[p.key] ?? 0) + (p.type === 'shield' ? s.ablator[p.section] : 0);
      mass += m;
      moment += m * (p.y - s.vehicle[s.activeStage].base);
    }
    near(s.wetMass, mass);
    near(s.comY, moment / mass);
  }
});

test('render origin, physical pad contact, booster nozzle positions and debris meshes use the same CoM frame', () => {
  const sim = createSimulation(false, compileCraft(presets[2].craft));
  const scene = new Scene(), draw = createRocketView(scene), jets = createPlumeEffect();
  const pad = sim.snapshot();
  draw(pad);
  scene.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(scene.children[0], true);
  near(pad.position.x + bounds.min.x, EARTH_RADIUS + PAD_HEIGHT, 1e-5);
  near(pad.position.x + pad.bottomY, EARTH_RADIUS + PAD_HEIGHT);
  near(pad.telemetry.radarAltitude, 0);
  assert.deepEqual(scene.children[0].children[0].position.toArray(), [0, 0, 0]);
  sim.step({ stage: true, throttle: 1 });
  const burn = sim.snapshot();
  jets.update(burn);
  assert.equal(jets.group.children.filter(j => j.visible).length, 3);
  for (const { part } of burn.engines) {
    const jet = jets.group.getObjectByName(part.key);
    near(jet.position.x, part.x);
    near(jet.position.z, part.z);
    near(jet.position.y, part.y - part.height / 2 - burn.comY);
  }
  sim.applyCommands({ stage: true });
  const coast = sim.snapshot();
  draw(coast);
  scene.updateMatrixWorld(true);
  for (const piece of coast.debris) {
    const booster = piece.nodes.find(p => p.type === 'srb');
    assert.equal(scene.children[0].getObjectByName(booster.key), undefined);
    const pos = scene.getObjectByName(booster.key).getWorldPosition(new Vector3());
    const expected = add(sub(piece.position, coast.position), rotate(sub(booster, piece.pivot), piece.attitude));
    near(pos.distanceTo(new Vector3(expected.x, expected.y, expected.z)), 0);
  }
  draw.dispose();
  jets.dispose();
});

test('an extended foot is the lunar contact point and leg retraction reseats the lander', () => {
  const lunar = presets.at(-1).craft;
  const vehicle = compileCraft({ core: lunar.core.slice(-6).map(p => ({ ...p, section: 0 })),
    radial: lunar.radial.filter(m => m.parent === 'lander') });
  const sim = createSimulation('lunar-orbit', vehicle);
  sim.mutateState(s => {
    s.position.x -= 100000 - s.comY - 0.4;
    s.velocity = vec(-1);
    s.legsDeployed = true;
  });
  for (let i = 0; i < 90; i++) sim.step();
  const landed = sim.snapshot();
  assert.ok(landed.landed && !landed.crashed);
  near(landed.telemetry.radarAltitude, 0);
  const scene = new Scene(), draw = createRocketView(scene);
  draw(landed);
  scene.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(scene.children[0], true);
  near(landed.relative.position.x + bounds.min.x, MOON_RADIUS, 0.001);
  draw.dispose();
  sim.applyCommands({ toggleLegs: true });
  const folded = sim.snapshot();
  near(folded.telemetry.radarAltitude, 0);
  assert.ok(length(folded.relative.position) < length(landed.relative.position));
});

test('inertia limits wheel acceleration on a wet lifter, gimbal needs thrust, and rails arrest spin', () => {
  const giant = createSimulation(true, compileCraft(presets[3].craft));
  const capsule = createSimulation(true, compileCraft({ core: [{ id: 'pod-small' }] }));
  const heavy = giant.snapshot(), light = capsule.snapshot();
  giant.step({ toggleSas: true, pitch: 1 });
  capsule.step({ toggleSas: true, pitch: 1 });
  const slow = giant.snapshot(), nimble = capsule.snapshot();
  near(slow.angularVelocity.x, 28000 * PHYSICS_STEP / heavy.inertia.x);
  near(nimble.angularVelocity.x, 28000 * PHYSICS_STEP / light.inertia.x);
  assert.ok(heavy.inertia.x > light.inertia.x * 1000);
  assert.ok(nimble.angularVelocity.x > slow.angularVelocity.x * 1000);
  const powered = createSimulation(true, heavy.vehicle);
  powered.step({ stage: true, throttle: 1, pitch: 1 });
  assert.ok(powered.snapshot().angularVelocity.x > slow.angularVelocity.x * 100);
  near(giant.advanceRails(400), 400);
  assert.deepEqual(giant.snapshot().angularVelocity, vec());
  assert.deepEqual(giant.snapshot().attitude, slow.attitude);
});

test('pod SAS settles onto moving orbit markers and handles an antiparallel reversal', () => {
  const sim = createSimulation(true, compileCraft({ core: [{ id: 'pod-small' }] }));
  for (const mode of ['prograde', 'retrograde', 'target']) {
    sim.applyCommands({ sasMode: mode });
    const initial = sim.snapshot();
    sim.step();
    assert.ok(dot(axis(initial.attitude), axis(sim.snapshot().attitude)) > 0.999);
    for (let i = 0; i < 720; i++) sim.step();
    const end = sim.snapshot();
    const direction = mode === 'target' ? sub(moonAt(end.time).position, end.position)
      : scale(end.velocity, mode === 'prograde' ? 1 : -1);
    near(dot(axis(end.attitude), unit(direction)), 1, 1e-5);
    assert.ok(length(end.angularVelocity) < 0.01);
    near(Math.hypot(...Object.values(end.attitude)), 1);
  }
});

test('a coasting wet lifter settles on target using wheel torque alone', () => {
  const sim = createSimulation(true, compileCraft(presets[2].craft));
  sim.mutateState(s => { s.attitude = rotateLocal(s.attitude, vec(1), 0.2); });
  sim.applyCommands({ sasMode: 'target' });
  const error = s => Math.acos(Math.min(1, dot(axis(s.attitude), unit(sub(moonAt(s.time).position, s.position)))));
  const start = error(sim.snapshot());
  sim.step();
  assert.ok(error(sim.snapshot()) > start * 0.999);
  for (let i = 0; i < 5400; i++) sim.step();
  const end = sim.snapshot();
  assert.ok(error(end) < 0.001);
  assert.ok(length(end.angularVelocity) < 0.001);
});

test('passive aft-fin torque follows dynamic pressure and vanishes in vacuum', () => {
  const vehicle = compileCraft({ core: [{ id: 'kerolox-small', key: 'base' }, { id: 'pod-heavy', wheelTorque: 0 }],
    radial: [{ parent: 'base', symmetry: 4, offsetY: -1, parts: ['fin'] }] });
  const state = createState(true, vehicle);
  state.sas = false;
  const rate = (h, speed) => {
    state.position = vec(EARTH_RADIUS + h);
    state.velocity = add(groundVelocity(state.position), vec(speed, 0, -0.2 * speed));
    return steeringRate(state, {}, PHYSICS_STEP);
  };
  const slow = rate(1000, 50), fast = rate(1000, 100);
  assert.ok(slow.x > 0);
  near(fast.x, 4 * slow.x);
  assert.deepEqual(rate(150000, 100), vec());
});
