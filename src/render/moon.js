import { ShaderMaterial, Vector2, Vector3 } from 'three';
import { MOON_RADIUS } from '../physics/constants.js';
import { createLunarScatter } from './lunarScatter.js';
import { createFallbackTexture, loadPlanetaryTexture } from './planetaryTextures.js';
import { createDetailUniforms, updateDetailUniforms, updateShadowUniforms } from './surfaceDetail.js';
import { createSurfacePatches } from './surfacePatches.js';
import { createSurfaceTerrain } from './surfaceTerrain.js';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { moonVertex, moonFragment } from './shaders/moon.glsl.js';

export function createMoon(scene, sun, quality = presets.default) {
  const tier = getPlanetTier(quality);
  const fallbackAlbedo = createFallbackTexture(140, 138, 136, 255, true);
  const fallbackBump = createFallbackTexture(128, 128, 128, 255, false);

  const material = new ShaderMaterial({
    uniforms: {
      uSun: { value: sun },
      uMoonAlbedo: { value: fallbackAlbedo },
      uMoonBump: { value: fallbackBump },
      uHasMoonAlbedo: { value: 0 },
      uHasMoonBump: { value: 0 },
      uMoonRot: { value: new Vector2(1, 0) },
      uCameraAltitude: { value: 0 },
      ...createDetailUniforms(),
    },
    vertexShader: moonVertex,
    fragmentShader: moonFragment,
  });

  const albedoLoader = loadPlanetaryTexture('moon_albedo_4k.webp', {
    srgb: true,
    anisotropy: tier.anisotropy,
    fallback: fallbackAlbedo,
    onLoad: tex => {
      material.uniforms.uMoonAlbedo.value = tex;
      material.uniforms.uHasMoonAlbedo.value = 1;
      fallbackAlbedo.dispose();
    },
  });
  const bumpLoader = loadPlanetaryTexture('moon_bump_4k.webp', {
    srgb: false,
    anisotropy: tier.anisotropy,
    fallback: fallbackBump,
    onLoad: tex => {
      material.uniforms.uMoonBump.value = tex;
      material.uniforms.uHasMoonBump.value = 1;
      fallbackBump.dispose();
    },
  });

  const surface = createSurfacePatches(scene, material, MOON_RADIUS);
  const scatter = createLunarScatter(scene, sun);
  const terrain = createSurfaceTerrain(scene, 'moon', MOON_RADIUS, quality);

  const camRel = new Vector3(), originRel = new Vector3();
  const draw = (camera, origin, moon, flight = null) => {
    camRel.subVectors(camera, moon.position);
    originRel.subVectors(origin, moon.position);
    const camAlt = Math.max(0, camRel.length() - MOON_RADIUS);
    const alt = Math.min(camAlt, Math.max(0, originRel.length() - MOON_RADIUS));

    material.uniforms.uMoonRot.value.set(Math.cos(moon.angle), Math.sin(moon.angle));
    material.uniforms.uCameraAltitude.value = camAlt;
    updateDetailUniforms(material.uniforms, origin, moon.position, moon.angle);
    if (flight?.shadows === false) material.uniforms.uShadowParams.value.z = 0;
    else updateShadowUniforms(material.uniforms, origin, moon.position, MOON_RADIUS, sun, flight?.vehicleHeight);

    surface(camRel, originRel, moon.angle);
    scatter(camera, origin, moon, camAlt, Boolean(flight?.mapActive));
    if (!flight?.mapActive && alt < 25_000) {
      terrain.update(moon.position, origin, camRel, moon.angle, sun, flight?.quality ?? quality, flight?.eva, flight?.landed, material.uniforms.uMoonAlbedo.value);
    } else {
      terrain.hide();
    }
  };

  draw.dispose = () => {
    albedoLoader.cancel();
    bumpLoader.cancel();
    material.uniforms.uMoonAlbedo.value?.dispose();
    material.uniforms.uMoonBump.value?.dispose();
    surface.dispose();
    material.dispose();
    scatter.dispose();
    terrain.dispose();
  };
  return draw;
}
