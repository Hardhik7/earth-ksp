import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { AU, atmosphereDensity, bodies, heliocentricState, transferPhase } from '../src/physics/solarSystem.js';
import { childrenOf, switchPrimary } from '../src/physics/soi.js';
import { orbitalElements } from '../src/physics/orbit.js';
import { propagateKepler } from '../src/physics/kepler.js';
import { closestApproach } from '../src/physics/rendezvous.js';
import { createSimulation } from '../src/physics/simulation.js';
import { add, dot, length, scale, sub, unit, vec } from '../src/physics/vectors.js';
import { WARP_RATES } from '../src/net/hardcore.js';
import { createPlanets } from '../src/render/planets.js';
import { createSaturnVisual } from '../src/render/saturnVisual.js';
import { createCloudyPlanetVisual } from '../src/render/cloudyPlanetVisual.js';
import { createMapRing, createSaturnRings } from '../src/render/planetRings.js';
import { presets } from '../src/render/graphicsSettings.js';
import { createCamera } from '../src/render/camera.js';
import { giantTexture } from '../src/render/gasGiants.js';
import { mapFrame } from '../src/render/trajectory.js';
import { createEarthSystem } from '../src/render/scene.js';
import { createEarth } from '../src/render/earth.js';
import { createMoon } from '../src/render/moon.js';
import { createMemoryProbe } from './renderMemory.js';
import { moonAt } from '../src/physics/bodies.js';

const giants = [
  ['jupiter', 5.204, 69911000, 1.26686534e17, 4.82e10, 27000, 1000000],
  ['saturn', 9.582, 58232000, 3.7931187e16, 5.46e10, 59500, 1200000],
  ['uranus', 19.20, 25362000, 5.793939e15, 5.18e10, 27700, 800000],
  ['neptune', 30.07, 24622000, 6.836529e15, 8.66e10, 19700, 700000],
];
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${actual} differs from ${expected} by more than ${tolerance}`);

for (const [id, au, radius, mu, soi, height, cutoff] of giants) {
  test(id + ' registry, ephemeris and atmospheric envelope', () => {
    const body = bodies[id];
    assert.ok(body.isGasGiant && childrenOf('sun').includes(id));
    assert.equal(body.mu, mu);
    assert.equal(body.radius, radius);
    near(body.soi, soi, soi * 0.005);
    near(body.soi, au * AU * (mu / bodies.sun.mu) ** 0.4, 1e-4);
    assert.equal(body.rotationPeriod < 0, id === 'uranus');
    near(body.orbitalPeriod, 2 * Math.PI * Math.sqrt((au * AU) ** 3 / bodies.sun.mu), 0.001);
    for (const epoch of [-2e11, 0, 1.54321e9, 5e11]) {
      const { position, velocity } = heliocentricState(id, epoch);
      near(length(position), au * AU, 0.002);
      near(length(velocity), Math.sqrt(bodies.sun.mu / (au * AU)), 1e-9);
      near(dot(unit(position), unit(velocity)), 0, 1e-14);
      const before = heliocentricState(id, epoch - 30).position;
      const after = heliocentricState(id, epoch + 30).position;
      near(length(sub(scale(sub(after, before), 1 / 60), velocity)), 0, 0.001);
    }
    near(atmosphereDensity(id, height) / atmosphereDensity(id, 0), 1 / Math.E, 1e-14);
    assert.ok(atmosphereDensity(id, cutoff - 100) > 0);
    assert.equal(atmosphereDensity(id, cutoff), 0);
  });

  test(id + ' round-trip SOI handoff conserves heliocentric state', () => {
    const epoch = 4.2e9;
    const center = heliocentricState(id, epoch);
    const position = add(center.position, scale(unit(vec(3, 4, -2)), bodies[id].soi));
    const velocity = add(center.velocity, vec(1000, -2000, -400));
    const ship = { dominantBody: 'sun', position, velocity };
    switchPrimary(ship, epoch);
    assert.equal(ship.dominantBody, id);
    near(length(sub(add(ship.position, center.position), position)), 0, 0.001);
    near(length(sub(add(ship.velocity, center.velocity), velocity)), 0, 1e-10);
    switchPrimary(ship, epoch);
    assert.equal(ship.dominantBody, 'sun');
    near(length(sub(ship.position, position)), 0, 0.001);
    near(length(sub(ship.velocity, velocity)), 0, 1e-10);
  });

  test(id + ' outbound rails split hands the craft back to the Sun', () => {
    const sim = createSimulation('saturn-orbit');
    sim.mutateState(s => Object.assign(s, { dominantBody: id, position: vec(0, bodies[id].soi - 6e5),
      velocity: vec(0, 1e4, 200), time: 1e8 }));
    const flown = sim.advanceRails(200);
    near(flown, 30, 0.05);
    assert.ok(sim.warpInterrupted);
    sim.step({}, 31);
    assert.equal(sim.snapshot().dominantBody, 'sun');
  });

  test(id + ' plunge ends with vehicle loss at the cloud floor', () => {
    for (const altitude of [2, -1]) {
      const sim = createSimulation('saturn-orbit');
      sim.mutateState(s => Object.assign(s, {
        dominantBody: id, position: vec(radius + altitude), velocity: vec(-100, 0, 0),
      }));
      assert.equal(sim.warpLimit(), 4);
      assert.ok(sim.snapshot().telemetry.dynamicPressure > 0);
      sim.step({}, 0.1);
      const snap = sim.snapshot();
      assert.ok(snap.crashed && !snap.landed);
      assert.equal(snap.mission.result, 'Atmospheric Crush');
      assert.ok(Object.values(snap.relative.position).every(Number.isFinite));
      assert.ok(Object.values(snap.relative.velocity).every(Number.isFinite));
      near(snap.time, 0.1, 1e-14);
    }
  });

  test(id + ' transfer target agrees with a Hohmann intercept and rails stop before entry', () => {
    const planet = bodies[id];
    const phase = transferPhase(id, 0);
    const departure = (phase.ideal - phase.current) / (2 * Math.PI * (1 / planet.orbitalPeriod - 1 / bodies.earth.orbitalPeriod));
    const earth = heliocentricState('earth', departure);
    const a = (AU + planet.a) / 2;
    const coast = 15 * 86400;
    const ship = propagateKepler({ dominantBody: 'sun', position: earth.position,
      velocity: scale(unit(earth.velocity), Math.sqrt(bodies.sun.mu * (2 / AU - 1 / a))) }, coast);
    const epoch = departure + coast;
    const delay = 43200;
    const closest = closestApproach(propagateKepler(ship, delay), { ...heliocentricState(id, epoch), dominantBody: 'sun' }, delay);
    near(closest.distance, 0, 10);
    const sim = createSimulation(true);
    sim.mutateState(s => Object.assign(s, ship, { time: epoch }));
    assert.equal(sim.maxRailsRate, WARP_RATES.at(-1));
    assert.equal(sim.maxRailsRate, 10_000_000);
    const duration = sim.advanceRails(closest.time * 1.05);
    assert.ok(sim.warpInterrupted && duration > 0 && duration < closest.time);
    assert.equal(sim.maxRailsRate, 1_000_000);
    sim.step({}, 31);
    assert.equal(sim.snapshot().dominantBody, id);
  });
}

test('Saturn scenario stays circular and inclined during rails propagation', () => {
  const sim = createSimulation('saturn-orbit');
  for (const dt of [0, 5e5]) {
    near(sim.advanceRails(dt), dt, 1e-8);
    const s = sim.snapshot(), orbit = orbitalElements(s);
    assert.equal(s.dominantBody, 'saturn');
    near(s.telemetry.altitude, 80_000_000, 1e-5);
    near(s.telemetry.orbitalSpeed, 16565, 10);
    near(Math.acos(orbit.normal.y), Math.PI / 15, 1e-12);
    assert.ok(orbit.circular);
    const map = mapFrame(s, true, 'Sun');
    assert.ok(map.extent >= bodies.neptune.a && map.extent <= 40 * AU);
  }
});

test('Saturn reset frames the illuminated globe and Sun map fits the Neptune orbit', () => {
  const s = createSimulation('saturn-orbit').snapshot();
  const rig = createCamera({ addEventListener() {} });
  rig.camera.aspect = 16 / 9;
  rig.reset('saturn-orbit', 60);
  const flight = mapFrame(s, false);
  const eye = rig.update(s.position, 0, flight);
  const towardSaturn = new Vector3().subVectors(flight.center, eye);
  const limb = Math.asin(bodies.saturn.radius / towardSaturn.length());
  const offset = rig.camera.getWorldDirection(new Vector3()).angleTo(towardSaturn);
  assert.ok(limb + offset < rig.camera.fov * Math.PI / 360);
  assert.ok(dot(unit(s.relative.position), unit(heliocentricState('saturn', 0).position)) < -0.8);

  const map = mapFrame(s, true, 'Sun');
  rig.update(s.position, 0, map);
  for (let i = 0; i < 64; i++) {
    const angle = 2 * Math.PI * i / 64;
    const pixel = new Vector3().subVectors(map.focusPosition, s.position)
      .add(new Vector3(bodies.neptune.a * Math.cos(angle), 0, bodies.neptune.a * Math.sin(angle))).project(rig.camera);
    assert.ok(Math.abs(pixel.x) < 1 && Math.abs(pixel.y) < 1 && Math.abs(pixel.z) <= 1);
  }
});

test('all giant cloud textures have distinct, repeatable canvas pixels at preset resolution', () => {
  let pixels;
  const context = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: image => { pixels = image.data; },
  };
  const original = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  try {
    const signatures = new Set();
    for (const [id] of giants) {
      const width = presets['very-low'].planetTextureWidth;
      const cloud = giantTexture(id, width);
      assert.equal(cloud.image.width, width);
      assert.equal(cloud.image.height, width / 2);
      const first = pixels;
      const signature = first.slice(0, 3).join(',');
      signatures.add(signature);
      assert.ok(first.some((n, i) => i % 4 === 0 && n !== first[0]));
      const repeat = giantTexture(id, width);
      assert.deepEqual(first, pixels);
      cloud.dispose();
      repeat.dispose();
    }
    assert.equal(signatures.size, giants.length);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});

test('Saturn, launchpad and Mars release all detached Three.js resources on each switch', () => {
  const scene = new Scene(), sun = new Vector3(1, 0, 0);
  const system = createEarthSystem(scene, () => createEarth(scene, sun), () => createMoon(scene, sun));
  const planets = createPlanets(scene);
  const renderer = createMemoryProbe();
  const live = new Set(), counts = new Map();
  function track(resource) {
    if (!resource || live.has(resource)) return;
    renderer.register(resource);
    live.add(resource);
    resource.addEventListener('dispose', () => live.delete(resource));
  }
  for (const quality of [presets.default, presets['very-low'], presets.default]) {
    for (const scenario of ['saturn-orbit', false, 'mars-orbit']) {
      const s = createSimulation(scenario).snapshot(), eye = s.position, moon = moonAt(s.time);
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
      const ring = scene.getObjectByName('Saturn rings');
      assert.equal(Boolean(ring), scenario === 'saturn-orbit');
      const key = quality.label + s.dominantBody;
      if (counts.has(key)) assert.equal(live.size, counts.get(key));
      counts.set(key, live.size);
      const { textures, geometries } = renderer.info.memory;
      assert.equal(geometries, [...attached].filter(r => r.isBufferGeometry).length);
      assert.equal(textures, scenario === false ? 6 : ring || (scenario === 'mars-orbit' && !quality.simplePlanetMaterial) ? 2 : 1);
    }
  }
});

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
