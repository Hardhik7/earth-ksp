import { SCATTERING_GLSL } from './scattering.glsl.js';

export const ATMOSPHERE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vToFragment;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vToFragment = worldPosition.xyz - cameraPosition;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const ATMOSPHERE_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDirection;
uniform vec3 uCameraUp;
uniform float uCamAltNorm;
uniform float uCEarth;
uniform float uCAtmo;
uniform float uCameraAltitude;

varying vec3 vToFragment;

${SCATTERING_GLSL}

void main() {
  vec3 rd = normalize(vToFragment);
  vec3 sunDir = normalize(uSunDirection);
  vec3 ro = uCameraUp * (1.0 + uCamAltNorm);

  float b = dot(ro, rd);
  vec3 dPerp = ro - rd * b;
  float discAtmo = uCamAltNorm < 1.0
    ? (b * b - uCAtmo)
    : (R_ATMO_NORM * R_ATMO_NORM - dot(dPerp, dPerp));
  if (discAtmo <= 0.0) discard;

  float sqAtmo = sqrt(discAtmo);
  float tNear = (uCAtmo > 0.0 && b < 0.0)
    ? (uCAtmo / max(1e-7, -b + sqAtmo))
    : max(0.0, -b - sqAtmo);
  float tFar = (uCAtmo < 0.0 && b > 0.0)
    ? ((-uCAtmo) / max(1e-7, b + sqAtmo))
    : (-b + sqAtmo);
  if (tFar <= tNear) discard;

  // Cancellation-free clamp against Earth's true sphere intersection when looking downward
  float discEarth = uCamAltNorm < 1.0 ? (b * b - uCEarth) : (1.0 - dot(dPerp, dPerp));
  if (discEarth > 0.0 && b < 0.0) {
    float tHitEarth = uCEarth / max(1e-7, -b + sqrt(discEarth));
    tFar = min(tFar, tHitEarth);
  }
  if (tFar <= tNear + 1e-6) discard;

  // Expand mesospheric limb visibility only from orbit while keeping 0-100 km ascent physically pure
  float upDot = dot(rd, uCameraUp);
  float orbitalWeight = smoothstep(70000.0, 220000.0, uCameraAltitude);
  float rayMinRadSqM1 = b < 0.0 ? max(0.0, -discEarth) : uCEarth;
  float limbProximity = exp(-rayMinRadSqM1 * 20.0) * smoothstep(0.05, -0.05, upDot);
  float limbWeight = orbitalWeight * limbProximity;

  vec3 scatter;
  vec3 trans;
  integrateAtmosphere(ro, rd, uCEarth, tNear, tFar, sunDir, limbWeight, scatter, trans);

  // Enrich midday zenith sky blue on launchpad and deep dark indigo at 35 km
  float zenithUp = smoothstep(-0.04, 0.50, upDot);
  float sunDay = smoothstep(-0.15, 0.25, dot(uCameraUp, sunDir));
  float lowAlt = 1.0 - smoothstep(1000.0, 22000.0, uCameraAltitude);
  scatter *= mix(vec3(1.0), vec3(0.84, 0.96, 1.18), lowAlt * zenithUp);

  float stratoBand = smoothstep(8000.0, 35000.0, uCameraAltitude)
                   * (1.0 - smoothstep(42000.0, 82000.0, uCameraAltitude));
  scatter += vec3(0.007, 0.016, 0.064) * stratoBand * sunDay * (0.45 + 0.55 * zenithUp);

  // Subtle warm orange-red terminator limb enhancement in orbit right along Earth's twilight arc
  if (orbitalWeight > 0.01) {
    float tClosest = clamp(-b, tNear, tFar);
    vec3 pTan = normalize(ro + rd * tClosest);
    float tanSun = dot(pTan, sunDir);
    float termBand = exp(-pow((tanSun - 0.02) / 0.16, 2.0));
    float dayLimb = smoothstep(0.02, 0.38, tanSun);
    float minH = rayMinRadSqM1 / (sqrt(1.0 + rayMinRadSqM1) + 1.0);
    float outerFeather = 1.0 - smoothstep(0.010, R_ATMO_NORM - 1.0, minH);
    float haloShell = exp(-minH * 145.0) * outerFeather * outerFeather;
    scatter += vec3(0.08, 0.32, 0.92) * dayLimb * haloShell * orbitalWeight * 0.78;
    scatter += vec3(1.15, 0.34, 0.07) * termBand * haloShell * orbitalWeight * 1.05;
    scatter *= mix(1.0, outerFeather, orbitalWeight);
  }

  // Pure starry black above the limb by 100 km (Karman line) while preserving Earth's limb
  float spaceUp = smoothstep(-0.12, 0.04, upDot);
  float karmanZenithFade = 1.0 - smoothstep(70000.0, 100000.0, uCameraAltitude) * spaceUp;
  scatter *= mix(1.0, karmanZenithFade, 1.0 - limbProximity * orbitalWeight);

  vec3 color = toneMapHDR(scatter, ATMOSPHERE_EXPOSURE);
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
