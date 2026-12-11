import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { bodies } from '../src/physics/solarSystem.js';
import { presets } from '../src/render/graphicsSettings.js';
import { createSurfaceTerrain, TERRAIN_BIOMES } from '../src/render/surfaceTerrain.js';
import { sampleElevation } from '../src/render/terrainNoise.js';

test('sampleElevation is strictly non-negative and finite across mars, moon, and venus', () => {
  for (const biomeId of ['mars', 'moon', 'venus']) {
    const biome = TERRAIN_BIOMES[biomeId];
    for (let i = 0; i < 400; i++) {
      const px = (i * 137.3) % 5000 - 2500;
      const py = (i * 293.7) % 5000 - 2500;
      const pz = (i * 419.1) % 5000 - 2500;
      const h = sampleElevation(px, py, pz, biome);
      assert.ok(Number.isFinite(h) && h >= 0, `${biomeId} sampleElevation returned ${h}`);
    }
    assert.equal(sampleElevation(NaN, 0, 0, biome), 0);
  }
});

test('surfaceTerrain preserves sub-millimeter Float64 patch placement at Venus radius and uses rotated fBm shader', () => {
  const scene = new Scene();
  const radius = bodies.venus.radius; // 6,051,800 m
  const terrain = createSurfaceTerrain(scene, 'venus', radius, presets.default);
  const group = scene.children.at(-1);
  const [mesh] = group.children;
  const center = { x: 1.2e11, y: -3.4e9, z: 4.8e10 };
  const origin = { x: center.x + radius + 50, y: center.y, z: center.z };
  const camNear = { x: radius + 50, y: 0, z: 30 };
  terrain.update(center, origin, camNear, 0, new Vector3(1, 0, 0), presets.default);

  // At origin = center + (R + 50, 0, 0), patch center sits at center + (R, 0, 0), so group.position.x = -50 exactly in Float64.
  assert.ok(Math.abs(group.position.x - (-50)) < 1e-6, `Expected -50.0 m Float64 offset, got ${group.position.x}`);
  assert.ok(Math.abs(group.position.y) < 1e-6 && Math.abs(group.position.z) < 1e-6);

  const frag = mesh.material.fragmentShader;
  assert.match(frag, /mat2\(0\.8,\s*0\.6,\s*-0\.6,\s*0\.8\)/);
  assert.match(frag, /1\.0 - smoothstep\(2200\.0,\s*6350\.0,\s*vPatchDist\)/);
  assert.match(frag, /atan\(-pDir\.z,\s*pDir\.x\)/);
  assert.match(frag, /#include <colorspace_fragment>/);
  assert.doesNotMatch(frag.slice(frag.indexOf('float fbm('), frag.indexOf('void main(')), /\bstep\s*\(/);
  assert.equal(mesh.material.uniforms.uHasPlanetMap.value, 0);
  terrain.dispose();
});
