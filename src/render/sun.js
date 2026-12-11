import {
  AdditiveBlending, DoubleSide, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import { EARTH_RADIUS, MOON_RADIUS } from '../physics/constants.js';
import { DEFAULT_SUN_DIRECTION, smoothstep } from './atmosphereMath.js';
import { placeRelative } from './floatingOrigin.js';
import { SUN_FRAGMENT_SHADER, SUN_VERTEX_SHADER } from './shaders/sun.glsl.js';

export const SUN_SKY_RADIUS = 4_000_000_000;
export const SUN_ANGULAR_RADIUS = 0.0070;
const SUN_QUAD_SIZE = SUN_SKY_RADIUS * 0.84;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function bodyOcclusion(cam, sunDir, center, radius) {
  const vx = center.x - cam.x;
  const vy = center.y - cam.y;
  const vz = center.z - cam.z;
  const dist = Math.hypot(vx, vy, vz);
  if (dist <= radius) {
    return { visibility: 0, proj: 0, dist, tangentAlt: -radius, limbDir: { x: 0, y: 1, z: 0 } };
  }
  const proj = vx * sunDir.x + vy * sunDir.y + vz * sunDir.z;
  if (proj <= 0) {
    return { visibility: 1, proj, dist, tangentAlt: dist - radius, limbDir: { x: 0, y: 1, z: 0 } };
  }
  const px = vx - proj * sunDir.x;
  const py = vy - proj * sunDir.y;
  const pz = vz - proj * sunDir.z;
  const perpDist = Math.hypot(px, py, pz);
  const thetaCenter = Math.atan2(perpDist, proj);
  const thetaBody = Math.asin(Math.min(1, radius / dist));

  const r1 = SUN_ANGULAR_RADIUS;
  const r2 = thetaBody;
  let visibility = 1;
  if (thetaCenter <= Math.abs(r2 - r1)) {
    visibility = r2 >= r1 ? 0 : 1 - (r2 / r1) ** 2;
  } else if (thetaCenter < r1 + r2) {
    const c1 = clamp((thetaCenter ** 2 + r1 ** 2 - r2 ** 2) / (2 * thetaCenter * r1), -1, 1);
    const c2 = clamp((thetaCenter ** 2 + r2 ** 2 - r1 ** 2) / (2 * thetaCenter * r2), -1, 1);
    const term = Math.max(
      0,
      (-thetaCenter + r1 + r2) * (thetaCenter + r1 - r2) * (thetaCenter - r1 + r2) * (thetaCenter + r1 + r2),
    );
    const overlap = r1 * r1 * Math.acos(c1) + r2 * r2 * Math.acos(c2) - 0.5 * Math.sqrt(term);
    visibility = clamp(1 - overlap / (Math.PI * r1 * r1), 0, 1);
  }

  const tangentAlt = proj > 0 ? perpDist - radius : dist - radius;
  const invPerp = perpDist > 1e-6 ? 1 / perpDist : 0;
  // Points radially outward from the body limb into space perpendicular to sunDir.
  const limbDir = invPerp > 0
    ? { x: -px * invPerp, y: -py * invPerp, z: -pz * invPerp }
    : { x: 0, y: 1, z: 0 };
  return { visibility, proj, dist, tangentAlt, limbDir };
}

export function computeSunOcclusion(cameraPosition, sunDirection, moonPosition = null) {
  const len = Math.hypot(sunDirection.x, sunDirection.y, sunDirection.z) || 1;
  const sunDir = { x: sunDirection.x / len, y: sunDirection.y / len, z: sunDirection.z / len };
  const earth = bodyOcclusion(cameraPosition, sunDir, { x: 0, y: 0, z: 0 }, EARTH_RADIUS);
  const moon = moonPosition
    ? bodyOcclusion(cameraPosition, sunDir, moonPosition, MOON_RADIUS)
    : { visibility: 1 };

  const visibility = earth.visibility * moon.visibility;
  const camAlt = Math.max(0, (earth.dist ?? EARTH_RADIUS) - EARTH_RADIUS);
  const orbitalWeight = smoothstep(18_000, 90_000, camAlt);
  const distAtten = Math.min(1, (EARTH_RADIUS * 1.6) / Math.max(camAlt, EARTH_RADIUS));
  const atmoGate = earth.proj > 0 ? 1 : 0;

  // Brief warm sunrise/sunset bloom peaking right as the solar disc emerges over Earth's limb.
  const limbBand = smoothstep(-32_000, 4_000, earth.tangentAlt)
    * (1 - smoothstep(22_000, 125_000, earth.tangentAlt));
  const limbFlash = atmoGate * limbBand * Math.pow(earth.visibility, 0.45) * moon.visibility
    * orbitalWeight * distAtten;
  const limbWarmth = atmoGate * smoothstep(-35_000, -18_000, earth.tangentAlt)
    * (1 - smoothstep(10_000, 105_000, Math.max(0, earth.tangentAlt))) * (earth.visibility > 0 ? 1 : 0);

  return {
    visibility,
    earthVisibility: earth.visibility,
    moonVisibility: moon.visibility,
    limbFlash,
    limbWarmth,
    earthLimbDir: earth.limbDir,
  };
}

export function createSun(scene, sunDirection) {
  const sunDir = new Vector3(
    sunDirection?.x ?? DEFAULT_SUN_DIRECTION.x,
    sunDirection?.y ?? DEFAULT_SUN_DIRECTION.y,
    sunDirection?.z ?? DEFAULT_SUN_DIRECTION.z,
  ).normalize();
  const sunRight = new Vector3();
  const sunUp = new Vector3();
  const negSun = new Vector3();
  const refAxis = new Vector3();
  const basisMatrix = new Matrix4();

  const material = new ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uSunRight: { value: new Vector3(0, 0, -1) },
      uSunUp: { value: new Vector3(0, 1, 0) },
      uEarthLimbDir: { value: new Vector3(0, 1, 0) },
      uVisibility: { value: 1 },
      uLimbFlash: { value: 0 },
      uLimbWarmth: { value: 0 },
      uDaylight: { value: 1 },
    },
    vertexShader: SUN_VERTEX_SHADER,
    fragmentShader: SUN_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });

  const geometry = new PlaneGeometry(SUN_QUAD_SIZE, SUN_QUAD_SIZE);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  scene.add(mesh);

  function update(cameraPosition, origin, daylight, moonPosition = null, nextSun = null) {
    if (nextSun) sunDir.copy(nextSun).normalize();
    negSun.copy(sunDir).negate();
    refAxis.set(Math.abs(negSun.y) > 0.9 ? 1 : 0, Math.abs(negSun.y) > 0.9 ? 0 : 1, 0);
    sunRight.crossVectors(refAxis, negSun).normalize();
    sunUp.crossVectors(negSun, sunRight).normalize();

    basisMatrix.makeBasis(sunRight, sunUp, negSun);
    mesh.quaternion.setFromRotationMatrix(basisMatrix);
    placeRelative(mesh, cameraPosition, origin);
    mesh.position.addScaledVector(sunDir, SUN_SKY_RADIUS);

    const occ = computeSunOcclusion(cameraPosition, sunDir, moonPosition);
    material.uniforms.uSunDir.value.copy(sunDir);
    material.uniforms.uSunRight.value.copy(sunRight);
    material.uniforms.uSunUp.value.copy(sunUp);
    material.uniforms.uEarthLimbDir.value.set(occ.earthLimbDir.x, occ.earthLimbDir.y, occ.earthLimbDir.z);
    material.uniforms.uVisibility.value = occ.visibility;
    material.uniforms.uLimbFlash.value = occ.limbFlash;
    material.uniforms.uLimbWarmth.value = occ.limbWarmth;
    material.uniforms.uDaylight.value = daylight;
  }

  update.mesh = mesh;
  update.dispose = () => {
    geometry.dispose();
    material.dispose();
    mesh.removeFromParent();
  };

  return update;
}
