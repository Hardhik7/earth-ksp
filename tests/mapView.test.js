import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import { bodyRadius, moonAt } from '../src/physics/bodies.js';
import { EARTH_RADIUS, SIDEREAL_DAY } from '../src/physics/constants.js';
import { earthAngle } from '../src/physics/earthFrame.js';
import { launchSitePosition } from '../src/physics/launchSites.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { add, length, sub, vec } from '../src/physics/vectors.js';
import { createMapArc } from '../src/render/mapArc.js';
import { createMapLaunchpads } from '../src/render/mapView.js';
import { createRemoteCrafts } from '../src/render/remoteCrafts.js';
import { createTrajectory, mapFrame } from '../src/render/trajectory.js';
import { createOrbitMap } from '../src/ui/orbitMap.js';

function mockLayer() {
  const children = [];
  return {
    children,
    append: element => children.push(element),
    ownerDocument: {
      createElement: () => ({
        style: {},
        classList: { toggle(name, enabled) { this[name] = enabled; } },
        remove() {},
      }),
    },
  };
}

test('launchpad pins follow Earth rotation, hide beyond the horizon and accent the active site', () => {
  const layer = mockLayer();
  const origin = vec(4500, 500, 0);
  const targets = [];
  const update = createMapLaunchpads(layer, (position, from) => {
    assert.equal(from, origin);
    targets.push(position);
    return { x: 20, y: 40 };
  });
  const visible = () => layer.children.filter(element => !element.hidden).map(element => element.textContent);
  const snapshot = { time: 0, selectedLaunchSiteId: 'pad-b' };
  const camera = vec(3 * EARTH_RADIUS, 0, 0.9 * EARTH_RADIUS);
  update(true, false, snapshot, camera, origin);
  assert.deepEqual(visible(), ['Alpha']);
  snapshot.time = SIDEREAL_DAY / 4;
  targets.length = 0;
  update(true, false, snapshot, camera, origin);
  assert.deepEqual(visible(), ['Bravo']);
  assert.deepEqual(targets, [launchSitePosition('pad-b', earthAngle(snapshot.time))]);
  assert.equal(layer.children[1].classList.active, true);
  assert.equal(layer.children[1].style.left, '20%');
  update(false, false, snapshot, camera, origin);
  assert.deepEqual(visible(), []);
  update(true, true, snapshot, camera, origin);
  assert.deepEqual(visible(), []);
});

function suborbitalState(body, altitude = 20_000) {
  return { dominantBody: body, position: vec(bodyRadius(body) + altitude), velocity: vec(650, 550) };
}

for (const body of ['earth', 'moon']) {
  test(`suborbital ${body} arc clips at the surface on ascent and descent`, () => {
    const radius = bodyRadius(body);
    const center = body === 'earth' ? vec() : moonAt(3245).position;
    for (const altitude of [-100, 0, 20_000]) {
      const state = suborbitalState(body, altitude);
      const orbit = orbitalElements(state);
      const arc = createMapArc(state, orbit, 3 * radius, center);
      assert.ok(arc && !arc.closed);
      assert.ok(orbit.pe.altitude < 0);
      for (let i = 0; i <= 128; i++) {
        const { position } = arc.sample(i / 128);
        assert.ok(length(sub(position, center)) >= radius - 1e-7);
      }
      const first = arc.sample(0), last = arc.sample(1);
      assert.ok(Math.abs(length(sub(first.position, center)) - radius - Math.max(0, altitude)) < 1e-7);
      assert.ok(Math.abs(length(sub(last.position, center)) - radius) < 1e-7);
      assert.ok(last.time > first.time);
    }
  });
}

test('player tracks and apsis pins disappear on landing and only above-surface apsides are pinned in flight', t => {
  const elements = new Map();
  const originalDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {}, translate() {}, rotate() {}, strokeRect() {},
      }),
    }),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { style: {}, firstChild: {} });
      return elements.get(id);
    },
  };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  const scene = new Scene();
  const trajectory = createTrajectory(scene);
  const hud = createOrbitMap(() => ({ x: 50, y: 50 }));
  const relative = suborbitalState('earth');
  const snapshot = { time: 0, relative, position: relative.position };
  snapshot.maneuver = { postBurn: relative, predicted: orbitalElements(relative), position: relative.position, epoch: 1 };
  const tracks = scene.children.filter(child => child.isLine);
  assert.equal(tracks.length, 2);
  assert.ok(tracks.every(track => track.material.depthTest));

  const draw = landed => {
    snapshot.landed = landed;
    const map = mapFrame(snapshot, true);
    trajectory.draw(map, snapshot, 1);
    hud(map, snapshot);
    return map;
  };
  const flight = draw(false);
  assert.ok(flight.orbit.pe.altitude < 0);
  assert.ok(tracks.every(track => track.visible));
  for (const track of tracks) assertClippedTrack(track, snapshot.position, vec(), EARTH_RADIUS);
  assert.equal(elements.get('map-ap').hidden, false);
  assert.equal(elements.get('map-pe').hidden, true);
  assert.equal(draw(true).orbit, null);
  assert.ok(tracks.every(track => !track.visible));
  assert.equal(elements.get('map-ap').hidden, true);
  assert.equal(elements.get('map-pe').hidden, true);
  assert.equal(trajectory.pick(() => null, 0, 0), null);
});

function assertClippedTrack(track, origin, center, radius) {
  const points = track.geometry.getAttribute('position');
  for (let i = 0; i < points.count; i++) {
    const relative = sub(add(origin, vec(points.getX(i), points.getY(i), points.getZ(i))), center);
    const altitude = length(relative) - radius;
    assert.ok(altitude >= -0.1);
    if (i === points.count - 1) assert.ok(Math.abs(altitude) < 0.1);
  }
}

test('synced remote Moon tracks stop at the surface and hide when the peer lands', () => {
  const scene = new Scene(), time = 63;
  const draw = createRemoteCrafts(scene, mockLayer());
  const center = moonAt(time);
  const state = suborbitalState('moon');
  const peer = {
    peerId: 'remote', callsign: 'Pilot', synced: true, parts: [], craftRevision: '1',
    soi: 'moon', position: add(center.position, state.position), velocity: add(center.velocity, state.velocity),
    attitude: { x: 0, y: 0, z: 0, w: 1 }, activeEngines: [],
  };
  const snapshot = { time, position: peer.position };
  const update = () => draw([peer], snapshot, snapshot.position, true, () => null, false);
  update();
  const track = scene.children.find(child => child.isLine);
  assert.equal(track.visible, true);
  assert.equal(track.material.depthTest, true);
  assertClippedTrack(track, snapshot.position, center.position, bodyRadius('moon'));
  peer.landed = true;
  update();
  assert.equal(track.visible, false);
});
