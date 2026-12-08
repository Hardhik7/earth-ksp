import { DoubleSide, Mesh, ShaderMaterial, SphereGeometry, Vector2, Vector3 } from 'three';
import { vec } from '../physics/vectors.js';
import { CLOUD_RADIUS, CLOUD_RADIUS_NORM, DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { placeRelative } from './floatingOrigin.js';
import { createFallbackTexture, loadPlanetaryTexture } from './planetaryTextures.js';
import { CLOUDS_FRAGMENT_SHADER, CLOUDS_VERTEX_SHADER } from './shaders/clouds.glsl.js';

const EARTH_CENTER = vec(0, 0, 0);
const CLOUD_SUPER_ROTATION = 0.00018; // rad/s gentle atmospheric wind drift

export function createClouds(scene, sunDirection) {
  const sun = new Vector3(
    sunDirection?.x ?? DEFAULT_SUN_DIRECTION.x,
    sunDirection?.y ?? DEFAULT_SUN_DIRECTION.y,
    sunDirection?.z ?? DEFAULT_SUN_DIRECTION.z,
  ).normalize();

  const fallbackCloud = createFallbackTexture(0, 0, 0, 255, false);
  const material = new ShaderMaterial({
    uniforms: {
      uCloudMap: { value: fallbackCloud },
      uHasCloudMap: { value: 0 },
      uSunDirection: { value: sun },
      uCameraUp: { value: new Vector3(1, 0, 0) },
      uCamAltNorm: { value: 0 },
      uCEarth: { value: 0 },
      uCCloud: { value: -0.00424 },
      uCAtmo: { value: -0.05 },
      uCameraAltitude: { value: 0 },
      uCloudRot: { value: new Vector2(1, 0) },
      uTime: { value: 0 },
    },
    vertexShader: CLOUDS_VERTEX_SHADER,
    fragmentShader: CLOUDS_FRAGMENT_SHADER,
    side: DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });

  const cloudLoader = loadPlanetaryTexture('earth_clouds_4k.webp', {
    srgb: false,
    anisotropy: 4,
    fallback: fallbackCloud,
    onLoad: tex => {
      material.uniforms.uCloudMap.value = tex;
      material.uniforms.uHasCloudMap.value = 1;
      fallbackCloud.dispose();
    },
  });

  const geometry = new SphereGeometry(CLOUD_RADIUS, 160, 120);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  scene.add(mesh);

  function update(metrics, origin, angle, time, sunDir) {
    const cloudAngle = angle + time * CLOUD_SUPER_ROTATION;
    const rNorm = 1 + metrics.altNorm;
    const cCloud = metrics.cCloud ?? (rNorm - CLOUD_RADIUS_NORM) * (rNorm + CLOUD_RADIUS_NORM);

    placeRelative(mesh, EARTH_CENTER, origin);
    mesh.rotation.y = cloudAngle;
    if (sunDir) material.uniforms.uSunDirection.value.copy(sunDir).normalize();
    material.uniforms.uCameraUp.value.set(metrics.up.x, metrics.up.y, metrics.up.z);
    material.uniforms.uCamAltNorm.value = metrics.altNorm;
    material.uniforms.uCEarth.value = metrics.cEarth;
    material.uniforms.uCCloud.value = cCloud;
    material.uniforms.uCAtmo.value = metrics.cAtmo;
    material.uniforms.uCameraAltitude.value = metrics.altitude;
    material.uniforms.uCloudRot.value.set(Math.cos(cloudAngle), Math.sin(cloudAngle));
    material.uniforms.uTime.value = time;
  }

  update.dispose = () => {
    cloudLoader.cancel();
    material.uniforms.uCloudMap.value?.dispose();
    geometry.dispose();
    material.dispose();
    mesh.removeFromParent();
  };

  return update;
}
