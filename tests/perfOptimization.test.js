import { createShadowUpdates } from '../src/render/shadowUpdates.js';
import { createFrameGate } from '../src/render/frameGate.js';
import { createEarthSystem } from '../src/render/scene.js';
import { createEarth } from '../src/render/earth.js';
import { createMoon } from '../src/render/moon.js';
import { moonAt } from '../src/physics/bodies.js';
import { flyFrame } from '../src/flightStep.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, DirectionalLight, PerspectiveCamera, Vector3, Mesh, Scene, SphereGeometry,
} from 'three';
import { computeVeryLowSkyColor } from '../src/render/renderer.js';
import { mergeNormalized } from '../src/render/mergeBatch.js';
import { buildLaunchpadModel } from '../src/render/launchpadMesh.js';
import { createLaunchComplex } from '../src/render/launchComplex.js';
import {
  createGraphicsSettings, getPlanetTier, getRendererOptions, presets,
} from '../src/render/graphicsSettings.js';
import { createPlanets } from '../src/render/planets.js';
import { startFlightLoop } from '../src/flightLoop.js';
import { createPerfHud } from '../src/ui/perfHud.js';
import { createSimulation } from '../src/physics/simulation.js';

test('mergeNormalized strips mismatched attributes, disposes sources, and merges cleanly', () => {
  const box = new BoxGeometry(1, 1, 1);
  const cyl = new CylinderGeometry(0.5, 0.5, 2, 8);
  box.setAttribute('extraOnlyOnBox', new Float32BufferAttribute(new Float32Array(24), 1));
  let disposed = 0;
  box.addEventListener('dispose', () => disposed++);
  cyl.addEventListener('dispose', () => disposed++);

  const merged = mergeNormalized([box, cyl]);
  assert.ok(merged);
  assert.equal(disposed, 2);
  assert.ok(merged.getAttribute('position'));
  assert.ok(merged.getAttribute('normal'));
  assert.equal(merged.getAttribute('extraOnlyOnBox'), undefined);
  merged.dispose();
});

test('static launchpad and launch complex merge into few draw-call meshes', () => {
  const pad = buildLaunchpadModel();
  let padMeshes = 0;
  pad.group.traverse(obj => { if (obj instanceof Mesh) padMeshes++; });
  // 10 static material meshes + 3 swing arms (5 meshes each) = 25 << 200+ unmerged primitives.
  const staticMeshes = pad.group.children.filter(obj => obj instanceof Mesh);
  assert.ok(staticMeshes.length <= 10, `expected <= 10 static pad meshes, got ${staticMeshes.length}`);
  assert.ok(padMeshes > 0 && padMeshes <= 25, `expected <= 25 total pad meshes, got ${padMeshes}`);
  pad.group.traverse(obj => obj.geometry?.dispose());
  for (const mat of Object.values(pad.mats)) mat.dispose();

  const complex = createLaunchComplex(presets['very-low']);
  const complexMeshes = complex.group.children.filter(c => c instanceof Mesh);
  assert.equal(complexMeshes.length, 3);
  complex.dispose();
});

test('graphics tier helpers scale DPR, antialias, segments, and textures while preserving default', () => {
  const coarseEnv = {
    devicePixelRatio: 3,
    innerWidth: 844,
    matchMedia: q => ({ matches: q.includes('pointer: coarse') }),
  };
  const desktopEnv = {
    devicePixelRatio: 2,
    innerWidth: 1920,
    matchMedia: () => ({ matches: false }),
  };

  assert.deepEqual(getRendererOptions(presets['very-low'], desktopEnv), {
    antialias: false,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
  });
  assert.deepEqual(getRendererOptions(presets.default, coarseEnv), {
    antialias: false,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
  });
  assert.deepEqual(getRendererOptions(presets.default, desktopEnv), {
    antialias: true,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
  });

  const vlow = getPlanetTier(presets['very-low']);
  const low = getPlanetTier(presets.low);
  const def = getPlanetTier(presets.default);
  assert.deepEqual(vlow.segments, [24, 16]);
  assert.equal(vlow.earthTextureWidth, 512);
  assert.equal(vlow.atmosphereRim, false);
  assert.equal(vlow.simplePlanetMaterial, true);
  assert.deepEqual(low.segments, [36, 24]);
  assert.equal(low.earthTextureWidth, 1024);
  assert.deepEqual(def.segments, [48, 32]);
  assert.equal(def.earthTextureWidth, 2048);
  assert.equal(def.atmosphereRim, true);
  assert.equal(def.simplePlanetMaterial, false);

  const settings = createGraphicsSettings(coarseEnv);
  settings.select('very-low');
  assert.ok(settings.pixelRatio <= 0.75);
  settings.select('low');
  assert.ok(settings.pixelRatio <= 0.85);
  settings.select('medium');
  assert.ok(settings.pixelRatio <= 1.25);
});

test('planets tier sphere segments, rim visibility, and Lambert material on very-low', () => {
  const scene = new Scene();
  const updatePlanets = createPlanets(scene);
  const snap = createSimulation(true).snapshot();
  snap.dominantBody = 'mars';
  const cam = snap.position;

  updatePlanets(snap, cam, cam, true, presets.default);
  const marsGroup = scene.children.find(item => item.isGroup);
  const [globe, halo] = marsGroup.children;
  assert.equal(halo.visible, true);
  assert.equal(globe.geometry.parameters.widthSegments, 48);
  assert.ok(globe.material.isShaderMaterial);

  updatePlanets(snap, cam, cam, true, presets['very-low']);
  assert.equal(halo.visible, false);
  assert.equal(globe.geometry.parameters.widthSegments, 24);
  assert.equal(globe.geometry.parameters.heightSegments, 16);
  assert.ok(globe.material.isMeshLambertMaterial);
  assert.ok(globe.geometry instanceof SphereGeometry);
});

test('startFlightLoop pauses rAF when document.hidden is true and preserves MP interval', () => {
  const listeners = new Map();
  const rafQueue = [];
  let intervalFn = null;
  const doc = {
    hidden: false,
    addEventListener: (name, fn) => listeners.set(name, fn),
  };
  let now = 100;
  const env = {
    document: doc,
    performance: { now: () => now },
    requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    setInterval: fn => { intervalFn = fn; return 1; },
  };
  let ticks = 0;
  const mp = { connected: false };
  startFlightLoop(() => { ticks++; }, () => {}, mp, env);

  assert.equal(rafQueue.length, 1);
  rafQueue.shift()(16);
  assert.equal(ticks, 1);
  assert.equal(rafQueue.length, 1);

  doc.hidden = true;
  listeners.get('visibilitychange')();
  rafQueue.shift()(32);
  assert.equal(ticks, 1);
  assert.equal(rafQueue.length, 0);

  mp.connected = true;
  intervalFn();
  assert.equal(ticks, 2);

  doc.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(rafQueue.length, 1);
});

test('perfHud toggles cleanly and updates stats on 500 ms interval', () => {
  const panel = { hidden: true, textContent: '' };
  const toggleInput = { checked: false, addEventListener() {} };
  const doc = { getElementById: id => (id === 'perf-hud' ? panel : id === 'display-perf' ? toggleInput : null) };
  const info = { render: { calls: 12, triangles: 3450 }, memory: { geometries: 18, textures: 5 } };
  const hud = createPerfHud(() => info, doc);

  assert.equal(hud.isEnabled(), false);
  hud.toggle();
  assert.equal(hud.isEnabled(), true);
  assert.equal(panel.hidden, false);
  assert.equal(toggleInput.checked, true);

  hud.frame(1000);
  hud.frame(1250);
  hud.frame(1500);
  assert.match(panel.textContent, /FPS 6/);
  assert.match(panel.textContent, /Calls 12/);
  assert.match(panel.textContent, /Tris 3450/);
  assert.match(panel.textContent, /Geo\/Tex 18\/5/);
});

test('computeVeryLowSkyColor returns sky tint in sunlit atmospheres and black in space, night, Moon, or Map View', () => {
  const c = new Color();

  // Sunlit Earth at 0 km -> non-black blue tint
  computeVeryLowSkyColor('earth', 0, 1.0, false, c);
  assert.ok(c.b > c.r && c.b > 0.5, `expected bright blue sky on sunlit Earth, got (${c.r}, ${c.g}, ${c.b})`);

  // Nighttime Earth at 0 km -> black
  computeVeryLowSkyColor('earth', 0, -0.5, false, c);
  assert.equal(c.r + c.g + c.b, 0);

  // Earth in space (> 100 km) -> black
  computeVeryLowSkyColor('earth', 100_000, 1.0, false, c);
  assert.equal(c.r + c.g + c.b, 0);

  // Moon or Map View -> black
  computeVeryLowSkyColor('moon', 0, 1.0, false, c);
  assert.equal(c.r + c.g + c.b, 0);
  computeVeryLowSkyColor('earth', 0, 1.0, true, c);
  assert.equal(c.r + c.g + c.b, 0);

  // Sunlit Mars & Venus surfaces -> non-black tints
  computeVeryLowSkyColor('mars', 0, 1.0, false, c);
  assert.ok(c.r > c.b && c.r > 0.3, `expected dusty orange-tan on Mars, got (${c.r}, ${c.g}, ${c.b})`);
  computeVeryLowSkyColor('venus', 0, 1.0, false, c);
  assert.ok(c.r > c.b && c.g > 0.3, `expected golden-amber on Venus, got (${c.r}, ${c.g}, ${c.b})`);
});

test('SOI changes release mounted geometries, materials and texture uniforms', () => {
  const scene = new Scene(), sun = new Vector3(1, 0, 0);
  const system = createEarthSystem(scene, () => createEarth(scene, sun), () => createMoon(scene, sun));
  const planets = createPlanets(scene), moon = moonAt(0);
  const eye = new Vector3(1e9, 0, 0);
  const live = new Set(), counts = new Map();
  function track(resource) {
    if (!resource || live.has(resource)) return;
    live.add(resource);
    resource.addEventListener('dispose', () => live.delete(resource));
  }
  for (let round = 0; round < 4; round++) {
    for (const soi of ['earth', 'moon', 'mars', 'venus']) {
      system.update(soi, eye, moon.position);
      system.earth?.(eye, eye, 0, sun);
      system.moon?.(eye, eye, moon);
      planets({ dominantBody: soi, time: 0 }, eye, eye, true);
      scene.traverse(({ geometry, material }) => {
        track(geometry);
        track(material);
        track(material?.map);
        for (const { value } of Object.values(material?.uniforms ?? {})) if (value?.isTexture) track(value);
      });
      const textures = [...live].filter(item => item.isTexture).length;
      assert.equal(textures, ['earth', 'moon'].includes(soi) ? 6 : soi === 'mars' ? 2 : 1);
      if (!counts.has(soi)) counts.set(soi, live.size);
      assert.equal(live.size, counts.get(soi));
    }
  }
});

test('shadow maps follow preset and update once while parked', () => {
  const renderer = { shadowMap: {} }, sun = new DirectionalLight(), camera = new PerspectiveCamera();
  const shadows = createShadowUpdates(renderer, sun), state = createSimulation(false).snapshot();
  for (const tier of ['very-low', 'low', 'medium', 'default']) {
    shadows.update(presets[tier], state, camera, false);
    assert.equal(renderer.shadowMap.enabled, presets[tier].shadows);
    assert.equal(sun.castShadow, presets[tier].shadows);
  }
  renderer.shadowMap.needsUpdate = false;
  shadows.update(presets.default, state, camera, false);
  assert.equal(renderer.shadowMap.needsUpdate, false);
  camera.position.x++;
  shadows.update(presets.default, state, camera, false);
  assert.equal(renderer.shadowMap.needsUpdate, true);
});

test('144 Hz ticks retain fixed physics steps for all persisted FPS caps', () => {
  const saved = new Map();
  const env = { localStorage: { getItem: key => saved.get(key), setItem: (k,v) => saved.set(k,v) } };
  const settings = createGraphicsSettings(env);
  assert.equal(settings.fpsCap, 'Auto');
  for (const [cap, expected] of [['30', 30], ['60', 60], ['Auto', 144]]) {
    settings.setFpsCap(cap);
    assert.equal(createGraphicsSettings(env).fpsCap, cap);
    const due = createFrameGate(), sim = createSimulation(true);
    let frames = 0, backlog = 1e-12;
    for (let i = 0; i < 144; i++) {
      ({ backlog } = flyFrame(sim, {}, 1, backlog + 1 / 144, null, 1 / 144));
      if (due(i * 1000 / 144, cap)) frames++;
    }
    assert.equal(frames, expected);
    assert.ok(Math.abs(sim.time - 1) < 1e-9);
  }
});
