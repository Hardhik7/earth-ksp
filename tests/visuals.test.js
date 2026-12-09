import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Scene, Vector3 } from 'three';
import { EARTH_RADIUS, KARMAN_ALTITUDE } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { compileStack, presets } from '../src/rocket/builder.js';
import { computeHeatingIntensity, createPlasmaEffect } from '../src/render/plasmaEffect.js';
import { computePlumeParams, computeVacuumBlend, createPlumeEffect } from '../src/render/plumeEffect.js';
import { createRocketView } from '../src/render/rocketView.js';
import { createSmokeEffect, SMOKE_MAX_ALTITUDE } from '../src/render/smokeEffect.js';
import { CRYO_FRAGMENT_SHADER, CRYO_VERTEX_SHADER } from '../src/render/shaders/cryo.glsl.js';
import { PLASMA_FRAGMENT_SHADER, PLASMA_VERTEX_SHADER } from '../src/render/shaders/plasma.glsl.js';
import { PLUME_FRAGMENT_SHADER, PLUME_VERTEX_SHADER } from '../src/render/shaders/plume.glsl.js';
import { SMOKE_FRAGMENT_SHADER, SMOKE_VERTEX_SHADER } from '../src/render/shaders/smoke.glsl.js';

const NEW_RENDER_MODULES = [
  'src/render/rocketView.js',
  'src/render/renderer.js',
  'src/render/plumeEffect.js',
  'src/render/cryoEffect.js',
  'src/render/smokeEffect.js',
  'src/render/plasmaEffect.js',
  'src/render/shaders/plume.glsl.js',
  'src/render/shaders/cryo.glsl.js',
  'src/render/shaders/smoke.glsl.js',
  'src/render/shaders/plasma.glsl.js',
];

test('all new render shaders include #include <common> and all four logdepthbuf chunks in order', () => {
  const pairs = [
    ['plume', PLUME_VERTEX_SHADER, PLUME_FRAGMENT_SHADER],
    ['cryo', CRYO_VERTEX_SHADER, CRYO_FRAGMENT_SHADER],
    ['smoke', SMOKE_VERTEX_SHADER, SMOKE_FRAGMENT_SHADER],
    ['plasma', PLASMA_VERTEX_SHADER, PLASMA_FRAGMENT_SHADER],
  ];

  for (const [name, vert, frag] of pairs) {
    const vCommon = vert.indexOf('#include <common>');
    const vPars = vert.indexOf('#include <logdepthbuf_pars_vertex>');
    const vPos = vert.indexOf('gl_Position');
    const vDepth = vert.indexOf('#include <logdepthbuf_vertex>');
    assert.ok(vCommon >= 0 && vPars > vCommon, `${name} vertex missing ordered common/logdepthbuf_pars_vertex`);
    assert.ok(vPos > vPars && vDepth > vPos, `${name} vertex logdepthbuf_vertex must follow gl_Position`);

    const fCommon = frag.indexOf('#include <common>');
    const fPars = frag.indexOf('#include <logdepthbuf_pars_fragment>');
    const fColor = frag.indexOf('gl_FragColor');
    const fDepth = frag.indexOf('#include <logdepthbuf_fragment>');
    assert.ok(fCommon >= 0 && fPars > fCommon, `${name} fragment missing ordered common/logdepthbuf_pars_fragment`);
    assert.ok(fColor > fPars && fDepth > fColor, `${name} fragment logdepthbuf_fragment must follow gl_FragColor`);

    assert.ok(!/\d_\d/.test(vert), `${name} vertex contains invalid JS underscore numeric literal`);
    assert.ok(!/\d_\d/.test(frag), `${name} fragment contains invalid JS underscore numeric literal`);
  }
});

test('all new render modules stay under 300 lines and avoid RawShaderMaterial', () => {
  for (const relPath of NEW_RENDER_MODULES) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    const lines = content.trimEnd().split('\n').length;
    assert.ok(lines < 300, `${relPath} has ${lines} lines (limit < 300)`);
    assert.ok(!content.includes('RawShaderMaterial'), `${relPath} must not use RawShaderMaterial`);
  }
});

test('plume scales smoothly with throttle and expands toward vacuum by 100 km', () => {
  const low = computePlumeParams(0, 342_000, 3_420_000, 1.5);
  const mid = computePlumeParams(0, 1_710_000, 3_420_000, 1.5);
  const full = computePlumeParams(0, 3_420_000, 3_420_000, 1.5);
  assert.ok(low.length > 0 && low.length < mid.length && mid.length < full.length);
  assert.equal(computeVacuumBlend(0), 0);

  const midAlt = computeVacuumBlend(30_000);
  const karman = computeVacuumBlend(KARMAN_ALTITUDE);
  const vacuum = computeVacuumBlend(110_000);
  assert.ok(midAlt > 0.5 && midAlt < 0.9);
  assert.ok(karman > 0.95);
  assert.equal(vacuum, 1);

  const plume = createPlumeEffect();
  plume.group.traverse(item => {
    if (!item.isMesh) return;
    assert.ok(item.renderOrder > 3 && item.renderOrder < 4);
    assert.equal(item.material.depthWrite, false);
    assert.equal(item.material.depthTest, true);
  });
  plume.dispose();
});

test('launchpad exhaust smoke bursts within 150 m and dissipates cleanly after liftoff', () => {
  const smoke = createSmokeEffect();
  assert.ok(smoke.mesh.renderOrder > 3 && smoke.mesh.renderOrder < 4);
  assert.equal(smoke.mesh.material.depthWrite, false);
  assert.equal(smoke.mesh.material.depthTest, true);

  const sim = createSimulation();
  const sun = new Vector3(1, 0.68, 0.32).normalize();
  const cam = new Vector3(0, 20, 60);

  sim.step({ throttle: 1 });
  smoke.update(sim.snapshot(), sun, cam);
  for (let i = 0; i < 40; i++) {
    sim.step({ throttle: 1 });
    smoke.update(sim.snapshot(), sun, cam);
  }
  const activeOnPad = smoke.getActiveCount();
  assert.ok(activeOnPad > 15, `Expected smoke bursts near pad, got ${activeOnPad}`);
  assert.equal(smoke.mesh.visible, true);

  const centers = smoke.mesh.geometry.attributes.aCenter.array;
  for (let i = 0; i < activeOnPad; i++) {
    assert.ok(Math.hypot(centers[i * 3], centers[i * 3 + 1], centers[i * 3 + 2]) < 500);
  }

  const highSnap = sim.snapshot();
  highSnap.position.x = EARTH_RADIUS + SMOKE_MAX_ALTITUDE + 40;
  highSnap.time += 0.05;
  smoke.update(highSnap, sun, cam);
  const beforeFade = smoke.getActiveCount();
  for (let i = 0; i < 60; i++) {
    highSnap.time += 0.1;
    smoke.update(highSnap, sun, cam);
  }
  assert.ok(beforeFade > 0);
  assert.equal(smoke.getActiveCount(), 0);
  assert.equal(smoke.mesh.visible, false);
  smoke.dispose();
});

test('aerodynamic heating activates on aggressive ascent and orbital reentry, never on pad or orbit', () => {
  assert.equal(computeHeatingIntensity(0, 0), 0);
  assert.equal(computeHeatingIntensity(450, 35_000), 0);
  assert.equal(computeHeatingIntensity(7_600, 0), 0);

  const aggressiveAscent = computeHeatingIntensity(1_750, 65_000);
  assert.ok(aggressiveAscent > 0.1 && aggressiveAscent < 0.6, `Expected subtle heating, got ${aggressiveAscent}`);

  const reentryPeak = computeHeatingIntensity(6_500, 40_000);
  assert.ok(reentryPeak > 0.75, `Expected strong reentry plasma, got ${reentryPeak}`);

  const plasma = createPlasmaEffect();
  const sim = createSimulation(true);
  const snap = sim.snapshot();
  plasma.update(snap);
  assert.equal(plasma.group.visible, false);

  snap.position = { x: EARTH_RADIUS + 58_000, y: 0, z: 0 };
  snap.velocity = { x: -1_400, y: 0, z: -6_300 };
  snap.telemetry.surfaceSpeed = 6_450;
  snap.telemetry.dynamicPressure = 32_000;
  plasma.update(snap);
  assert.equal(plasma.group.visible, true);
  plasma.group.traverse(item => {
    if (!item.isMesh) return;
    assert.ok(item.renderOrder > 3 && item.renderOrder < 4);
    assert.equal(item.material.depthWrite, false);
    assert.equal(item.material.depthTest, true);
  });
  plasma.dispose();
});

test('rocketView integrates plume, smoke, and plasma while keeping active rocket at origin', () => {
  const scene = new Scene();
  const rocketView = createRocketView(scene);
  const vehicle = compileStack(presets[2].stack);
  const sim = createSimulation(false, vehicle);
  const sun = new Vector3(1, 0.68, 0.32).normalize();
  const cam = new Vector3(0, 15, 70);

  sim.step({ throttle: 1 });
  rocketView(sim.snapshot(), sun, cam);
  assert.deepEqual(scene.children[0].position.toArray(), [0, 0, 0]);

  const other = compileStack(presets[0].stack);
  const sim2 = createSimulation(false, other);
  sim2.step({ throttle: 0.6 });
  rocketView(sim2.snapshot(), sun, cam);
  assert.deepEqual(scene.children[0].position.toArray(), [0, 0, 0]);
  rocketView.dispose();
});
