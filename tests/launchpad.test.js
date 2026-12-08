import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Scene, Vector3 } from 'three';
import { EARTH_RADIUS, SIDEREAL_DAY } from '../src/physics/constants.js';
import { rotateEarth } from '../src/physics/earthFrame.js';
import { createSimulation } from '../src/physics/simulation.js';
import { PAD_ANCHOR, PAD_HEIGHT } from '../src/physics/state.js';
import { computePadSunElevation, computePlumeLightParams, createLaunchpad } from '../src/render/launchpad.js';
import { OPEN_YAW, REST_YAW } from '../src/render/launchpadMesh.js';
import { computeSceneLighting } from '../src/render/renderer.js';
import { SMOKE_FRAGMENT_SHADER, SMOKE_VERTEX_SHADER } from '../src/render/shaders/smoke.glsl.js';
import { createSmokeEffect } from '../src/render/smokeEffect.js';

const LAUNCHPAD_FILES = [
  'src/render/launchpad.js',
  'src/render/launchpadMesh.js',
  'src/render/earth.js',
  'src/render/renderer.js',
  'src/render/smokeEffect.js',
  'src/render/shaders/smoke.glsl.js',
  'tests/launchpad.test.js',
];

test('launchpad modules stay under 300 lines and keep logdepthbuf chunk order', () => {
  for (const rel of LAUNCHPAD_FILES) {
    const text = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const lines = text.trimEnd().split('\n').length;
    assert.ok(lines < 300, `${rel} has ${lines} lines (must be < 300)`);
    if (rel.startsWith('src/')) {
      assert.ok(!text.includes('RawShaderMaterial'), `${rel} must not use RawShaderMaterial`);
    }
  }
  for (const [stage, src, out] of [
    ['vertex', SMOKE_VERTEX_SHADER, 'gl_Position'],
    ['fragment', SMOKE_FRAGMENT_SHADER, 'gl_FragColor'],
  ]) {
    assert.ok(src.includes('#include <common>'));
    assert.ok(src.indexOf(`#include <logdepthbuf_pars_${stage}>`) > src.indexOf('#include <common>'));
    assert.ok(src.indexOf(`#include <logdepthbuf_${stage}>`) > src.indexOf(out));
    assert.ok(!/\d_\d/.test(src));
  }
});

test('PAD_ANCHOR remains fixed and launchpad applies exact floating-origin subtraction', () => {
  assert.deepEqual(PAD_ANCHOR, { x: EARTH_RADIUS, y: 0, z: 0 });
  const pad = createLaunchpad();
  const origin = { x: EARTH_RADIUS + PAD_HEIGHT, y: 0, z: 0 };
  pad.update(origin, 0, { x: 1, y: 0.68, z: 0.32 });
  assert.ok(Math.abs(pad.group.position.x - (-PAD_HEIGHT)) < 1e-9);
  assert.ok(Math.abs(pad.group.position.y) < 1e-9);
  assert.ok(Math.abs(pad.group.position.z) < 1e-9);

  const t = 1234.5;
  const anchor = rotateEarth(PAD_ANCHOR, (t % SIDEREAL_DAY) * (2 * Math.PI / SIDEREAL_DAY));
  pad.update(anchor, t, { x: 1, y: 0.68, z: 0.32 });
  assert.ok(pad.group.position.length() < 1e-6);
  pad.dispose();
});

test('umbilical swing-arms rest pre-launch, swing outward on ignition, and reset cleanly on R', () => {
  const pad = createLaunchpad();
  const sim = createSimulation(false);
  const sun = new Vector3(1, 0.68, 0.32).normalize();
  const stepPad = () => {
    const snap = sim.snapshot();
    pad.update(snap.position, snap.time, sun, {
      attitude: snap.attitude,
      dominantBody: snap.dominantBody,
      vehicle: snap.vehicle,
      landed: snap.landed,
      thrust: snap.liquidThrust + snap.solidThrust,
      altitude: snap.telemetry.altitude,
    });
  };

  stepPad();
  for (let i = 0; i < 60; i++) {
    sim.step({ throttle: 0 });
    stepPad();
  }
  const idle = pad.getState();
  assert.equal(idle.ignited, false);
  assert.equal(idle.retract, 0);
  for (const angle of idle.armAngles) assert.ok(Math.abs(angle - REST_YAW) < 1e-9);

  for (let i = 0; i < 90; i++) {
    sim.step({ throttle: 1 });
    stepPad();
  }
  const liftoff = pad.getState();
  assert.equal(liftoff.ignited, true);
  assert.equal(liftoff.retract, 1);
  for (const angle of liftoff.armAngles) assert.ok(Math.abs(angle - OPEN_YAW) < 1e-6);

  // Simulate pressing R (fresh simulation at t = 0, landed = true, zero thrust).
  const resetSim = createSimulation(false);
  const snap = resetSim.snapshot();
  pad.update(snap.position, snap.time, sun, {
    attitude: snap.attitude,
    dominantBody: snap.dominantBody,
    vehicle: snap.vehicle,
    landed: snap.landed,
    thrust: snap.liquidThrust + snap.solidThrust,
    altitude: snap.telemetry.altitude,
  });
  const resetState = pad.getState();
  assert.equal(resetState.ignited, false);
  assert.equal(resetState.retract, 0);
  for (const angle of resetState.armAngles) assert.ok(Math.abs(angle - REST_YAW) < 1e-9);
  pad.dispose();
});

test('night-side pad floodlights and scene lighting respond smoothly to local sun elevation', () => {
  const sun = { x: 1, y: 0.68, z: 0.32 };
  const day = computePadSunElevation(0, sun);
  assert.ok(day.sunDot > 0.7 && day.nightFactor === 0);

  const nightTime = SIDEREAL_DAY / 2;
  const night = computePadSunElevation(nightTime, sun);
  assert.ok(night.sunDot < -0.7 && night.nightFactor === 1);

  const pad = createLaunchpad();
  const originDay = { x: EARTH_RADIUS + PAD_HEIGHT, y: 0, z: 0 };
  pad.update(originDay, 0, sun, { landed: true, thrust: 0, altitude: 2, dominantBody: 'earth' });
  assert.equal(pad.getState().floodlightIntensity, 0);

  const nightAnchor = rotateEarth(PAD_ANCHOR, Math.PI);
  const originNight = {
    x: nightAnchor.x * (1 + 2 / EARTH_RADIUS),
    y: 0,
    z: nightAnchor.z * (1 + 2 / EARTH_RADIUS),
  };
  pad.update(originNight, nightTime, sun, { landed: true, thrust: 0, altitude: 2, dominantBody: 'earth' });
  const nightState = pad.getState();
  assert.equal(nightState.nightFactor, 1);
  assert.ok(nightState.floodlightIntensity > 20);

  const dayScene = computeSceneLighting({ position: originDay, dominantBody: 'earth' }, originDay, sun);
  const nightScene = computeSceneLighting({ position: originNight, dominantBody: 'earth' }, originNight, sun);
  assert.ok(dayScene.sunIntensity > 2.1 && dayScene.effectiveDaylight > 0.99);
  assert.equal(nightScene.sunIntensity, 0);
  assert.equal(nightScene.effectiveDaylight, 0);
  assert.ok(nightScene.ambientIntensity < 0.2);
  assert.ok(nightScene.effectiveStarDarkness > 0.8);
  pad.dispose();
});

test('engine-plume point light glows warmly at low altitude firing and feeds smoke glow', () => {
  const scene = new Scene();
  const pad = createLaunchpad();
  scene.add(pad.group, pad.plumeLight);

  const off = computePlumeLightParams({ thrust: 0, altitude: 2, time: 0, burnAge: 0 });
  assert.equal(off.intensity, 0);

  const flash = computePlumeLightParams({ thrust: 3_420_000, altitude: 2, time: 0.02, burnAge: 0.02 });
  const steady = computePlumeLightParams({ thrust: 3_420_000, altitude: 2, time: 2, burnAge: 2 });
  const high = computePlumeLightParams({ thrust: 3_420_000, altitude: 260, time: 10, burnAge: 10 });
  assert.ok(flash.intensity > steady.intensity * 1.15);
  assert.ok(steady.intensity > 50);
  assert.equal(high.intensity, 0);

  const t = 0.2;
  const origin = rotateEarth({ x: EARTH_RADIUS + PAD_HEIGHT, y: 0, z: 0 }, (t % SIDEREAL_DAY) * (2 * Math.PI / SIDEREAL_DAY));
  pad.update(origin, t, { x: 1, y: 0.68, z: 0.32 }, {
    landed: false, thrust: 3_420_000, altitude: 2, dominantBody: 'earth',
    attitude: { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0, w: 0 },
  });
  assert.equal(pad.plumeLight.visible, true);
  assert.ok(pad.plumeLight.intensity > 50);
  assert.ok(pad.plumeLight.position.x >= -0.25 && pad.plumeLight.position.x <= 0.1);

  const smoke = createSmokeEffect();
  const nightSun = new Vector3(-1, -0.32, -0.32).normalize();
  const sim = createSimulation(false);
  for (let i = 0; i < 20; i++) {
    sim.step({ throttle: 1 });
    smoke.update(sim.snapshot(), nightSun, new Vector3(0, 15, 60));
  }
  assert.ok(smoke.mesh.material.uniforms.uSunDaylight.value < 0.01);
  assert.ok(smoke.mesh.material.uniforms.uNozzleGlowStrength.value > 0.5);
  smoke.dispose();
  pad.dispose();
});
