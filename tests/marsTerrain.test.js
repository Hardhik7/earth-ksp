import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { createMarsVisual } from '../src/render/marsVisual.js';
import { createSurfaceTerrain } from '../src/render/surfaceTerrain.js';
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
        assert.deepEqual(live, attached);
        const key = quality.label + ':' + s.dominantBody;
        if (counts.has(key)) assert.equal(live.size, counts.get(key));
        counts.set(key, live.size);
        assert.equal(renderer.info.memory.geometries, [...attached].filter(r => r.isBufferGeometry).length);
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
  let maxOuterDev = 0;
  for (let i = 0; i < pos.count; i++) {
    const lx = localXZ.getX(i);
    const lz = localXZ.getY(i);
    const d2 = lx * lx + lz * lz;
    const r = Math.hypot(lx, lz);
    const len = Math.sqrt(radius * radius + d2);
    const baseY = -radius * (d2 / (len + radius)) / len;
    const height = Math.abs(pos.getY(i) - baseY);
    if (r <= 25) maxInnerDev = Math.max(maxInnerDev, height);
    else if (r > 100 && r < 4000) maxOuterDev = Math.max(maxOuterDev, height);
  }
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
