import { ShaderMaterial } from 'three';
import { MOON_RADIUS } from '../physics/constants.js';
import { sub } from '../physics/vectors.js';
import { createSurfacePatches } from './surfacePatches.js';
import { moonVertex, moonFragment } from './shaders/moon.glsl.js';

export function createMoon(scene, sun) {
  const material = new ShaderMaterial({
    uniforms: { uSun: { value: sun } },
    vertexShader: moonVertex,
    fragmentShader: moonFragment,
  });
  const surface = createSurfacePatches(scene, material, MOON_RADIUS);
  return (camera, origin, moon) => {
    surface(sub(camera, moon.position), sub(origin, moon.position), moon.angle);
  };
}
