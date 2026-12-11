import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { bodies } from '../src/physics/solarSystem.js';
import { createSimulation } from '../src/physics/simulation.js';
import { add, length, vec } from '../src/physics/vectors.js';
import { createPlanets } from '../src/render/planets.js';
import { createSaturnVisual } from '../src/render/saturnVisual.js';
import { createCloudyPlanetVisual } from '../src/render/cloudyPlanetVisual.js';
import { createMapRing, createSaturnRings } from '../src/render/planetRings.js';
import { presets } from '../src/render/graphicsSettings.js';
import { createMemoryProbe } from './renderMemory.js';

test('createSaturnVisual and createSaturnRings mount in Node, tilt sunlight, and dispose cleanly across switches', () => {
  const visual = createSaturnVisual(bodies.saturn.radius);
  const rings = createSaturnRings(bodies.saturn.radius);
  const mapRing = createMapRing(bodies.saturn.radius);
  assert.ok(visual.albedo?.isTexture && visual.atmosphere?.isMesh && mapRing?.isMesh);
  const sun = new Vector3(0.8, 0.4, -0.4).normalize();
  visual.update(vec(1e8, 3e7, 0), sun, presets.default);
  rings.update(vec(1e8, 3e7, 0), sun, presets['very-low']);
  assert.ok(Math.abs(visual.material.uniforms.sunlight.value.y) > 0.1);
  assert.equal(rings.mesh.material.uniforms.uDetailLevel.value, 0);
  visual.dispose();
  rings.dispose();
  mapRing.geometry.dispose();
  mapRing.material.dispose();

  const scene = new Scene(), probe = createMemoryProbe();
  const planets = createPlanets(scene);
  const live = new Set(), counts = new Map();
  for (let i = 0; i < 4; i++) {
    for (const scenario of ['saturn-orbit', false]) {
      const s = createSimulation(scenario).snapshot();
      const quality = i % 2 ? presets['very-low'] : presets.default;
      planets(s, s.position, s.position, false, quality);
      const attached = new Set();
      scene.traverse(({ geometry, material }) => {
        for (const r of [geometry, material, material?.map,
          ...Object.values(material?.uniforms ?? {}).map(u => u.value).filter(v => v?.isTexture)]) {
          if (r) {
            attached.add(r);
            if (!live.has(r)) { probe.register(r); live.add(r); r.addEventListener('dispose', () => live.delete(r)); }
          }
        }
      });
      assert.deepEqual(live, attached);
      const key = `${quality.label}:${scenario}`;
      if (counts.has(key)) assert.equal(live.size, counts.get(key));
      counts.set(key, live.size);
      if (scenario === 'saturn-orbit') {
        const ring = scene.getObjectByName('Saturn rings');
        assert.ok(Math.abs(ring.material.uniforms.sunlight.value.y) > 0.1);
      } else {
        assert.equal(probe.info.memory.textures, 0);
      }
    }
  }
});

test('cloudy planet visuals mount in Node, render/dispose Uranus ring, and bound memory across all 4 presets', () => {
  for (const id of ['venus', 'jupiter', 'uranus', 'neptune']) {
    const visual = createCloudyPlanetVisual(id, bodies[id].radius);
    assert.ok(visual.albedo?.isTexture && visual.atmosphere?.isMesh);
    assert.equal(Boolean(visual.extraMesh), id === 'uranus');
    const sun = new Vector3(0.6, 0.5, -0.6).normalize();
    visual.update(vec(bodies[id].radius * 3, 0, 0), sun, presets.default);
    assert.ok(visual.atmosphere.visible);
    if (id === 'uranus') {
      assert.ok(visual.extraMesh.visible);
      assert.deepEqual(visual.extraMesh.material.uniforms.uSunlight.value, sun);
    }
    visual.update(vec(bodies[id].radius * 3, 0, 0), sun, presets['very-low']);
    assert.equal(visual.atmosphere.visible, false);
    if (id === 'uranus') assert.equal(visual.extraMesh.visible, false);
    visual.dispose();
  }

  const scene = new Scene(), probe = createMemoryProbe();
  const planets = createPlanets(scene);
  const live = new Set(), counts = new Map();
  const cycle = ['venus-orbit', 'jupiter-orbit', 'uranus-orbit', 'neptune-orbit', false];
  for (let i = 0; i < 3; i++) {
    for (const scenario of cycle) {
      const s = createSimulation(scenario).snapshot();
      const quality = i % 2 ? presets['very-low'] : presets.default;
      planets(s, s.position, s.position, false, quality);
      const attached = new Set();
      scene.traverse(({ geometry, material }) => {
        for (const r of [geometry, material, material?.map,
          ...Object.values(material?.uniforms ?? {}).map(u => u.value).filter(v => v?.isTexture)]) {
          if (r) {
            attached.add(r);
            if (!live.has(r)) { probe.register(r); live.add(r); r.addEventListener('dispose', () => live.delete(r)); }
          }
        }
      });
      assert.deepEqual(live, attached);
      const key = `${quality.label}:${scenario}`;
      if (counts.has(key)) assert.equal(live.size, counts.get(key));
      counts.set(key, live.size);
      assert.equal(probe.info.memory.geometries, [...attached].filter(r => r.isBufferGeometry).length);
      if (scenario === false) {
        assert.equal(probe.info.memory.textures, 0);
      }
    }
  }
});
