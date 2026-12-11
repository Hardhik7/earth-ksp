import assert from 'node:assert/strict';
import test from 'node:test';
import { LineLoop, Mesh, Scene, Vector3 } from 'three';
import { moonAt } from '../src/physics/bodies.js';
import { EARTH_RADIUS, MOON_MEAN_MOTION, MOON_ORBIT_RADIUS, MOON_RADIUS } from '../src/physics/constants.js';
import { NORTH_AXIS, rotateEarth } from '../src/physics/earthFrame.js';
import { add, dot, vec } from '../src/physics/vectors.js';
import { createLunarMap } from '../src/render/lunarMap.js';
import { createMoon } from '../src/render/moon.js';
import { moonFragment, moonVertex } from '../src/render/shaders/moon.glsl.js';

test('crater shader supports logarithmic depth in both stages', () => {
  for (const [source, stage, output] of [[moonVertex, 'vertex', 'gl_Position'], [moonFragment, 'fragment', 'gl_FragColor']]) {
    assert.ok(source.includes('#include <common>'));
    assert.ok(source.indexOf('#include <logdepthbuf_pars_' + stage + '>') > source.indexOf('#include <common>'));
    assert.ok(source.indexOf('#include <logdepthbuf_' + stage + '>') > source.indexOf(output));
  }
});

test('lunar surface patches keep small local offsets at touchdown as the Moon moves', () => {
  const scene = new Scene();
  const draw = createMoon(scene, new Vector3(1, 0, 0));
  for (const t of [0, 374921.25]) {
    const moon = moonAt(t);
    const origin = add(moon.position, rotateEarth(vec(MOON_RADIUS), moon.angle));
    draw(add(origin, rotateEarth(vec(7, 3, 2), moon.angle)), origin, moon);
    const nearest = scene.children
      .filter(c => c.isMesh && !c.isInstancedMesh)
      .reduce((a, b) => a.position.lengthSq() < b.position.lengthSq() ? a : b);
    assert.ok(nearest.position.length() < 100);
    assert.ok(nearest.geometry.attributes.position.array.every(n => Math.abs(n) < 150));
    assert.equal(nearest.rotation.y, moon.angle);
    assert.ok(nearest.material.isShaderMaterial);
  }
});

test('Map View lunar ring and SOI sphere lie in Earth equatorial plane matching moonAt', () => {
  const scene = new Scene();
  const drawMap = createLunarMap(scene);
  const ring = scene.children.find(child => child instanceof LineLoop);
  const soiSphere = scene.children.find(child => child instanceof Mesh);
  assert.ok(ring && soiSphere);

  const period = 2 * Math.PI / MOON_MEAN_MOTION;
  const origin = vec(EARTH_RADIUS + 500_000, 0, 0);
  const moon = moonAt(period * 0.37);
  drawMap({ active: true, moon }, origin);

  assert.equal(ring.visible, true);
  assert.equal(soiSphere.visible, true);
  assert.equal(soiSphere.position.y, 0);
  assert.ok(Math.abs(soiSphere.position.x - (moon.position.x - origin.x)) < 1e-6);
  assert.ok(Math.abs(soiSphere.position.z - (moon.position.z - origin.z)) < 1e-6);

  const coords = ring.geometry.attributes.position.array;
  for (let i = 0; i < coords.length / 3; i++) {
    const sample = moonAt(period * i / (coords.length / 3)).position;
    const world = vec(coords[i * 3] + origin.x, coords[i * 3 + 1] + origin.y, coords[i * 3 + 2] + origin.z);
    assert.equal(dot(world, NORTH_AXIS), 0);
    assert.ok(Math.abs(world.x - sample.x) < 100);
    assert.ok(Math.abs(world.z - sample.z) < 100);
    assert.ok(Math.abs(Math.hypot(world.x, world.y, world.z) - MOON_ORBIT_RADIUS) < 100);
  }
});
