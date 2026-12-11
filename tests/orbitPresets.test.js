import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Scene, Vector3 } from 'three';
import { bodies, heliocentricState } from '../src/physics/solarSystem.js';
import { bodyGM, bodyRadius, moonAt } from '../src/physics/bodies.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { framesIlluminatedGlobe, ORBIT_PRESETS, orbitPresetLocation } from '../src/physics/orbitPresets.js';
import { createSimulation } from '../src/physics/simulation.js';
import { dot, length, rotate, unit, vec } from '../src/physics/vectors.js';
import { CAMERA_MAX_ELEVATION, createCamera } from '../src/render/camera.js';
import { createEarth } from '../src/render/earth.js';
import { presets } from '../src/render/graphicsSettings.js';
import { createMoon } from '../src/render/moon.js';
import { createPlanets } from '../src/render/planets.js';
import { createEarthSystem } from '../src/render/scene.js';
import { mapFrame } from '../src/render/trajectory.js';
import { createMemoryProbe } from './renderMemory.js';

const newPresets = [
  ['venus-orbit', 'venus', 400_000],
  ['jupiter-orbit', 'jupiter', 50_000_000],
  ['uranus-orbit', 'uranus', 20_000_000],
  ['neptune-orbit', 'neptune', 20_000_000],
];

const near = (actual, expected, tolerance) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${actual} differs from ${expected} by more than ${tolerance}`,
);

test('index.html Orbits dropdown matches ORBIT_PRESETS outward order', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const selectMatch = html.match(/<select id="orbit-preset"[\s\S]*?<\/select>/);
  assert.ok(selectMatch, 'orbit-preset select should exist in index.html');
  const values = [...selectMatch[0].matchAll(/<option value="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(values, ORBIT_PRESETS.map(p => p.id));
});

for (const [presetId, bodyId, expectedAlt] of newPresets) {
  test(`${presetId} spawns on sunlit equatorial circular orbit above atmosphere with framed camera`, () => {
    const sim = createSimulation(presetId);
    const snap = sim.snapshot();
    assert.equal(snap.dominantBody, bodyId);
    assert.ok(snap.telemetry.altitude > bodies[bodyId].atmosphere.top, 'altitude must exceed atmosphere cutoff');
    near(snap.telemetry.altitude, expectedAlt, 1e-3);

    const expectedSpeed = Math.sqrt(bodyGM(bodyId) / (bodyRadius(bodyId) + expectedAlt));
    near(snap.telemetry.orbitalSpeed, expectedSpeed, 1e-4);
    near(snap.telemetry.dynamicPressure, 0, 0);
    near(snap.relative.position.y, 0, 1e-6);
    near(snap.relative.velocity.y, 0, 1e-6);
    assert.ok(Object.values(snap.relative.position).every(Number.isFinite));
    assert.ok(Object.values(snap.relative.velocity).every(Number.isFinite));
    assert.ok(Number.isFinite(snap.telemetry.altitude) && Number.isFinite(snap.telemetry.orbitalSpeed));

    const orbit = orbitalElements(snap);
    assert.ok(orbit.circular, `${presetId} should be circular`);

    // Sunlit side: craft radial direction is opposite the planet's heliocentric vector.
    assert.ok(dot(unit(snap.relative.position), unit(heliocentricState(bodyId, 0).position)) < -0.99);

    // Camera reset frames toward the illuminated globe.
    const rig = createCamera({ addEventListener() {} });
    rig.camera.aspect = 16 / 9;
    rig.reset(presetId, 60);
    const flight = mapFrame(snap, false);
    const eye = rig.update(snap.position, 0, flight);
    const towardPlanet = new Vector3().subVectors(flight.center, eye);
    const offset = rig.camera.getWorldDirection(new Vector3()).angleTo(towardPlanet);
    assert.ok(offset < 0.15, `camera should look toward ${bodyId}, offset=${offset}`);

    // Rails propagation stays circular and finite.
    near(sim.advanceRails(10_000), 10_000, 1e-6);
    const after = sim.snapshot();
    near(after.telemetry.altitude, expectedAlt, 1e-2);
    near(length(after.relative.velocity), expectedSpeed, 1e-3);
    assert.ok(orbitPresetLocation(presetId).includes(bodyId[0].toUpperCase() + bodyId.slice(1)));
  });
}

test('cycling through all planet presets keeps Three.js texture and geometry memory bounded', () => {
  const scene = new Scene();
  const sun = new Vector3(1, 0, 0);
  const system = createEarthSystem(scene, () => createEarth(scene, sun), () => createMoon(scene, sun));
  const planets = createPlanets(scene);
  const renderer = createMemoryProbe();
  const live = new Set();
  const counts = new Map();

  function track(resource) {
    if (!resource || live.has(resource)) return;
    renderer.register(resource);
    live.add(resource);
    resource.addEventListener('dispose', () => live.delete(resource));
  }

  const scenarios = [false, ...ORBIT_PRESETS.map(p => (p.id === 'orbit' ? true : p.id))];
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const scenario of scenarios) {
      const snap = createSimulation(scenario).snapshot();
      const eye = snap.position;
      const moon = moonAt(snap.time);
      system.update(snap.dominantBody, eye, moon.position);
      system.earth?.(eye, eye, snap.time, sun);
      system.moon?.(eye, eye, moon);
      planets(snap, eye, eye, false, presets['very-low']);

      const attached = new Set();
      scene.traverse(({ geometry, material }) => {
        for (const r of [geometry, material, material?.map,
          ...Object.values(material?.uniforms ?? {}).map(u => u.value).filter(v => v?.isTexture)]) {
          if (r) { attached.add(r); track(r); }
        }
      });

      assert.ok([...attached].every(r => live.has(r)));
      if (snap.dominantBody !== 'earth' && snap.dominantBody !== 'moon') {
        assert.equal(live.size, attached.size);
      }
      const key = String(scenario);
      if (counts.has(key)) assert.equal(live.size, counts.get(key));
      counts.set(key, live.size);
      const { textures, geometries } = renderer.info.memory;
      assert.equal(geometries, [...live].filter(r => r.isBufferGeometry).length);
      const expectedTextures = (snap.dominantBody === 'earth' || snap.dominantBody === 'moon')
        ? 6 : snap.dominantBody === 'saturn' ? 2 : 1;
      assert.equal(textures, expectedTextures);
    }
  }
});

for (const [presetId, bodyId, expectedLabel] of [
  ['moon-landing', 'moon', 'Moon approach · 1 km'],
  ['mars-landing', 'mars', 'Mars approach · 1 km'],
  ['venus-landing', 'venus', 'Venus approach · 1 km'],
]) {
  test(`${presetId} spawns at 1 km sunlit altitude with surface-matched velocity and upright radial attitude`, () => {
    const sim = createSimulation(presetId);
    const snap = sim.snapshot();
    assert.equal(snap.dominantBody, bodyId);
    near(length(snap.relative.position) - bodyRadius(bodyId), 1_000, 1e-6);
    assert.ok(snap.telemetry.altitude > 900 && snap.telemetry.altitude <= 1_000);
    assert.ok(Object.values(snap.relative.position).every(Number.isFinite));
    assert.ok(Object.values(snap.relative.velocity).every(Number.isFinite));
    assert.ok(Object.values(snap.attitude).every(Number.isFinite));
    assert.ok(Number.isFinite(snap.telemetry.surfaceSpeed) && Number.isFinite(snap.telemetry.orbitalSpeed));

    // Sunlit equatorial side.
    const radialUp = unit(snap.relative.position);
    assert.ok(dot(radialUp, unit(heliocentricState(bodyId, 0).position)) < -0.99);

    // Surface-matched velocity + -2 m/s descent: ~0 m/s horizontal surface speed, ~2 m/s total surface speed.
    near(snap.telemetry.surfaceSpeed, 2, 1e-4);
    assert.equal(snap.sas, true);
    assert.equal(snap.sasMode, 'stability');

    // Upright radial attitude: nose (+Y in craft frame) aligns with radialUp.
    const nose = rotate(vec(0, 1, 0), snap.attitude);
    near(dot(nose, radialUp), 1, 1e-9);

    assert.equal(orbitPresetLocation(presetId), expectedLabel);
    assert.equal(framesIlluminatedGlobe(presetId), false);

    // Camera reset does not use orbital pitch-up elevation.
    const rig = createCamera({ addEventListener() {} });
    rig.reset(presetId, 20);
    assert.ok(rig.getState().flight.elevation < CAMERA_MAX_ELEVATION - 0.1);
  });
}
