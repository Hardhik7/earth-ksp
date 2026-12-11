import assert from 'node:assert/strict';
import test from 'node:test';
import { PHYSICS_STEP, SURFACE_GRAVITY } from '../src/physics/constants.js';
import { craftPort, dockingScreenBasis, stationPort } from '../src/physics/docking.js';
import { createSimulation } from '../src/physics/simulation.js';
import { add, dot, length, rotate, rotateLocal, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/presets.js';
import { createControls } from '../src/ui/controls.js';
import { Box3, Vector3 } from 'three';
import { createCamera } from '../src/render/camera.js';
import { stationMesh } from '../src/render/stationMesh.js';
import { partMeshes } from '../src/render/partMeshes.js';
import { createRcsEffect } from '../src/render/rcsEffect.js';

const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);
const exhaust = 240 * SURFACE_GRAVITY;
const directions = { H: vec(0, 1), N: vec(0, -1), I: vec(0, 0, -1), K: vec(0, 0, 1), J: vec(-1), L: vec(1) };

function keyboard(t, sim) {
  const events = {};
  const old = globalThis.window;
  globalThis.window = { addEventListener(type, cb) { events[type] = cb; } };
  t.after(() => { if (old) globalThis.window = old; else delete globalThis.window; });
  let resets = 0;
  const controls = createControls({ inBuilder: () => false, reset: () => resets++, isDockingMode: () => sim?.dockingMode });
  return { controls, resets: () => resets, key(code, shiftKey = false) {
    let prevented = false;
    events.keydown({ code, shiftKey, preventDefault() { prevented = true; } });
    return prevented;
  } };
}

function vacuum() {
  const sim = createSimulation('rendezvous');
  sim.targets.setStation(false);
  sim.mutateState(s => {
    s.cheats.gravityMultiplier = 0;
    s.velocity = vec();
    s.attitude = rotateLocal(s.attitude, vec(1, 2, 3), 0.47);
  });
  return sim;
}

test('Dock is available only with a selected station or peer and target loss restores flight controls', t => {
  const sim = vacuum();
  const { controls, key } = keyboard(t, sim);
  const toggleDock = () => sim.applyCommands({ toggleDockingMode: true });
  toggleDock();
  const untargeted = sim.snapshot();
  assert.equal(untargeted.dockingModeAvailable, false);
  assert.equal(untargeted.dockingMode, false);
  assert.equal(untargeted.rcs, false);
  assert.equal(key('ArrowUp'), false);
  let peer = { peerId: 'peer', position: vec(7e6), velocity: vec() };
  const targets = [
    { select: () => sim.targets.setStation(true), clear: () => sim.targets.setStation(false) },
    { select: () => sim.targets.trackPeers(() => peer), clear: () => { peer = null; } },
  ];
  for (const { select, clear } of targets) {
    select();
    assert.equal(sim.snapshot().dockingModeAvailable, true);
    if (sim.snapshot().rcs) sim.applyCommands({ toggleRcs: true });
    toggleDock();
    assert.equal(sim.snapshot().dockingMode, true); assert.equal(sim.snapshot().rcs, true);
    toggleDock();
    assert.equal(sim.snapshot().dockingMode, false); assert.equal(sim.snapshot().rcs, true);
    toggleDock(); key('KeyW');
    assert.equal(controls.read().axes.pitch, 0);
    clear();
    const { axes } = controls.read();
    assert.equal(axes.pitch, 1); assert.equal(axes.translation, undefined);
    const cleared = sim.snapshot();
    assert.equal(cleared.dockingModeAvailable, false); assert.equal(cleared.dockingMode, false);
    controls.reset();
  }
});

for (const [code, direction, axis, side] of [
  ['KeyW', vec(0, 0, -1), 'z', 1], ['KeyS', vec(0, 0, 1), 'z', -1],
  ['KeyA', vec(1), 'x', -1], ['KeyD', vec(-1), 'x', 1],
  ['ArrowUp', vec(0, 1), 'y', -1], ['ArrowDown', vec(0, -1), 'y', 1],
]) {
  test(`${code} translates with Dock on, fires the matching jet, and leaves SAS holding attitude`, t => {
    const sim = vacuum();
    const { controls, key } = keyboard(t, sim);
    sim.targets.trackPeers(() => ({ peerId: 'peer', position: vec(7e6), velocity: vec() }));
    sim.applyCommands({ toggleDockingMode: true });
    const start = sim.snapshot();
    const effect = createRcsEffect(start.vehicle);
    t.after(() => effect.dispose());
    assert.equal(key(code), true);
    const { axes } = controls.read();
    assert.equal(axes.pitch, 0);
    assert.equal(axes.yaw, 0);
    assert.deepEqual(axes.translation, direction);
    sim.step(axes);
    const end = sim.snapshot();
    assert.deepEqual(end.angularVelocity, vec());
    assert.deepEqual(end.holdAttitude, start.attitude);
    assert.deepEqual(end.rcsFiring, direction);
    assert.ok(length(end.velocity) > 0);
    effect.update(end, false);
    assert.equal(effect.group.visible, true);
    const visible = effect.group.children.filter(puff => puff.visible);
    assert.ok(visible.length > 0);
    const center = end.vehicle[end.activeStage].base + end.comY;
    const moduleY = end.vehicle[end.activeStage].nodes.find(part => part.rcsThrust).y - center;
    for (const puff of visible) assert.equal(Math.sign(puff.position[axis] - (axis === 'y' ? moduleY : 0)), side);
    const rollKey = code === 'ArrowDown' ? 'KeyE' : 'KeyQ';
    key(rollKey);
    assert.equal(controls.read().axes.roll, rollKey === 'KeyQ' ? 1 : -1);
  });
}

for (const [key, direction] of Object.entries(directions)) {
  test(key + ' translates in the rolled craft frame and consumes the predicted RCS impulse', t => {
    const { controls, key: press } = keyboard(t);
    press('Key' + key);
    const axes = controls.read().axes;
    assert.deepEqual(axes.translation, direction);
    for (const fine of [false, true]) {
      const sim = vacuum(), start = sim.snapshot();
      sim.step(axes);
      assert.deepEqual(sim.snapshot().velocity, vec());
      assert.equal(sim.snapshot().monopropellant.remaining, start.monopropellant.capacity);
      press('KeyR');
      if (fine) press('CapsLock');
      sim.applyCommands(controls.read().commands);
      sim.step(axes, 0.25);
      const end = sim.snapshot(), thrust = 1200 * (fine ? 0.25 : 1);
      const burned = thrust / exhaust * 0.25;
      near(start.wetMass - end.wetMass, burned);
      near(start.monopropellant.remaining - end.monopropellant.remaining, burned);
      const dv = exhaust * Math.log(start.wetMass / end.wetMass);
      near(length(sub(end.velocity, scale(rotate(direction, start.attitude), dv))), 0);
      assert.deepEqual(end.fuel, start.fuel);
    }
  });
}

test('multi-axis RCS and manual rotation coexist, Shift+R exclusively resets', t => {
  const input = keyboard(t), sim = vacuum();
  for (const key of ['R', 'W', 'Q', 'H', 'L']) input.key('Key' + key);
  const { commands, axes } = input.controls.read();
  assert.deepEqual(axes.translation, vec(1, 1, 0));
  sim.applyCommands(commands);
  sim.step(axes);
  const s = sim.snapshot();
  assert.ok(s.angularVelocity.x > 0 && s.angularVelocity.y > 0);
  assert.ok(length(s.velocity) > 0);
  assert.equal(input.resets(), 0);
  input.key('KeyR', true);
  assert.equal(input.resets(), 1);
  assert.deepEqual(input.controls.read().commands, {});
});

test('mid-step RCS exhaustion stops thrust and preserves remaining mass and velocity', () => {
  const sim = vacuum(), fuel = 0.001;
  sim.mutateState(s => {
    const part = s.vehicle[0].nodes.find(p => p.rcsThrust);
    s.propellant[part.key] = fuel;
    s.rcs = true;
  });
  const start = sim.snapshot();
  sim.step({ translation: directions.H });
  const dry = sim.snapshot();
  near(start.wetMass - dry.wetMass, fuel);
  assert.equal(dry.monopropellant.remaining, 0);
  near(length(dry.velocity), exhaust * Math.log(start.wetMass / dry.wetMass));
  sim.step({ translation: directions.H });
  assert.deepEqual(sim.snapshot().velocity, dry.velocity);
  assert.equal(sim.snapshot().rcsFiring, null);
});

test('Rendezvous spawns on the station normal with a 30 m collar gap and full reserve', () => {
  const sim = createSimulation('rendezvous'), s = sim.snapshot();
  assert.deepEqual(s.docking.station.normal, vec(0, 1));
  near(s.docking.distance, 30);
  near(s.docking.angle, 0);
  near(s.docking.speed, 0);
  assert.equal(s.monopropellant.remaining, s.monopropellant.capacity);
  assert.ok(s.monopropellant.capacity > 0);
  assert.equal(sim.warpLimit(), 4);
  for (const vehicle of [undefined, compileCraft(presets[1].craft)]) {
    const flight = createSimulation(true, vehicle);
    const ship = flight.snapshot();
    assert.ok(craftPort(ship) && ship.monopropellant.remaining > 0);
    flight.applyCommands({ toggleRcs: true });
    assert.equal(flight.warpLimit({ translation: directions.H }), 4);
  }
});

function approach(sim, gap, degrees = 0, speed = 0, lateral = 0) {
  sim.mutateState(s => {
    s.attitude = rotateLocal({ x: 1, y: 0, z: 0, w: 0 }, vec(1), degrees * Math.PI / 180);
    const face = stationPort(s.station);
    s.position = add(sub(face.position, rotate(craftPort(s).arm, s.attitude)), vec(lateral, gap));
    s.velocity = add(face.velocity, vec(0, -speed));
    s.angularVelocity = vec();
  });
}

test('magnetic spring closes a lateral and angular error, then holds both faces through orbit', () => {
  const sim = createSimulation('rendezvous');
  approach(sim, 1.7, 21, 1.4, 0.12);
  sim.step({}, 0.5);
  const capture = sim.snapshot();
  assert.ok(!capture.docked && capture.docking.distance < 1.7 && capture.docking.angle < 21 * Math.PI / 180);
  sim.step({}, 6);
  const locked = sim.snapshot();
  assert.equal(locked.docked, true);
  sim.step({ throttle: 1, toggleSas: true, toggleRcs: true, translation: directions.L, pitch: 1 }, 45);
  const s = sim.snapshot();
  assert.ok(length(sub(s.position, locked.position)) > 300000);
  near(s.docking.distance, 0, 1e-10); near(s.docking.angle, 0, 1e-12); near(s.docking.speed, 0);
  assert.equal(s.sas, false); assert.equal(s.throttle, 0);
  assert.equal(s.monopropellant.remaining, locked.monopropellant.remaining);
});

test('an aligned approach just above hard-dock speed settles without passing through the hatch', () => {
  const sim = createSimulation('rendezvous');
  approach(sim, 0.015, 0, 1.35); sim.step();
  assert.equal(sim.snapshot().docked, false); assert.ok(sim.snapshot().docking.offset.y <= 0);
  sim.step({}, 0.2); assert.equal(sim.snapshot().docked, true);
});

test('station and craft ring geometry meet at the Float64 contact points', () => {
  const sim = createSimulation('rendezvous');
  approach(sim, 0.1); sim.step();
  const s = sim.snapshot(), station = stationMesh(), collar = station.getObjectByName('station-collar');
  const stationFace = new Box3().setFromObject(collar, true).max.y;
  const craft = partMeshes(s.vehicle[0].nodes, vec(0, s.comY));
  craft.quaternion.copy(s.attitude);
  const craftFace = new Box3().setFromObject(craft, true).min.y;
  near(stationFace + s.station.position.y, stationPort(s.station).position.y);
  near(craftFace + s.position.y, craftPort(s).position.y);
  near(craftFace + s.position.y, stationFace + s.station.position.y);
});

for (const [degrees, speed] of [[0, 2.7], [36, 0.7], [0, 2], [30.01, 0.7]]) {
  test('collars reject ' + degrees + ' degrees at ' + speed + ' m/s', () => {
    const sim = createSimulation('rendezvous');
    approach(sim, 1.5, degrees, speed);
    for (let i = 0; i < 180; i++) { sim.step(); assert.equal(sim.snapshot().docked, false); }
    assert.ok(sim.snapshot().docking.closure < 0);
  });
}

test('undock gives 0.5 m/s separation and suppresses magnets until five seconds or 3 m clearance', () => {
  for (const early of [false, true]) {
    const sim = createSimulation('rendezvous');
    approach(sim, 0.2); sim.step();
    assert.ok(sim.snapshot().docked);
    sim.applyCommands({ undock: true });
    const free = sim.snapshot();
    assert.equal(free.docked, false);
    near(free.velocity.y - free.station.velocity.y, 0.5);
    near(free.cooldownUntil - free.time, 5);
    sim.step({}, 0.25);
    assert.ok(sim.snapshot().docking.distance > 0.12);
    approach(sim, early ? 3.1 : 0.1);
    sim.step({}, early ? PHYSICS_STEP : 4.5);
    const waiting = sim.snapshot();
    assert.equal(waiting.docked, false);
    assert.equal(waiting.cooldownUntil === 0, early);
    approach(sim, 0.1); sim.step({}, 0.3);
    assert.equal(sim.snapshot().docked, true);
  }
});

test('Rendezvous Dock WASD/Arrows push screen-aligned and fire matching plumes at 0/90/180 roll', t => {
  const { camera, update, reset } = createCamera({ addEventListener() {} });
  const r = new Vector3(), u = new Vector3(), b = new Vector3();
  for (const deg of [0, 90, 180]) for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown']) {
    const sim = createSimulation('rendezvous'), { controls, key } = keyboard(t, sim);
    sim.applyCommands({ toggleDockingMode: true });
    sim.mutateState(s => {
      s.cheats.gravityMultiplier = 0;
      s.attitude = rotateLocal(s.attitude, vec(0, 1, 0), deg * Math.PI / 180);
    });
    const start = sim.snapshot(), effect = createRcsEffect(start.vehicle);
    t.after(() => effect.dispose());
    reset('rendezvous', 10, { radial: start.relative.position, target: start.targetRelative.position });
    update(start.position, 0, { relative: start.relative }, 1 / 60, { snapshot: start });
    camera.updateMatrixWorld(); camera.matrixWorld.extractBasis(r, u, b);
    const cameraBasis = { camRight: vec(r.x, r.y, r.z), camUp: vec(u.x, u.y, u.z), camForward: vec(-b.x, -b.y, -b.z) };
    const { right, up, nose } = dockingScreenBasis(start.attitude, cameraBasis);
    const dir = { KeyW: scale(up, -1), KeyS: up, KeyA: right, KeyD: scale(right, -1), ArrowUp: nose, ArrowDown: scale(nose, -1) }[code];
    key(code); sim.step({ ...controls.read().axes, cameraBasis });
    const end = sim.snapshot(), dv = sub(end.velocity, start.velocity);
    near(dot(unit(dv), dir), 1, 1e-8);
    effect.update(end, false);
    const puffs = effect.group.children.filter(p => p.visible).map(p => p.position.clone().applyQuaternion(effect.group.quaternion));
    if (code === 'KeyW') assert.ok(puffs.some(p => dot(p, cameraBasis.camUp) > 0.5));
    if (code === 'KeyA') assert.ok(puffs.some(p => dot(p, cameraBasis.camRight) < -0.5));
  }
});
