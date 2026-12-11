import { Color, ShaderMaterial, Vector2, Vector3 } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { earthAngle } from '../physics/earthFrame.js';
import { createAtmosphere } from './atmosphere.js';
import { computeCameraMetrics, DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { createClouds } from './clouds.js';
import { createLaunchpad } from './launchpad.js';
import { EARTH_FRAGMENT_SHADER, EARTH_VERTEX_SHADER } from './shaders/earth.glsl.js';
import { createDetailUniforms, updateDetailUniforms, updateShadowUniforms } from './surfaceDetail.js';
import { createSurfacePatches } from './surfacePatches.js';
import { createFallbackTexture, loadPlanetaryTexture } from './planetaryTextures.js';
import { terrainTexture } from './terrainTexture.js';
import { getPlanetTier, presets } from './graphicsSettings.js';

export function createEarth(scene, sunDirection, quality = presets.default) {
  scene.background = new Color(0x000000);
  const tier = getPlanetTier(quality);
  const sun = new Vector3(
    sunDirection?.x ?? DEFAULT_SUN_DIRECTION.x,
    sunDirection?.y ?? DEFAULT_SUN_DIRECTION.y,
    sunDirection?.z ?? DEFAULT_SUN_DIRECTION.z,
  ).normalize();

  const fallbackDay = terrainTexture(tier.earthTextureWidth);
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
      uEarthRot: { value: new Vector2(1, 0) },
      uTime: { value: 0 },
      uWaveTime: { value: 0 },
      ...createDetailUniforms(),
    },
    vertexShader: EARTH_VERTEX_SHADER,
    fragmentShader: EARTH_FRAGMENT_SHADER,
  });

  const dayLoader = loadPlanetaryTexture('earth_day_4k.webp', {
    srgb: true,
    anisotropy: tier.anisotropy,
    fallback: fallbackDay,
    onLoad: tex => {
      material.uniforms.uTerrainMap.value = tex;
      fallbackDay.dispose();
    },
  });
  const nightLoader = loadPlanetaryTexture('earth_night_4k.webp', {
    srgb: true,
    anisotropy: Math.min(4, tier.anisotropy),
    fallback: fallbackNight,
    onLoad: tex => {
      material.uniforms.uNightMap.value = tex;
      material.uniforms.uHasNightMap.value = 1;
      fallbackNight.dispose();
    },
  });
  const specLoader = loadPlanetaryTexture('earth_specular_4k.webp', {
    srgb: false,
    anisotropy: Math.min(4, tier.anisotropy),
    fallback: fallbackSpec,
    onLoad: tex => {
      material.uniforms.uSpecularMap.value = tex;
      material.uniforms.uHasSpecularMap.value = 1;
      fallbackSpec.dispose();
    },
  });

  const surface = createSurfacePatches(scene, material);
  let clouds;
  const atmosphere = createAtmosphere(scene, sun);
  const pad = createLaunchpad(quality);
  scene.add(pad.group, pad.plumeLight);

  const metrics = { up: {} };
  function update(cameraPosition, origin, time, nextSun, flight = null) {
    const angle = earthAngle(time);
    computeCameraMetrics(cameraPosition, metrics);
    if (nextSun) sun.copy(nextSun).normalize();

    material.uniforms.uCameraUp.value.set(metrics.up.x, metrics.up.y, metrics.up.z);
    material.uniforms.uCamAltNorm.value = metrics.altNorm;
    material.uniforms.uCEarth.value = metrics.cEarth;
    material.uniforms.uCAtmo.value = metrics.cAtmo;
    material.uniforms.uCameraAltitude.value = metrics.altitude;
    material.uniforms.uEarthRot.value.set(Math.cos(angle), Math.sin(angle));
    material.uniforms.uTime.value = time;
    material.uniforms.uWaveTime.value = ((time % 4096) + 4096) % 4096;

    updateDetailUniforms(material.uniforms, origin, null, angle);
    if (quality.shadows) updateShadowUniforms(material.uniforms, origin, null, EARTH_RADIUS, sun, flight?.vehicleHeight);

    surface(cameraPosition, origin, angle);
    clouds?.(metrics, origin, angle, time, sun);
    if (quality.atmosphereRim !== false) atmosphere(metrics, origin, sun);
    pad.update(origin, time, sun, flight);
  }

  update.setQuality = next => {
    quality = next;
    if (next.clouds) clouds ??= createClouds(scene, sun);
    else if (clouds) { clouds.dispose(); clouds = null; }
    if (!next.shadows) material.uniforms.uShadowParams.value.z = 0;
    material.defines.ATMOSPHERE_STEPS = next.atmosphereSteps;
    material.needsUpdate = true;
    atmosphere.setSteps(next.atmosphereSteps);
    atmosphere.setVisible?.(next.atmosphereRim !== false);
    pad.setQuality(next);
  };
  update.setQuality(quality);
  update.pad = pad;
  update.dispose = () => {
    dayLoader.cancel();
    nightLoader.cancel();
    specLoader.cancel();
    material.uniforms.uTerrainMap.value?.dispose();
    material.uniforms.uNightMap.value?.dispose();
    material.uniforms.uSpecularMap.value?.dispose();
    surface.dispose();
    material.dispose();
    clouds?.dispose();
    atmosphere.dispose();
    pad.dispose();
  };

  return update;
}
