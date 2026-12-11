import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { createMarsVisual } from '../src/render/marsVisual.js';
import { createSurfaceTerrain, TERRAIN_BIOMES } from '../src/render/surfaceTerrain.js';
import { createPlanets } from '../src/render/planets.js';
import { createEarthSystem } from '../src/render/scene.js';
import { createEarth } from '../src/render/earth.js';
import { createMoon } from '../src/render/moon.js';
import { createSimulation } from '../src/physics/simulation.js';
import { bodies } from '../src/physics/solarSystem.js';
import { moonAt } from '../src/physics/bodies.js';
import { presets } from '../src/render/graphicsSettings.js';
import { createMemoryProbe } from './renderMemory.js';

test('marsVisual and surfaceTerrain mount and dispose cleanly across Mars orbit <-> Launchpad switches', () => {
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

  for (let round = 0; round < 3; round++) {
    for (const quality of [presets.default, presets['very-low']]) {
      for (const scenario of ['mars-orbit', false]) {
        const s = createSimulation(scenario).snapshot();
        const eye = s.position;
        const moon = moonAt(s.time);
        system.update(s.dominantBody, eye, moon.position);
        system.earth?.(eye, eye, s.time, sun);
        system.moon?.(eye, eye, moon);
        planets(s, eye, eye, false, quality);

        const attached = new Set();
        scene.traverse(({ geometry, material }) => {
          for (const r of [geometry, material, material?.map,
            ...Object.values(material?.uniforms ?? {}).map(u => u.value).filter(v => v?.isTexture)]) {
            if (r) { attached.add(r); track(r); }
          }
        });
        if (s.dominantBody !== 'moon') {
          assert.equal(live.size, attached.size);
          assert.equal(renderer.info.memory.geometries, [...attached].filter(r => r.isBufferGeometry).length);
        } else {
          assert.ok(live.size >= attached.size);
        }
        const key = `${quality.label}:${s.dominantBody}`;
        if (round >= 1) {
          if (counts.has(key)) {
            assert.equal(live.size, counts.get(key));
            assert.equal(renderer.info.memory.geometries, counts.get(`${key}:geos`));
          }
          counts.set(key, live.size);
          counts.set(`${key}:geos`, renderer.info.memory.geometries);
        }
      }
    }
  }
});

test('surfaceTerrain keeps 25 m clear zone flat, adds relief outside, and hides on very-low or >= 25 km', () => {
  const scene = new Scene();
  const radius = bodies.mars.radius;
  const terrain = createSurfaceTerrain(scene, 'mars', radius, presets.default);
  const group = scene.children.at(-1);
  const [mesh, boulders] = group.children;
  assert.equal(mesh.renderOrder, 2);
  assert.equal(boulders.renderOrder, 3);

  const center = { x: 0, y: 0, z: 0 };
  const origin = { x: 0, y: radius + 50, z: 0 };
  const camNear = { x: 0, y: radius + 50, z: 30 };
  const sun = new Vector3(0.5, 0.8, 0.3).normalize();

  terrain.update(center, origin, camNear, 0, sun, presets.default);
  assert.equal(group.visible, true);

  const pos = mesh.geometry.attributes.position;
  const localXZ = mesh.geometry.attributes.aLocalXZ;
  let maxInnerDev = 0;
  let minAboveSphere = Infinity;
  let maxOuterDev = 0;
  for (let i = 0; i < pos.count; i++) {
    const lx = localXZ.getX(i);
    const lz = localXZ.getY(i);
    const d2 = lx * lx + lz * lz;
    const r = Math.hypot(lx, lz);
    const len = Math.sqrt(radius * radius + d2);
    const baseY = -radius * (d2 / (len + radius)) / len;
    const lift = 0.08 + Math.min(5.0, d2 * 2e-5);
    const clearance = pos.getY(i) - baseY;
    minAboveSphere = Math.min(minAboveSphere, clearance);
    if (r <= 25) maxInnerDev = Math.max(maxInnerDev, Math.abs(clearance - lift * (radius / len)));
    else if (r > 100 && r < 4000) maxOuterDev = Math.max(maxOuterDev, Math.abs(clearance - lift * (radius / len)));
  }
  assert.ok(minAboveSphere >= 0.0799, `Expected terrain strictly above base sphere (>= 0.08 m), got ${minAboveSphere}`);
  assert.ok(maxInnerDev < 1e-3, `Expected flat clear zone, got ${maxInnerDev}`);
  assert.ok(maxOuterDev > 0.25, `Expected terrain relief outside 25 m, got ${maxOuterDev}`);

  terrain.update(center, origin, camNear, 0, sun, presets['very-low']);
  assert.equal(group.visible, false);

  const highOrigin = { x: 0, y: radius + 25_000, z: 0 };
  const highCam = { x: 0, y: radius + 25_000, z: 30 };
  terrain.update(center, highOrigin, highCam, 0, sun, presets.default);
  assert.equal(group.visible, false);

  terrain.dispose();
  assert.equal(scene.children.length, 0);
});

test('marsVisual headless fallback initializes and disposes cleanly', () => {
  const mars = createMarsVisual(bodies.mars.radius, presets.default);
  assert.ok(mars.albedo?.isTexture);
  assert.ok(mars.material.isShaderMaterial);
  assert.ok(mars.atmosphere.isMesh);
  mars.update({ x: 0, y: bodies.mars.radius + 10_000, z: 0 }, new Vector3(1, 0, 0), presets.default);
  assert.equal(mars.atmosphere.visible, true);
  mars.update({ x: 0, y: bodies.mars.radius + 10_000, z: 0 }, new Vector3(1, 0, 0), presets['very-low']);
  assert.equal(mars.atmosphere.visible, false);
  mars.dispose();
});

test('createMarsVisual builds cleanly in Node and disposes with zero memory leaks', () => {
  const probe = createMemoryProbe();
  const live = new Set();
  const track = (r) => {
    if (!r || live.has(r)) return;
    probe.register(r);
    live.add(r);
    r.addEventListener('dispose', () => live.delete(r));
  };

  const mars = createMarsVisual(bodies.mars.radius, presets.default);
  track(mars.albedo);
  track(mars.material.uniforms.uNormalRough.value);
  track(mars.material);
  track(mars.atmosphere.material);
  track(mars.atmosphere.geometry);

  assert.equal(live.size, 5);
  assert.match(mars.material.vertexShader, /vLocalNormal/);
  assert.match(mars.material.vertexShader, /vPoleAxis/);
  assert.match(mars.material.fragmentShader, /smoothstep\(0\.78,\s*0\.96/);
  assert.doesNotMatch(mars.material.fragmentShader, /reliefShadow/);

  mars.update({ x: bodies.mars.radius * 2, y: 0, z: 0 }, new Vector3(1, 0, 0), presets.default);
  mars.dispose();

  assert.equal(live.size, 0);
  assert.equal(probe.info.memory.textures, 0);
  assert.equal(probe.info.memory.geometries, 0);
});

test('TERRAIN_BIOMES defines mars, moon, and venus with expected haze densities and detailAmp', () => {
  assert.ok(TERRAIN_BIOMES.mars && TERRAIN_BIOMES.moon && TERRAIN_BIOMES.venus);
  assert.equal(TERRAIN_BIOMES.moon.hazeDensity, 0);
  assert.ok(TERRAIN_BIOMES.venus.hazeDensity > TERRAIN_BIOMES.mars.hazeDensity);
  for (const id of ['mars', 'moon', 'venus']) {
    assert.ok(Number.isFinite(TERRAIN_BIOMES[id].detailAmp) && TERRAIN_BIOMES[id].detailAmp > 0);
  }
});

test('moon and venus surfaceTerrain flatten 25 m clear zone, add relief outside, and hide on very-low or >= 25 km', () => {
  for (const biomeId of ['moon', 'venus']) {
    const scene = new Scene();
    const radius = bodies[biomeId].radius;
    const terrain = createSurfaceTerrain(scene, biomeId, radius, presets.default);
    const group = scene.children.at(-1);
    const [mesh, boulders] = group.children;
    assert.equal(mesh.renderOrder, 2);
    assert.equal(boulders.renderOrder, 3);

    const center = { x: 0, y: 0, z: 0 };
    const origin = { x: 0, y: radius + 50, z: 0 };
    const camNear = { x: 0, y: radius + 50, z: 30 };
    const sun = new Vector3(0.5, 0.8, 0.3).normalize();

    terrain.update(center, origin, camNear, 0, sun, presets.default);
    assert.equal(group.visible, true);

    const pos = mesh.geometry.attributes.position;
    const localXZ = mesh.geometry.attributes.aLocalXZ;
    let maxInnerDev = 0;
    let minAboveSphere = Infinity;
    let maxOuterDev = 0;
    for (let i = 0; i < pos.count; i++) {
      const lx = localXZ.getX(i);
      const lz = localXZ.getY(i);
      const d2 = lx * lx + lz * lz;
      const r = Math.hypot(lx, lz);
      const len = Math.sqrt(radius * radius + d2);
      const baseY = -radius * (d2 / (len + radius)) / len;
      const lift = 0.08 + Math.min(5.0, d2 * 2e-5);
      const clearance = pos.getY(i) - baseY;
      assert.ok(Number.isFinite(clearance), `${biomeId} vertex height must be finite`);
      minAboveSphere = Math.min(minAboveSphere, clearance);
      if (r <= 25) maxInnerDev = Math.max(maxInnerDev, Math.abs(clearance - lift * (radius / len)));
      else if (r > 100 && r < 4000) maxOuterDev = Math.max(maxOuterDev, Math.abs(clearance - lift * (radius / len)));
    }
    assert.ok(minAboveSphere >= 0.0799, `${biomeId}: expected terrain >= 0.08 m above sphere, got ${minAboveSphere}`);
    assert.ok(maxInnerDev < 1e-3, `${biomeId}: expected flat clear zone, got ${maxInnerDev}`);
    assert.ok(maxOuterDev > 0.25, `${biomeId}: expected terrain relief outside 25 m, got ${maxOuterDev}`);

    terrain.update(center, origin, camNear, 0, sun, presets['very-low']);
    assert.equal(group.visible, false);

    const highOrigin = { x: 0, y: radius + 25_000, z: 0 };
    const highCam = { x: 0, y: radius + 25_000, z: 30 };
    terrain.update(center, highOrigin, highCam, 0, sun, presets.default);
    assert.equal(group.visible, false);

    terrain.dispose();
    assert.equal(scene.children.length, 0);
  }
});

test('Lunar orbit <-> Venus orbit <-> Launchpad cycles preserve bounded Three.js memory counters', () => {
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

  for (let round = 0; round < 3; round++) {
    for (const quality of [presets.default, presets['very-low']]) {
      for (const scenario of ['lunar-orbit', 'venus-orbit', false]) {
        const s = createSimulation(scenario).snapshot();
        const eye = s.position;
        const moon = moonAt(s.time);
        system.update(s.dominantBody, eye, moon.position);
        system.earth?.(eye, eye, s.time, sun);
        system.moon?.(eye, eye, moon, { quality, mapActive: false });
        planets(s, eye, eye, false, quality);

        const attached = new Set();
        scene.traverse(({ geometry, material }) => {
          for (const r of [geometry, material, material?.map,
            ...Object.values(material?.uniforms ?? {}).map(u => u.value).filter(v => v?.isTexture)]) {
            if (r) { attached.add(r); track(r); }
          }
        });
        if (s.dominantBody !== 'moon') {
          assert.equal(live.size, attached.size);
          assert.equal(renderer.info.memory.geometries, [...attached].filter(r => r.isBufferGeometry).length);
        } else {
          assert.ok(live.size >= attached.size);
        }
        const key = `${quality.label}:${s.dominantBody}`;
        if (round >= 1) {
          if (counts.has(key)) {
            assert.equal(live.size, counts.get(key));
            assert.equal(renderer.info.memory.geometries, counts.get(`${key}:geos`));
          }
          counts.set(key, live.size);
          counts.set(`${key}:geos`, renderer.info.memory.geometries);
        }
      }
    }
  }
});
