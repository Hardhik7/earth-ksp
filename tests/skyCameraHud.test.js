import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Scene, Vector3 } from 'three';
import { EARTH_RADIUS, MOON_RADIUS } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { computeCameraShake, createCamera } from '../src/render/camera.js';
import { createStars } from '../src/render/stars.js';
import { computeSunOcclusion, createSun, SUN_ANGULAR_RADIUS } from '../src/render/sun.js';
import { MILKY_WAY_FRAGMENT_SHADER, MILKY_WAY_VERTEX_SHADER, STAR_FRAGMENT_SHADER, STAR_VERTEX_SHADER } from '../src/render/shaders/stars.glsl.js';
import { SUN_FRAGMENT_SHADER, SUN_VERTEX_SHADER } from '../src/render/shaders/sun.glsl.js';
import { mapFrame } from '../src/render/trajectory.js';
import { createControls } from '../src/ui/controls.js';

function createMockCanvas() {
  return { classList: { add() {}, remove() {} }, setPointerCapture() {}, addEventListener() {} };
}

test('new sun and star modules respect < 300 line limit and logdepthbuf shader ordering', () => {
  const files = [
    'src/render/sun.js',
    'src/render/stars.js',
    'src/render/shaders/sun.glsl.js',
    'src/render/shaders/stars.glsl.js',
    'src/render/camera.js',
    'tests/skyCameraHud.test.js',
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const lines = text.trimEnd().split('\n').length;
    assert.ok(lines < 300, `${rel} has ${lines} lines (limit < 300)`);
    if (rel.startsWith('src/')) {
      assert.ok(!text.includes('RawShaderMaterial'), `${rel} must not use RawShaderMaterial`);
    }
  }
  const shaders = [
    ['sun', SUN_VERTEX_SHADER, SUN_FRAGMENT_SHADER],
    ['stars', STAR_VERTEX_SHADER, STAR_FRAGMENT_SHADER],
    ['milkyWay', MILKY_WAY_VERTEX_SHADER, MILKY_WAY_FRAGMENT_SHADER],
  ];
  for (const [name, vert, frag] of shaders) {
    assert.ok(vert.indexOf('#include <common>') >= 0);
    assert.ok(vert.indexOf('#include <logdepthbuf_pars_vertex>') > vert.indexOf('#include <common>'));
    assert.ok(vert.indexOf('#include <logdepthbuf_vertex>') > vert.indexOf('gl_Position'));
    assert.ok(frag.indexOf('#include <common>') >= 0);
    assert.ok(frag.indexOf('#include <logdepthbuf_pars_fragment>') > frag.indexOf('#include <common>'));
    assert.ok(frag.indexOf('#include <logdepthbuf_fragment>') > frag.indexOf('gl_FragColor'));
    assert.ok(!/\d_\d/.test(vert) && !/\d_\d/.test(frag), `${name} GLSL must not contain JS underscore literals`);
  }
});

test('Sun occlusion blocks Earth/Moon shadows and blooms warmly at Earth atmospheric limb', () => {
  const sunDir = new Vector3(1, 0.68, 0.32).normalize();
  const padOcc = computeSunOcclusion({ x: EARTH_RADIUS + 2, y: 0, z: 0 }, sunDir, null);
  assert.equal(padOcc.visibility, 1);
  assert.equal(padOcc.limbFlash, 0);

  const orbitR = EARTH_RADIUS + 500_000;
  const sunlitOrbit = { x: sunDir.x * orbitR, y: sunDir.y * orbitR, z: sunDir.z * orbitR };
  const sunlitOcc = computeSunOcclusion(sunlitOrbit, sunDir, null);
  assert.ok(sunlitOcc.visibility > 0.9, `Expected sunVisibility > 0.9 on sunlit side, got ${sunlitOcc.visibility}`);
  assert.equal(sunlitOcc.limbFlash, 0);

  const behindEarth = { x: -sunDir.x * orbitR, y: -sunDir.y * orbitR, z: -sunDir.z * orbitR };
  const eclipsed = computeSunOcclusion(behindEarth, sunDir, null);
  assert.equal(eclipsed.earthVisibility, 0);
  assert.equal(eclipsed.visibility, 0);
  assert.equal(eclipsed.limbFlash, 0);

  // Camera positioned so sun ray passes ~12 km above Earth's limb.
  const perp = new Vector3(-sunDir.z, 0, sunDir.x).normalize();
  const tangentDist = EARTH_RADIUS + 12_000;
  const along = Math.sqrt(orbitR * orbitR - tangentDist * tangentDist);
  const sunriseCam = {
    x: perp.x * tangentDist - sunDir.x * along,
    y: perp.y * tangentDist - sunDir.y * along,
    z: perp.z * tangentDist - sunDir.z * along,
  };
  const sunrise = computeSunOcclusion(sunriseCam, sunDir, null);
  assert.ok(sunrise.visibility > 0.7 && sunrise.visibility <= 1);
  assert.ok(sunrise.limbFlash > 0.4, `Expected warm limb bloom flash, got ${sunrise.limbFlash}`);
  assert.ok(sunrise.limbWarmth > 0.5, `Expected warm limb tint, got ${sunrise.limbWarmth}`);

  // Moon occlusion disables solar visibility and produces zero atmospheric bloom flash.
  const moonCenter = { x: 384_400_000, y: 0, z: 0 };
  const lunarOrbitR = MOON_RADIUS + 100_000;
  const behindMoon = {
    x: moonCenter.x - sunDir.x * lunarOrbitR,
    y: moonCenter.y - sunDir.y * lunarOrbitR,
    z: moonCenter.z - sunDir.z * lunarOrbitR,
  };
  const moonOcc = computeSunOcclusion(behindMoon, sunDir, moonCenter);
  assert.equal(moonOcc.moonVisibility, 0);
  assert.equal(moonOcc.visibility, 0);
  assert.equal(moonOcc.limbFlash, 0);
  assert.ok(SUN_ANGULAR_RADIUS > 0.004 && SUN_ANGULAR_RADIUS < 0.02);

  const scene = new Scene();
  const sunSky = createSun(scene, sunDir);
  sunSky(sunriseCam, { x: EARTH_RADIUS + 500_000, y: 0, z: 0 }, 0, moonCenter, sunDir);
  assert.ok(Number.isFinite(sunSky.mesh.position.x));
  const quadNormal = new Vector3(0, 0, 1).applyQuaternion(sunSky.mesh.quaternion);
  assert.ok(quadNormal.distanceTo(sunDir.clone().negate()) < 1e-12, 'Sun quad normal must face directly toward camera');
  const toSun = sunSky.mesh.position.clone().sub(new Vector3(
    sunriseCam.x - (EARTH_RADIUS + 500_000),
    sunriseCam.y,
    sunriseCam.z,
  )).normalize();
  assert.ok(toSun.distanceTo(sunDir) < 1e-9, 'Sun quad center must align with sun direction from camera');
  sunSky.dispose();
});

test('upgraded starfield provides color temperature diversity, varied sizes, and Milky Way darkness fade', () => {
  const scene = new Scene();
  const updateStars = createStars(scene);
  const { stars, milkyWay, group } = updateStars;
  const colorAttr = stars.geometry.getAttribute('aColor');
  const sizeAttr = stars.geometry.getAttribute('aSize');
  assert.ok(colorAttr.count >= 5000);

  let warmCount = 0;
  let blueCount = 0;
  let minSize = Infinity;
  let maxSize = 0;
  for (let i = 0; i < colorAttr.count; i++) {
    const r = colorAttr.getX(i);
    const b = colorAttr.getZ(i);
    if (r > b * 1.15) warmCount++;
    if (b > r * 1.12) blueCount++;
    const s = sizeAttr.getX(i);
    minSize = Math.min(minSize, s);
    maxSize = Math.max(maxSize, s);
  }
  assert.ok(warmCount > 200 && blueCount > 200, `Expected warm (${warmCount}) and blue (${blueCount}) stars`);
  assert.ok(maxSize > minSize * 2.5, 'Expected varied star magnitudes/sizes');

  const origin = { x: EARTH_RADIUS + 2, y: 0, z: 0 };
  updateStars(origin, 0, origin, 1.5);
  assert.equal(group.visible, false);
  updateStars(origin, 0.85, origin, 1.5);
  assert.equal(group.visible, true);
  assert.equal(milkyWay.material.uniforms.uDarkness.value, 0.85);
  assert.equal(stars.material.uniforms.uPixelRatio.value, 1.5);
  updateStars.dispose();
});

test('dynamic camera shake responds to liftoff, Max Q, and reentry while disabling in Map, pause, and 10x+ warp', () => {
  const sim = createSimulation(false);
  const padIdle = sim.snapshot();
  assert.equal(computeCameraShake(padIdle).intensity, 0);

  const liftoffNear = { ...padIdle, liquidThrust: 3_420_000, telemetry: { ...padIdle.telemetry, altitude: 60 } };
  const liftoff200 = { ...padIdle, liquidThrust: 3_420_000, telemetry: { ...padIdle.telemetry, altitude: 200, dynamicPressure: 820 } };
  const liftoff500 = { ...padIdle, liquidThrust: 3_420_000, telemetry: { ...padIdle.telemetry, altitude: 500, dynamicPressure: 2_800 } };
  const earlyAscent = { ...padIdle, landed: false, liquidThrust: 3_420_000, telemetry: { ...padIdle.telemetry, altitude: 1_800, dynamicPressure: 14_000, surfaceSpeed: 160 } };
  const nearShake = computeCameraShake(liftoffNear);
  assert.ok(nearShake.liftoff > 0.5 && nearShake.intensity <= 1);
  assert.equal(computeCameraShake(liftoff200).liftoff, 0);
  assert.equal(computeCameraShake(liftoff200).intensity, 0);
  assert.equal(computeCameraShake(liftoff500).liftoff, 0);
  assert.equal(computeCameraShake(liftoff500).intensity, 0);
  assert.equal(computeCameraShake(earlyAscent).aero, 0);
  assert.equal(computeCameraShake(earlyAscent).intensity, 0);

  const maxQ = { ...padIdle, landed: false, telemetry: { ...padIdle.telemetry, altitude: 12_000, dynamicPressure: 38_000, surfaceSpeed: 480 } };
  assert.ok(computeCameraShake(maxQ).aero > 0.8);

  const reentry = { ...padIdle, landed: false, telemetry: { ...padIdle.telemetry, altitude: 58_000, dynamicPressure: 35_000, surfaceSpeed: 6_400 } };
  assert.ok(computeCameraShake(reentry).heating > 0.75);

  const cam = createCamera(createMockCanvas());
  const flightMap = mapFrame(liftoffNear, false, 'Rocket');
  for (let i = 0; i < 20; i++) cam.update(liftoffNear.position, 20, flightMap, 1 / 60, { snapshot: liftoffNear, warp: 1, paused: false });
  assert.ok(cam.getShakeLevel() > 0.3);

  cam.update(liftoffNear.position, 20, flightMap, 1 / 60, { snapshot: liftoffNear, warp: 10, paused: false });
  assert.equal(cam.getShakeLevel(), 0);

  cam.update(liftoffNear.position, 20, flightMap, 1 / 60, { snapshot: liftoffNear, warp: 1, paused: true });
  assert.equal(cam.getShakeLevel(), 0);

  cam.update(liftoffNear.position, 20, mapFrame(liftoffNear, true, 'Rocket'), 1 / 60, { snapshot: liftoffNear, warp: 1, paused: false });
  assert.equal(cam.getShakeLevel(), 0);
});

test('F2 and Escape photo mode key bindings cleanly toggle and restore HUD state', () => {
  const listeners = {};
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener(type, fn) { listeners[type] = fn; },
  };
  let hidden = false;
  let builder = false;
  try {
    createControls({
      inBuilder: () => builder,
      inMap: () => false,
      isHudHidden: () => hidden,
      toggleHud: () => { hidden = !hidden; },
      setHudHidden: value => { hidden = value; },
    });
    const emit = (code, extra = {}) => {
      let prevented = false;
      listeners.keydown({ code, preventDefault() { prevented = true; }, ...extra });
      return prevented;
    };

    assert.equal(emit('Escape'), false);
    assert.equal(hidden, false);

    assert.equal(emit('F2'), true);
    assert.equal(hidden, true);

    assert.equal(emit('F2', { repeat: true }), true);
    assert.equal(hidden, true);

    assert.equal(emit('Escape'), true);
    assert.equal(hidden, false);

    builder = true;
    emit('F2');
    assert.equal(hidden, false);
  } finally {
    globalThis.window = prevWindow;
  }
});
