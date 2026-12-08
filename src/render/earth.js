import {
  BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshLambertMaterial,
  RingGeometry, ShaderMaterial, Vector3,
} from 'three';
import { PAD_ANCHOR, PAD_HEIGHT, PAD_RADIUS } from '../physics/state.js';
import { earthAngle, rotateEarth } from '../physics/earthFrame.js';
import { createAtmosphere } from './atmosphere.js';
import { computeCameraMetrics, DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { createClouds } from './clouds.js';
import { placeRelative } from './floatingOrigin.js';
import { EARTH_FRAGMENT_SHADER, EARTH_VERTEX_SHADER } from './shaders/earth.glsl.js';
import { createSurfacePatches } from './surfacePatches.js';
import { createFallbackTexture, loadPlanetaryTexture } from './planetaryTextures.js';
import { terrainTexture } from './terrainTexture.js';

function launchpad() {
  const pad = new Group();
  const material = color => new MeshLambertMaterial({ color });
  const concrete = material(0x3b464b);
  const structure = material(0x778185);
  const dark = material(0x202b31);
  const white = material(0xc1d5d4);
  const yellow = material(0xf1b953);

  function mesh(geometry, paint, x = 0, y = 0, z = 0) {
    const object = new Mesh(geometry, paint);
    object.position.set(x, y, z);
    pad.add(object);
    return object;
  }

  mesh(new CylinderGeometry(PAD_RADIUS, PAD_RADIUS + 2, 4, 96), concrete);
  mesh(new CylinderGeometry(13, 13, 0.02, 64), dark, 0, PAD_HEIGHT);
  for (const [radius, width, paint] of [[12.2, 0.35, white], [40, 0.35, yellow], [23, 0.18, structure]]) {
    const ring = mesh(new RingGeometry(radius - width, radius, 96), paint, 0, PAD_HEIGHT + 0.07);
    ring.rotation.x = -Math.PI / 2;
  }
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    mesh(new BoxGeometry(i % 6 === 0 ? 2.1 : 1, 0.12, 0.3), yellow,
      37.8 * Math.cos(angle), PAD_HEIGHT + 0.06, 37.8 * Math.sin(angle)).rotation.y = -angle;
  }
  for (const x of [-28, -22]) {
    for (const z of [-20, -14]) mesh(new BoxGeometry(0.65, 48, 0.65), structure, x, 26, z);
  }
  for (let y = 5; y <= 50; y += 7) {
    mesh(new BoxGeometry(7, 0.4, 7), dark, -25, y, -17);
    if (y < 47) {
      for (const z of [-20, -14]) {
        mesh(new BoxGeometry(0.38, 9.2, 0.38), structure, -25, y + 3.5, z).rotation.z =
          (y % 2 ? 1 : -1) * 0.71;
      }
    }
  }
  mesh(new BoxGeometry(0.3, 5, 0.3), structure, -25, 52, -17);
  mesh(new BoxGeometry(0.55, 0.45, 0.55), yellow, -25, 54.5, -17);
  pad.rotation.z = -Math.PI / 2;
  return pad;
}

export function createEarth(scene, sunDirection) {
  scene.background = new Color(0x000000);
  const sun = new Vector3(
    sunDirection?.x ?? DEFAULT_SUN_DIRECTION.x,
    sunDirection?.y ?? DEFAULT_SUN_DIRECTION.y,
    sunDirection?.z ?? DEFAULT_SUN_DIRECTION.z,
  ).normalize();

  const fallbackDay = terrainTexture();
  const fallbackNight = createFallbackTexture(0, 0, 0, 255, true);
  const fallbackSpec = createFallbackTexture(0, 0, 0, 255, false);

  const material = new ShaderMaterial({
    uniforms: {
      uTerrainMap: { value: fallbackDay },
      uNightMap: { value: fallbackNight },
      uSpecularMap: { value: fallbackSpec },
      uHasNightMap: { value: 0 },
      uHasSpecularMap: { value: 0 },
      uSunDirection: { value: sun },
      uCameraUp: { value: new Vector3(1, 0, 0) },
      uCamAltNorm: { value: 0 },
      uCEarth: { value: 0 },
      uCAtmo: { value: -0.05 },
      uCameraAltitude: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: EARTH_VERTEX_SHADER,
    fragmentShader: EARTH_FRAGMENT_SHADER,
  });

  const dayLoader = loadPlanetaryTexture('earth_day_4k.webp', {
    srgb: true,
    anisotropy: 8,
    fallback: fallbackDay,
    onLoad: tex => {
      material.uniforms.uTerrainMap.value = tex;
      fallbackDay.dispose();
    },
  });
  const nightLoader = loadPlanetaryTexture('earth_night_4k.webp', {
    srgb: true,
    anisotropy: 4,
    fallback: fallbackNight,
    onLoad: tex => {
      material.uniforms.uNightMap.value = tex;
      material.uniforms.uHasNightMap.value = 1;
      fallbackNight.dispose();
    },
  });
  const specLoader = loadPlanetaryTexture('earth_specular_4k.webp', {
    srgb: false,
    anisotropy: 4,
    fallback: fallbackSpec,
    onLoad: tex => {
      material.uniforms.uSpecularMap.value = tex;
      material.uniforms.uHasSpecularMap.value = 1;
      fallbackSpec.dispose();
    },
  });

  const surface = createSurfacePatches(scene, material);
  const clouds = createClouds(scene, sun);
  const atmosphere = createAtmosphere(scene, sun);
  const pad = launchpad();
  scene.add(pad);

  function update(cameraPosition, origin, time, nextSun) {
    const angle = earthAngle(time);
    const metrics = computeCameraMetrics(cameraPosition);
    if (nextSun) sun.copy(nextSun).normalize();

    material.uniforms.uCameraUp.value.set(metrics.up.x, metrics.up.y, metrics.up.z);
    material.uniforms.uCamAltNorm.value = metrics.altNorm;
    material.uniforms.uCEarth.value = metrics.cEarth;
    material.uniforms.uCAtmo.value = metrics.cAtmo;
    material.uniforms.uCameraAltitude.value = metrics.altitude;
    material.uniforms.uTime.value = time;

    surface(cameraPosition, origin, angle);
    clouds(metrics, origin, angle, time, sun);
    atmosphere(metrics, origin, sun);
    placeRelative(pad, rotateEarth(PAD_ANCHOR, angle), origin);
    pad.rotation.set(0, angle, -Math.PI / 2, 'YXZ');
  }

  update.dispose = () => {
    dayLoader.cancel();
    nightLoader.cancel();
    specLoader.cancel();
    material.uniforms.uTerrainMap.value?.dispose();
    material.uniforms.uNightMap.value?.dispose();
    material.uniforms.uSpecularMap.value?.dispose();
    material.dispose();
    clouds.dispose();
    atmosphere.dispose();
    pad.traverse(item => item.geometry?.dispose());
    pad.removeFromParent();
  };

  return update;
}
