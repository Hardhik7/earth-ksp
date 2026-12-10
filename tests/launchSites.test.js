import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { applyTeleport, buildPresetState } from '../src/dev/godMode.js';
import { decodeState, encodeState } from '../src/net/protocol.js';
import { EARTH_RADIUS, EARTH_ROTATION_RATE, PHYSICS_STEP } from '../src/physics/constants.js';
import { earthAngle } from '../src/physics/earthFrame.js';
import {
  LAUNCH_SITES, launchSiteFrame, launchSitePosition, launchSiteVelocity,
} from '../src/physics/launchSites.js';
import { createSimulation } from '../src/physics/simulation.js';
import { groundRadius, PAD_HEIGHT } from '../src/physics/state.js';
import { add, cross, dot, length, rotate, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { compileCraft } from '../src/rocket/assembly.js';
import { presets } from '../src/rocket/builder.js';
import { supportDepth } from '../src/rocket/massProperties.js';
import { createLaunchpad } from '../src/render/launchpad.js';
import { bindLaunchSiteSelectors } from '../src/ui/launchSiteSelector.js';

function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${actual} within ${tolerance} of ${expected}`);
}

test('four equatorial sites have Float64 surface positions and prograde, orthonormal frames', () => {
  assert.deepEqual(LAUNCH_SITES.map(s => [s.id, s.latitude, s.longitude]), [
    ['pad-a', 0, 0], ['pad-b', 0, -90], ['pad-c', 0, 90], ['pad-d', 0, 180],
  ]);
  assert.deepEqual(LAUNCH_SITES.map(site => site.coordinates), [
    '0° N / 0° E', '0° N / 90° W', '0° N / 90° E', '0° N / 180° E',
  ]);
  for (const site of LAUNCH_SITES) {
    for (const earthRot of [0, 0.872349, -1.5733, 5.91234]) {
      const { position, up, east, north, velocity } = launchSiteFrame(site.id, earthRot);
      const angle = earthRot + site.longitude * Math.PI / 180;
      near(length(position), EARTH_RADIUS, 2e-9);
      near(position.x, EARTH_RADIUS * Math.cos(angle), 2e-9);
      assert.equal(position.y, 0);
      near(position.z, -EARTH_RADIUS * Math.sin(angle), 2e-9);
      for (const axis of [up, east, north]) near(length(axis), 1);
      for (const [a, b] of [[up, east], [up, north], [east, north]]) near(dot(a, b), 0);
      near(length(sub(cross(up, east), north)), 0);
      near(length(sub(north, vec(0, 1, 0))), 0);
      near(dot(velocity, up), 0);
      near(dot(velocity, east), EARTH_ROTATION_RATE * EARTH_RADIUS);
      near(length(velocity), 465, 1);
      assert.deepEqual(velocity, launchSiteVelocity(site.id, earthRot));
    }
  }
  const aroundEquator = ['pad-a', 'pad-c', 'pad-d', 'pad-b'];
  for (const [i, id] of aroundEquator.entries()) {
    const next = aroundEquator[(i + 1) % aroundEquator.length];
    near(dot(unit(launchSitePosition(id)), unit(launchSitePosition(next))), 0);
  }
});

const vehicle = compileCraft(presets[1].craft);
function assertOnPad(snapshot, siteId) {
  const { position, velocity, attitude, time, telemetry } = snapshot;
  const earthRot = earthAngle(time);
  const { up } = launchSiteFrame(siteId, earthRot);
  const expectedHeight = PAD_HEIGHT + supportDepth(snapshot);
  assert.equal(snapshot.selectedLaunchSiteId, siteId);
  assert.equal(snapshot.landed, true);
  near(telemetry.altitude, 0, 1e-7);
  near(telemetry.surfaceSpeed, 0);
  near(length(sub(position, launchSitePosition(siteId, earthRot, expectedHeight))), 0, 1e-7);
  near(length(sub(velocity, launchSiteVelocity(siteId, earthRot, expectedHeight))), 0, 1e-9);
  near(length(sub(rotate(vec(0, 1, 0), attitude), up)), 0);
  near(groundRadius(position, time, 'earth', siteId), EARTH_RADIUS + PAD_HEIGHT, 2e-9);
}

for (const { id, label } of LAUNCH_SITES.slice(1)) {
  test(`VAB launch and flight reset start flush at ${label} and stay on the rotating pad`, () => {
    const launch = createSimulation(false, vehicle, id);
    assertOnPad(launch.snapshot(), id);
    launch.step({}, 60 * PHYSICS_STEP);
    assertOnPad(launch.snapshot(), id);
    launch.mutateState(state => {
      const up = unit(state.position);
      state.landed = false;
      state.position = add(state.position, scale(up, 0.5));
      state.velocity = sub(state.velocity, up);
    });
    launch.step({}, 1);
    const touchdown = launch.snapshot();
    assert.equal(touchdown.mission.result, 'Safe Touchdown');
    assert.equal(touchdown.landed, true);
    near(touchdown.telemetry.altitude, 0, 1e-7);
    launch.mutateState(state => applyTeleport(state, buildPresetState('launchpad', state.time, undefined, id)));
    assertOnPad(launch.snapshot(), id);
    const reset = createSimulation(false, launch.snapshot().vehicle, id);
    assert.equal(reset.snapshot().time, 0);
    assertOnPad(reset.snapshot(), id);
  });
}

test('one coastal complex follows the selected pad with a local floating origin', () => {
  const pad = createLaunchpad({ scatter: 0 });
  const island = pad.group.getObjectByName('Coastal island');
  const time = 12_345.678;
  try {
    for (const { id } of LAUNCH_SITES) {
      const { position, up, east, north } = launchSiteFrame(id, earthAngle(time));
      const origin = launchSitePosition(id, earthAngle(time), PAD_HEIGHT);
      pad.update(origin, time, up, { launchSiteId: id, landed: true, altitude: 0 });
      assert.equal(pad.group.visible, true);
      assert.equal(pad.group.getObjectByName('Coastal island'), island);
      near(length(sub(pad.group.position, sub(position, origin))), 0);
      for (const [axis, expected] of [[new Vector3(0, 1, 0), up], [new Vector3(1, 0, 0), scale(north, -1)],
        [new Vector3(0, 0, 1), scale(east, -1)]]) {
        near(length(sub(axis.applyQuaternion(pad.group.quaternion), expected)), 0);
      }
      near(pad.getState().nightFactor, 0);
    }
  } finally {
    pad.dispose();
  }
});

test('the VAB and flight selectors share a pending site without changing the active simulation', () => {
  const fakeSelect = () => ({
    addEventListener(event, listener) { this[event] = listener; },
  });
  const vab = fakeSelect(), flight = fakeSelect();
  const selection = bindLaunchSiteSelectors(vab, flight);
  assert.match(vab.innerHTML, /0° N \/ 90° W">Bravo/);
  const active = createSimulation(false, vehicle, selection.value);
  assert.equal(vab.value, 'pad-a');
  assert.equal(flight.value, 'pad-a');
  vab.value = 'pad-b';
  vab.change();
  assert.equal(flight.value, 'pad-b');
  flight.value = 'pad-d';
  flight.change();
  assert.equal(vab.value, 'pad-d');
  assert.equal(active.snapshot().selectedLaunchSiteId, 'pad-a');
  assertOnPad(createSimulation(false, vehicle, selection.value).snapshot(), 'pad-d');
});

test('multiplayer version 1 state includes the launch site and accepts older Alpha packets', () => {
  for (const { id } of LAUNCH_SITES) {
    const snapshot = createSimulation(false, vehicle, id).snapshot();
    const packet = encodeState(snapshot, 'pilot', 'Pilot', 'revision', 1);
    const peer = decodeState(packet, 'pilot');
    assert.equal(peer.launchSiteId, id);
    assert.equal(peer.landed, true);
    assert.deepEqual(peer.position, snapshot.position);
    assert.deepEqual(peer.velocity, snapshot.velocity);
  }
  const alpha = createSimulation(false, vehicle).snapshot();
  const packet = encodeState(alpha, 'pilot', 'Pilot', 'revision', 1);
  const metaOffset = 113;
  const metadata = JSON.parse(new TextDecoder().decode(packet.subarray(metaOffset)));
  metadata.pop();
  const withMetadata = values => Uint8Array.from([
    ...packet.subarray(0, metaOffset), ...new TextEncoder().encode(JSON.stringify(values)),
  ]);
  assert.equal(decodeState(withMetadata(metadata), 'pilot').launchSiteId, 'pad-a');
  assert.equal(decodeState(withMetadata([...metadata, 'pad-unknown']), 'pilot'), undefined);
});
