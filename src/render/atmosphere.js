import { AdditiveBlending, BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { vec } from '../physics/vectors.js';
import { ATMO_RADIUS, DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { placeRelative } from './floatingOrigin.js';
import { ATMOSPHERE_FRAGMENT_SHADER, ATMOSPHERE_VERTEX_SHADER } from './shaders/atmosphere.glsl.js';

const EARTH_CENTER = vec(0, 0, 0);

export function createAtmosphere(scene, sunDirection) {
  const sun = new Vector3(
    sunDirection?.x ?? DEFAULT_SUN_DIRECTION.x,
    sunDirection?.y ?? DEFAULT_SUN_DIRECTION.y,
    sunDirection?.z ?? DEFAULT_SUN_DIRECTION.z,
  ).normalize();

  const material = new ShaderMaterial({
    uniforms: {
      uSunDirection: { value: sun },
      uCameraUp: { value: new Vector3(1, 0, 0) },
      uCamAltNorm: { value: 0 },
      uCEarth: { value: 0 },
      uCAtmo: { value: -0.05 },
      uCameraAltitude: { value: 0 },
    },
    vertexShader: ATMOSPHERE_VERTEX_SHADER,
    fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
    side: BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const geometry = new SphereGeometry(ATMO_RADIUS, 160, 120);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);

  function update(metrics, origin, sunDir) {
    placeRelative(mesh, EARTH_CENTER, origin);
    if (sunDir) material.uniforms.uSunDirection.value.copy(sunDir).normalize();
    material.uniforms.uCameraUp.value.set(metrics.up.x, metrics.up.y, metrics.up.z);
    material.uniforms.uCamAltNorm.value = metrics.altNorm;
    material.uniforms.uCEarth.value = metrics.cEarth;
    material.uniforms.uCAtmo.value = metrics.cAtmo;
    material.uniforms.uCameraAltitude.value = metrics.altitude;
  }

  update.setSteps = steps => {
    material.defines.ATMOSPHERE_STEPS = steps;
    material.needsUpdate = true;
  };
  update.setVisible = visible => {
    mesh.visible = Boolean(visible);
  };
  update.dispose = () => {
    geometry.dispose();
    material.dispose();
    mesh.removeFromParent();
  };

  return update;
}
