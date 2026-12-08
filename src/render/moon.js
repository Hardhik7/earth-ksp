import { ShaderMaterial } from 'three';
import { MOON_RADIUS } from '../physics/constants.js';
import { sub } from '../physics/vectors.js';
import { createFallbackTexture, loadPlanetaryTexture } from './planetaryTextures.js';
import { createSurfacePatches } from './surfacePatches.js';
import { moonVertex, moonFragment } from './shaders/moon.glsl.js';

export function createMoon(scene, sun) {
  const fallbackAlbedo = createFallbackTexture(140, 138, 136, 255, true);
  const fallbackBump = createFallbackTexture(128, 128, 128, 255, false);

  const material = new ShaderMaterial({
    uniforms: {
      uSun: { value: sun },
      uMoonAlbedo: { value: fallbackAlbedo },
      uMoonBump: { value: fallbackBump },
      uHasMoonAlbedo: { value: 0 },
      uHasMoonBump: { value: 0 },
    },
    vertexShader: moonVertex,
    fragmentShader: moonFragment,
  });

  const albedoLoader = loadPlanetaryTexture('moon_albedo_4k.webp', {
    srgb: true,
    anisotropy: 8,
    fallback: fallbackAlbedo,
    onLoad: tex => {
      material.uniforms.uMoonAlbedo.value = tex;
      material.uniforms.uHasMoonAlbedo.value = 1;
      fallbackAlbedo.dispose();
    },
  });
  const bumpLoader = loadPlanetaryTexture('moon_bump_4k.webp', {
    srgb: false,
    anisotropy: 8,
    fallback: fallbackBump,
    onLoad: tex => {
      material.uniforms.uMoonBump.value = tex;
      material.uniforms.uHasMoonBump.value = 1;
      fallbackBump.dispose();
    },
  });

  const surface = createSurfacePatches(scene, material, MOON_RADIUS);
  const draw = (camera, origin, moon) => {
    surface(sub(camera, moon.position), sub(origin, moon.position), moon.angle);
  };
  draw.dispose = () => {
    albedoLoader.cancel();
    bumpLoader.cancel();
    material.uniforms.uMoonAlbedo.value?.dispose();
    material.uniforms.uMoonBump.value?.dispose();
    material.dispose();
  };
  return draw;
}
