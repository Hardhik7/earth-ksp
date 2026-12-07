import assert from 'node:assert/strict';
import test from 'node:test';
import { EARTH_GM, SURFACE_GRAVITY } from '../src/physics/constants.js';
import { keplerArc, propagateKepler } from '../src/physics/kepler.js';
import { circularizeAxes, editNode, nodeDeltaV, placeNode } from '../src/physics/maneuver.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { createState } from '../src/physics/state.js';
import { createSimulation } from '../src/physics/simulation.js';
import { add, cross, dot, length, rotate, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { estimateBurnTime } from '../src/rocket/burnTime.js';
import { compileStack, presets } from '../src/rocket/builder.js';
import { dryMass } from '../src/rocket/vehicle.js';
import { pickArc } from '../src/render/mapPicking.js';

function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
}

test('signed prograde, normal and radial components form an orthonormal ECI burn frame', () => {
  const state = { position: vec(7e6), velocity: vec(0, 0, -7500) };
  close(length(sub(nodeDeltaV(state, { prograde: -4, normal: 3, radial: 2 }), vec(2, 3, 4))), 0);
  state.velocity = vec(800, 3700, -6000);
  const axes = { prograde: 11, normal: -12, radial: -13 };
  const impulse = nodeDeltaV(state, axes);
  close(dot(impulse, unit(state.velocity)), 11);
  close(dot(impulse, unit(cross(state.position, state.velocity))), -12);
  close(length(impulse), Math.hypot(11, 12, 13));
});

test('circularization at apsides is purely prograde or retrograde and cancels radial motion elsewhere', () => {
  const state = createState(true);
  const speed = length(state.velocity);
  for (const factor of [0.92, 1, 1.1]) {
    const apsis = { ...state, velocity: scale(state.velocity, factor) };
    close(circularizeAxes(apsis).prograde, speed * (1 - factor));
    close(circularizeAxes(apsis).radial, 0);
    const node = editNode(placeNode(apsis, 575), 'circularize');
    close(node.predicted.e, 0);
    close(node.predicted.apo, length(node.position), 1e-6);
    close(node.predicted.peri, length(node.position), 1e-6);
  }
});

test('node prediction begins exactly at the selected epoch and propagates to the new apsides', () => {
  const state = createState(true);
  const node = editNode(placeNode(state, 750), { axis: 'prograde', value: 250 });
  const coast = propagateKepler(state, 750);
  close(length(sub(node.position, coast.position)), 0);
  close(length(sub(node.postBurn.velocity, add(coast.velocity, scale(unit(coast.velocity), 250)))), 0);
  const predictedAp = propagateKepler(node.postBurn, node.predicted.ap.eta);
  close(length(predictedAp.position), node.predicted.apo, 1e-6);
  assert.ok(node.predicted.apo > length(coast.position) + 500_000);
  const escape = editNode(node, { axis: 'prograde', value: 4500 });
  assert.equal(escape.predicted.ap, null);
});

test('map arc and picked future time agree on elliptic, parabolic and hyperbolic paths', () => {
  const state = createState(true);
  const radius = length(state.position);
  for (const factor of [0.85, 1, Math.SQRT2, 1.6]) {
    const start = propagateKepler({ ...state, velocity: scale(state.velocity, factor) }, -150);
    const arc = keplerArc(start, orbitalElements(start).bound, radius * 3);
    let previous = 0;
    for (const f of [0.001, 0.135, 0.57, 1]) {
      const { position, time } = arc(f);
      assert.ok(time > previous);
      close(length(sub(position, propagateKepler(start, time).position)), 0, 1e-5);
      previous = time;
    }
  }
  const points = [{ x: 0, y: 0, depth: 10 }, { x: 60, y: 40, depth: 5 }];
  close(pickArc(points, p => p, 30, 20), 2 / 3);
  assert.equal(pickArc(points, p => p, 0, 60), null);
});

test('burn estimate inverts the rocket equation and discards exhausted stage mass exactly once', () => {
  const state = createState(true);
  const [first, second] = state.vehicle;
  const upper = dryMass(second) + state.fuel[1];
  const dry = upper + dryMass(first);
  const mass = dry + state.fuel[0];
  const exhaust = first.engine.isp * SURFACE_GRAVITY;
  const flow = first.engine.thrust / exhaust;
  close(estimateBurnTime(state, 85), mass / flow * (1 - Math.exp(-85 / exhaust)));
  const firstDv = exhaust * Math.log(mass / dry);
  const upperExhaust = second.engine.isp * SURFACE_GRAVITY;
  const upperTime = upper * upperExhaust / second.engine.thrust * (1 - Math.exp(-500 / upperExhaust));
  close(estimateBurnTime(state, firstDv + 500), state.fuel[0] / flow + upperTime);
  assert.equal(estimateBurnTime(state, 50_000), Infinity);
  assert.equal(estimateBurnTime(state, 0), 0);
});

test('mixed-feed estimate follows solid burnout with the actual partial liquid tank', () => {
  const state = createState(true, compileStack(presets[2].stack));
  const [first, upper] = state.vehicle;
  state.solids[0] = 160;
  state.fuel[0] = 1300;
  const mass = dryMass(first) + dryMass(upper) + state.fuel[1] + 1460;
  const boosterFlow = first.booster.thrust / (first.booster.isp * SURFACE_GRAVITY);
  const engineFlow = first.engine.thrust / (first.engine.isp * SURFACE_GRAVITY);
  const time = 160 / boosterFlow;
  const after = mass - time * (boosterFlow + engineFlow);
  const mixedDv = (first.booster.thrust + first.engine.thrust) / (boosterFlow + engineFlow) * Math.log(mass / after);
  const liquidDv = first.engine.thrust / engineFlow * Math.log(after / (after - 0.5 * engineFlow));
  close(estimateBurnTime(state, mixedDv + liquidDv), time + 0.5);
});

test('warp stops at the burn lead time, SAS aligns, and only powered flight spends planned delta-v', () => {
  const sim = createSimulation(true);
  sim.applyCommands({ nodeEpoch: 500, editNode: { axis: 'normal', value: 120 }, sasMode: 'maneuver' });
  assert.equal(sim.armBurnWarp(), true);
  const stop = sim.snapshot().burn.warpStop;
  close(sim.advanceRails(15_000), stop);
  assert.equal(sim.burnWarpArmed, false);
  assert.equal(sim.armBurnWarp(), false);
  const before = sim.snapshot();
  close(before.burn.remaining, 120);
  close(before.maneuver.epoch - before.time, 45 + before.burn.duration / 2);
  close(dot(unit(before.maneuver.remaining), rotate(vec(0, 1), before.attitude)), 1);
  sim.step({ throttle: 1 });
  assert.ok(sim.snapshot().burn.remaining < before.burn.remaining);
  assert.equal(sim.armBurnWarp(), false);
  sim.applyCommands({ nodeEpoch: 900, throttle: 0 });
  close(sim.snapshot().burn.remaining, 120);
  assert.equal(sim.armBurnWarp(), true);
  sim.applyCommands({ deleteNode: true });
  assert.equal(sim.burnWarpArmed, false);
  assert.equal(sim.snapshot().maneuver, null);
  assert.equal(sim.snapshot().sasMode, 'stability');
});

test('a perpendicular burn cannot consume the requested directional delta-v', () => {
  const sim = createSimulation(true);
  sim.applyCommands({ nodeEpoch: 500, editNode: { axis: 'normal', value: 120 } });
  sim.step({ throttle: 1 });
  const node = sim.snapshot().maneuver;
  close(dot(node.delivered, unit(node.delta)), 0);
  assert.ok(length(node.remaining) > length(node.delta));
});
