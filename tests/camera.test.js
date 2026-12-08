import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { EARTH_RADIUS, MOON_RADIUS } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { CAMERA_MAX_ELEVATION, CAMERA_MODES, buildOrbitBasis, createCamera } from '../src/render/camera.js';
import { mapFrame } from '../src/render/trajectory.js';

function createMockCanvas() {
  const listeners = new Map();
  const classes = new Set();
  return {
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      has: name => classes.has(name),
    },
    setPointerCapture() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type, event) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
}

function drag(canvas, dxPixels, dyPixels, steps = 5) {
  let x = 200;
  let y = 200;
  canvas.emit('pointerdown', { isPrimary: true, button: 0, pointerId: 1, clientX: x, clientY: y });
  for (let i = 1; i <= steps; i++) {
    x += dxPixels / steps;
    y += dyPixels / steps;
    canvas.emit('pointermove', { isPrimary: true, clientX: x, clientY: y });
  }
  canvas.emit('pointerup', { isPrimary: true, button: 0, clientX: x, clientY: y });
}

function wheel(canvas, deltaY) {
  canvas.emit('wheel', { deltaY, deltaMode: 0, preventDefault() {} });
}

function cameraAxes(camera) {
  return {
    right: new Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
    upWorld: new Vector3(0, 1, 0).applyQuaternion(camera.quaternion),
  };
}

test('buildOrbitBasis creates right-handed orthonormal (R, U, F) around any unit axis', () => {
  for (const axis of [
    new Vector3(1, 0, 0),
    new Vector3(0, 0, -1),
    new Vector3(0, 1, 0),
    new Vector3(0, -1, 0),
    new Vector3(0.3, 0.996, -0.05).normalize(),
  ]) {
    const { right, up, forward } = buildOrbitBasis(axis);
    assert.ok(Math.abs(right.length() - 1) < 1e-12);
    assert.ok(Math.abs(up.length() - 1) < 1e-12);
    assert.ok(Math.abs(forward.length() - 1) < 1e-12);
    assert.ok(Math.abs(right.dot(up)) < 1e-12);
    assert.ok(Math.abs(forward.dot(up)) < 1e-12);
    assert.ok(Math.abs(right.dot(forward)) < 1e-12);
    assert.ok(new Vector3().crossVectors(right, forward).distanceTo(up) < 1e-12);
  }
});

test('Map View locks camera.up to North (0, 1, 0) across Earth, Moon, and Rocket focus drags', () => {
  const canvas = createMockCanvas();
  const cam = createCamera(canvas);
  const sim = createSimulation(true);
  const snap = sim.snapshot();
  cam.reset(true);

  for (const focus of ['Earth', 'Rocket', 'Moon']) {
    const map = mapFrame(snap, true, focus);
    cam.update(snap.position, 20, map, 1 / 60);
    const initialDist = cam.camera.position.distanceTo(
      new Vector3(map.focusPosition.x - snap.position.x, map.focusPosition.y - snap.position.y, map.focusPosition.z - snap.position.z),
    );

    const dragAngles = [0, -180, -350, 240, 520, -760];
    for (const dx of dragAngles) {
      if (dx !== 0) drag(canvas, dx, 0, 8);
      cam.update(snap.position, 20, map, 1 / 60);

      assert.deepEqual(cam.camera.up.toArray(), [0, 1, 0]);
      const { right, upWorld } = cameraAxes(cam.camera);
      assert.ok(Math.abs(right.y) < 1e-12, `Expected zero roll for ${focus}, got ${right.y}`);
      assert.ok(upWorld.y > 0, `Expected camera upright for ${focus}, got ${upWorld.y}`);

      const target = new Vector3(
        map.focusPosition.x - snap.position.x,
        map.focusPosition.y - snap.position.y,
        map.focusPosition.z - snap.position.z,
      );
      assert.ok(Math.abs(cam.camera.position.distanceTo(target) - initialDist) < 1e-6);

      if (focus === 'Earth') {
        const earthOrigin = new Vector3(-snap.position.x, -snap.position.y, -snap.position.z);
        const eqLeft = earthOrigin.clone().addScaledVector(right, -EARTH_RADIUS).project(cam.camera);
        const eqRight = earthOrigin.clone().addScaledVector(right, EARTH_RADIUS).project(cam.camera);
        assert.ok(Math.abs(eqLeft.y - eqRight.y) < 1e-11);
        const centerProj = earthOrigin.clone().project(cam.camera);
        const northPoleProj = earthOrigin.clone().add(new Vector3(0, EARTH_RADIUS, 0)).project(cam.camera);
        assert.ok(northPoleProj.y > centerProj.y);
        assert.ok(Math.abs(northPoleProj.x - centerProj.x) < 1e-11);
      }
    }
  }
});

test('vertical drag clamps elevation strictly within [-85 deg, +85 deg] in Map and Flight views', () => {
  const canvas = createMockCanvas();
  const cam = createCamera(canvas);
  const sim = createSimulation(true);
  const snap = sim.snapshot();

  for (const focus of ['Earth', 'Rocket']) {
    const map = mapFrame(snap, true, focus);
    cam.update(snap.position, 20, map, 1 / 60);
    drag(canvas, 0, 5000, 10);
    assert.ok(Math.abs(cam.getState().map.elevation - CAMERA_MAX_ELEVATION) < 1e-12);
    cam.update(snap.position, 20, map, 1 / 60);
    assert.ok(cameraAxes(cam.camera).upWorld.y > 0);

    drag(canvas, 0, -10000, 10);
    assert.ok(Math.abs(cam.getState().map.elevation + CAMERA_MAX_ELEVATION) < 1e-12);
    cam.update(snap.position, 20, map, 1 / 60);
    assert.ok(cameraAxes(cam.camera).upWorld.y > 0);
  }

  const flightMap = mapFrame(snap, false, 'Rocket');
  for (const mode of CAMERA_MODES) {
    cam.setMode(mode);
    cam.update(snap.position, 20, flightMap, 1 / 60);
    const upAxis = mode === 'horizon' ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    drag(canvas, 0, 5000, 10);
    assert.ok(Math.abs(cam.getState().flight.elevation - CAMERA_MAX_ELEVATION) < 1e-12);
    cam.update(snap.position, 20, flightMap, 1 / 60);
    assert.ok(cameraAxes(cam.camera).upWorld.dot(upAxis) > 0);

    drag(canvas, 0, -10000, 10);
    assert.ok(Math.abs(cam.getState().flight.elevation + CAMERA_MAX_ELEVATION) < 1e-12);
    cam.update(snap.position, 20, flightMap, 1 / 60);
    assert.ok(cameraAxes(cam.camera).upWorld.dot(upAxis) > 0);
  }
});

test('Flight View defaults to Horizon (Radial-Up) at all altitudes and cycles Horizon <-> Orbital', () => {
  assert.deepEqual(CAMERA_MODES, ['horizon', 'orbital']);
  const canvas = createMockCanvas();
  const cam = createCamera(canvas);

  const padSnap = createSimulation(false).snapshot();
  cam.reset(false);
  cam.update(padSnap.position, 20, mapFrame(padSnap, false, 'Rocket'), 1 / 60);
  assert.equal(cam.getMode(), 'horizon');
  assert.deepEqual(cam.camera.up.toArray(), [1, 0, 0]);

  const ascentSnap = createSimulation(false).snapshot();
  ascentSnap.position = { x: EARTH_RADIUS + 45_000, y: 0, z: 0 };
  ascentSnap.relative.position = { ...ascentSnap.position };
  cam.update(ascentSnap.position, 20, mapFrame(ascentSnap, false, 'Rocket'), 1 / 60);
  assert.deepEqual(cam.camera.up.toArray(), [1, 0, 0]);

  const orbitSnap = createSimulation(true).snapshot();
  cam.reset(true);
  cam.update(orbitSnap.position, 20, mapFrame(orbitSnap, false, 'Rocket'), 1 / 60);
  assert.equal(cam.getMode(), 'horizon');
  assert.deepEqual(cam.camera.up.toArray(), [1, 0, 0]);

  const lunarSnap = createSimulation('lunar-orbit').snapshot();
  cam.reset('lunar-orbit', 16);
  cam.update(lunarSnap.position, 5, mapFrame(lunarSnap, false, 'Rocket'), 1 / 60);
  assert.equal(cam.getMode(), 'horizon');
  assert.ok(cam.camera.up.distanceTo(new Vector3(1, 0, 0)) < 1e-12);
  assert.ok(Math.abs(lunarSnap.relative.position.x - (MOON_RADIUS + 100_000)) < 1);

  assert.equal(cam.cycleMode(), 'orbital');
  cam.update(orbitSnap.position, 20, mapFrame(orbitSnap, false, 'Rocket'), 1 / 60);
  assert.deepEqual(cam.camera.up.toArray(), [0, 1, 0]);
  assert.equal(cam.cycleMode(), 'horizon');
  cam.update(orbitSnap.position, 20, mapFrame(orbitSnap, false, 'Rocket'), 1 / 60);
  assert.deepEqual(cam.camera.up.toArray(), [1, 0, 0]);
});

test('Flight View equatorial orbit sweeps 360 deg with zero roll, upright orientation, and constant distance', () => {
  const positions = [
    { pos: { x: EARTH_RADIUS + 500_000, y: 0, z: 0 }, up: new Vector3(1, 0, 0) },
    { pos: { x: 0, y: 0, z: -(EARTH_RADIUS + 500_000) }, up: new Vector3(0, 0, -1) },
  ];

  for (const { pos, up } of positions) {
    const canvas = createMockCanvas();
    const cam = createCamera(canvas);
    const sim = createSimulation(true);
    const snap = sim.snapshot();
    snap.position = { ...pos };
    snap.relative.position = { ...pos };
    const initialAttitude = { ...snap.attitude };

    cam.reset(true);
    const flightMap = mapFrame(snap, false, 'Rocket');
    cam.update(snap.position, 20, flightMap, 1 / 60);

    const initialDistance = cam.camera.position.length();
    const stepPixels = Math.ceil((2 * Math.PI) / (16 * 0.006));
    const azimuths = new Set();

    for (let i = 0; i < 18; i++) {
      drag(canvas, stepPixels, 0, 4);
      cam.update(snap.position, 20, flightMap, 1 / 60);
      azimuths.add(Math.round(((cam.getState().flight.azimuth % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 10));

      const { right, upWorld } = cameraAxes(cam.camera);
      assert.ok(Math.abs(right.dot(up)) < 1e-12, `Expected zero roll, got dot=${right.dot(up)}`);
      assert.ok(upWorld.dot(up) > 0, `Expected camera upright, got dot=${upWorld.dot(up)}`);
      assert.ok(Math.abs(cam.camera.position.length() - initialDistance) < 1e-9);
      assert.deepEqual(snap.attitude, initialAttitude);
    }
    assert.ok(azimuths.size >= 14, 'Expected full 360 degree sweep across horizontal drags');
  }
});

test('Flight View and Map View keep separate states across M toggles and Tab focus changes', () => {
  const canvas = createMockCanvas();
  const cam = createCamera(canvas);
  const snap = createSimulation(true).snapshot();

  cam.reset(true);
  cam.update(snap.position, 20, mapFrame(snap, false, 'Rocket'), 1 / 60);
  drag(canvas, 140, -60, 4);
  wheel(canvas, -120);
  const savedFlight = cam.getState().flight;

  cam.update(snap.position, 20, mapFrame(snap, true, 'Rocket'), 1 / 60);
  drag(canvas, -210, 45, 4);
  wheel(canvas, 180);
  const savedMap = cam.getState().map;

  cam.update(snap.position, 20, mapFrame(snap, true, 'Earth'), 1 / 60);
  assert.equal(cam.getState().map.azimuth, savedMap.azimuth);
  assert.equal(cam.getState().map.elevation, savedMap.elevation);

  cam.update(snap.position, 20, mapFrame(snap, true, 'Moon'), 1 / 60);
  assert.equal(cam.getState().map.azimuth, savedMap.azimuth);
  assert.equal(cam.getState().map.elevation, savedMap.elevation);

  cam.update(snap.position, 20, mapFrame(snap, false, 'Moon'), 1 / 60);
  assert.deepEqual(cam.getState().flight, savedFlight);

  cam.update(snap.position, 20, mapFrame(snap, true, 'Rocket'), 1 / 60);
  assert.equal(cam.getState().map.azimuth, savedMap.azimuth);
  assert.equal(cam.getState().map.elevation, savedMap.elevation);
  assert.equal(cam.getState().map.zoomByFocus.Rocket, savedMap.zoomByFocus.Rocket);
});

test('all edited camera and UI modules remain under 300 lines', () => {
  const files = [
    'src/render/camera.js',
    'src/render/renderer.js',
    'src/ui/controls.js',
    'src/ui/hud.js',
    'src/ui/styles.css',
    'src/main.js',
    'tests/camera.test.js',
  ];
  for (const rel of files) {
    const lines = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8').trimEnd().split('\n').length;
    assert.ok(lines < 300, `${rel} has ${lines} lines (limit < 300)`);
  }
});
