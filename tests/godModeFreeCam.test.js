import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  advanceSimTime, applyTeleport, buildCameraTeleport, buildCustomTeleport, buildPresetState, GOD_PRESETS,
} from '../src/dev/godMode.js';
import { bodyGM, bodyRadius, moonAt } from '../src/physics/bodies.js';
import { EARTH_RADIUS, MOON_RADIUS } from '../src/physics/constants.js';
import { groundVelocity } from '../src/physics/earthFrame.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { createSimulation } from '../src/physics/simulation.js';
import { dot, length, rotate, sub, unit } from '../src/physics/vectors.js';
import { computeFreeCamStep, FREE_CAM_BOOST, FREE_CAM_MAX_PITCH } from '../src/render/freeCamera.js';

test('God Mode presets generate accurate physical states for all 7 scenarios', () => {
  assert.equal(GOD_PRESETS.length, 7);

  const pad = buildPresetState('launchpad', 0);
  assert.equal(pad.dominantBody, 'earth');
  assert.equal(pad.landed, true);
  assert.ok(Math.abs(length(pad.position) - (EARTH_RADIUS + 2)) < 1e-6);

  const clouds = buildPresetState('clouds', 0);
  assert.ok(Math.abs(length(clouds.position) - (EARTH_RADIUS + 12_000)) < 1e-6);
  assert.equal(length(clouds.velocity), 0);

  const reentry = buildPresetState('reentry', 0);
  assert.ok(Math.abs(length(reentry.position) - (EARTH_RADIUS + 115_000)) < 1e-6);
  const reentryOrbit = orbitalElements(reentry);
  assert.ok(Math.abs(reentryOrbit.pe.altitude - 42_000) < 10);
  assert.equal(reentry.sasMode, 'retrograde');
  const nose = rotate({ x: 0, y: 1, z: 0 }, reentry.attitude);
  assert.ok(dot(nose, unit(reentry.velocity)) < -0.999);

  const leo = buildPresetState('leo', 0);
  assert.ok(Math.abs(length(leo.position) - (EARTH_RADIUS + 500_000)) < 1e-6);
  assert.ok(Math.abs(length(leo.velocity) - Math.sqrt(bodyGM('earth') / (EARTH_RADIUS + 500_000))) < 1e-6);

  const high = buildPresetState('high', 0);
  assert.ok(Math.abs(length(high.position) - (EARTH_RADIUS + 18_000_000)) < 1e-6);

  const moonOrbit = buildPresetState('moon-orbit', 0);
  assert.equal(moonOrbit.dominantBody, 'moon');
  assert.ok(Math.abs(length(moonOrbit.position) - (MOON_RADIUS + 100_000)) < 1e-6);
  assert.ok(Math.abs(length(moonOrbit.velocity) - Math.sqrt(bodyGM('moon') / (MOON_RADIUS + 100_000))) < 1e-6);

  const moonLand = buildPresetState('moon-landing', 0);
  assert.equal(moonLand.dominantBody, 'moon');
  assert.ok(Math.abs(length(moonLand.position) - (MOON_RADIUS + 2_000)) < 1e-6);
  const relVel = sub(moonLand.velocity, groundVelocity(moonLand.position, 'moon'));
  assert.ok(Math.abs(dot(relVel, unit(moonLand.position)) + 10) < 1e-6);
});

test('Custom teleport and camera teleport support Earth and Moon circular orbits and hover', () => {
  const orbit = buildCustomTeleport({ body: 'earth', altitudeKm: 300, latDeg: 28, lonDeg: -80, mode: 'orbit' }, 1200);
  const r = length(orbit.position);
  assert.ok(Math.abs(r - (EARTH_RADIUS + 300_000)) < 1e-5);
  assert.ok(Math.abs(length(orbit.velocity) - Math.sqrt(bodyGM('earth') / r)) < 1e-6);
  assert.ok(Math.abs(dot(orbit.position, orbit.velocity)) < 1e-3);

  const hover = buildCustomTeleport({ body: 'moon', altitudeKm: 5, latDeg: -10, lonDeg: 45, mode: 'hover' }, 500);
  assert.equal(hover.dominantBody, 'moon');
  assert.ok(Math.abs(length(hover.position) - (bodyRadius('moon') + 5_000)) < 1e-5);

  const moon = moonAt(0);
  const camMoon = buildCameraTeleport([moon.position.x + MOON_RADIUS + 500, moon.position.y, moon.position.z], 0);
  assert.equal(camMoon.dominantBody, 'moon');
  assert.ok(Math.abs(camMoon.position.x - (MOON_RADIUS + 500)) < 1e-6);
});

test('Cheats (infiniteFuel, freezePhysics, gravityMultiplier) and time scrubber behave physically', () => {
  const sim = createSimulation(false);
  const initialFuel = sim.snapshot().fuel[0];
  sim.mutateState(state => {
    applyTeleport(state, buildPresetState('clouds', 0));
    state.cheats = { infiniteFuel: true, unbreakable: true, freezePhysics: true, gravityMultiplier: 0 };
  });
  const frozenPos = { ...sim.snapshot().position };
  sim.step({ throttle: 1 }, 1 / 60);
  assert.deepEqual(sim.snapshot().position, frozenPos);
  assert.equal(sim.snapshot().fuel[0], initialFuel);

  sim.mutateState(state => { state.cheats.freezePhysics = false; });
  sim.step({ throttle: 1 }, 1 / 60);
  assert.equal(sim.snapshot().fuel[0], initialFuel);
  assert.ok(length(sim.snapshot().velocity) > 0);

  sim.mutateState(state => advanceSimTime(state, 3600));
  assert.ok(sim.snapshot().time >= 3600);
});

test('Free-Cam moves in Float64 with sub-meter precision, clamps pitch, and applies 8x Shift boost', () => {
  const basePos = [EARTH_RADIUS + 2, 0, 0];
  const stateA = { position: [...basePos], yaw: 0, pitch: 2.0, speed: 10 };
  const { up } = computeFreeCamStep(stateA, { forward: 1, boost: false }, 0.5);
  assert.equal(stateA.pitch, FREE_CAM_MAX_PITCH);
  assert.ok(Math.abs(up.x - 1) < 1e-9);

  const stateB = { position: [...basePos], yaw: 0, pitch: 0, speed: 10 };
  computeFreeCamStep(stateB, { strafe: 1, boost: false }, 1.0);
  const deltaNormal = Math.hypot(
    stateB.position[0] - basePos[0],
    stateB.position[1] - basePos[1],
    stateB.position[2] - basePos[2],
  );
  assert.ok(Math.abs(deltaNormal - 10) < 1e-6);

  const stateBoost = { position: [...basePos], yaw: 0, pitch: 0, speed: 10 };
  computeFreeCamStep(stateBoost, { strafe: 1, boost: true }, 1.0);
  const deltaBoost = Math.hypot(
    stateBoost.position[0] - basePos[0],
    stateBoost.position[1] - basePos[1],
    stateBoost.position[2] - basePos[2],
  );
  assert.ok(Math.abs(deltaBoost - 10 * FREE_CAM_BOOST) < 1e-5);
});

test('All new and edited dev/render/ui modules stay under 300 lines', () => {
  const files = [
    'src/dev/godMode.js',
    'src/dev/godModeUi.js',
    'src/render/freeCamera.js',
    'src/render/camera.js',
    'src/render/renderer.js',
    'src/render/rocketView.js',
    'src/render/trajectory.js',
    'src/physics/simulation.js',
    'src/physics/flight.js',
    'src/physics/recovery.js',
    'src/physics/state.js',
    'src/ui/controls.js',
    'src/main.js',
  ];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).length;
    assert.ok(lines < 300, `${file} has ${lines} lines (limit < 300)`);
  }
});
