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
  float discAtmo = b * b - uCAtmo;
  if (discAtmo <= 0.0) discard;

  float sqAtmo = sqrt(discAtmo);
  float tNear = max(0.0, -b - sqAtmo);
  float tFar = -b + sqAtmo;
  if (tFar <= tNear) discard;

  float discEarth = b * b - uCEarth;
  if (discEarth > 0.0) {
    float tHitEarth = -b - sqrt(discEarth);
    if (tHitEarth > 0.0) {
      tFar = min(tFar, tHitEarth);
    }
  }
  if (tFar <= tNear + 1e-6) discard;

  // Expand mesospheric limb visibility only from orbit while keeping 0-100 km ascent physically pure
  float orbitalWeight = smoothstep(70000.0, 220000.0, uCameraAltitude);
  float minRadSqMinus1 = max(0.0, uCEarth - b * b);
  float limbProximity = exp(-minRadSqMinus1 * 20.0);
  float limbWeight = orbitalWeight * limbProximity;

  vec3 scatter;
  vec3 trans;
  integrateAtmosphere(ro, rd, uCEarth, tNear, tFar, sunDir, limbWeight, scatter, trans);

  // Enrich midday zenith sky blue on launchpad and deep dark indigo at 35 km
  float upDot = dot(rd, uCameraUp);
  float zenithUp = smoothstep(-0.04, 0.50, upDot);
  float sunDay = smoothstep(-0.15, 0.25, dot(uCameraUp, sunDir));
  float lowAlt = 1.0 - smoothstep(1000.0, 22000.0, uCameraAltitude);
  scatter *= mix(vec3(1.0), vec3(0.84, 0.96, 1.18), lowAlt * zenithUp);

  float stratoBand = smoothstep(8000.0, 35000.0, uCameraAltitude)
                   * (1.0 - smoothstep(42000.0, 92000.0, uCameraAltitude));
  scatter += vec3(0.007, 0.016, 0.064) * stratoBand * sunDay * (0.45 + 0.55 * zenithUp);

  // Subtle warm orange-red terminator limb enhancement in orbit right along Earth's twilight arc
  if (orbitalWeight > 0.01) {
    float tClosest = clamp(-b, tNear, tFar);
    vec3 pTan = normalize(ro + rd * tClosest);
    float tanSun = dot(pTan, sunDir);
    float termBand = exp(-pow((tanSun - 0.02) / 0.16, 2.0));
    float dayLimb = smoothstep(-0.12, 0.35, tanSun);
    float minH = minRadSqMinus1 / (sqrt(1.0 + minRadSqMinus1) + 1.0);
    float outerFeather = 1.0 - smoothstep(0.010, R_ATMO_NORM - 1.0, minH);
    float haloShell = exp(-minH * 145.0) * outerFeather * outerFeather;
    scatter += vec3(0.08, 0.32, 0.92) * dayLimb * haloShell * orbitalWeight * 0.78;
    scatter += vec3(1.15, 0.34, 0.07) * termBand * haloShell * orbitalWeight * 1.05;
    scatter *= mix(1.0, outerFeather, orbitalWeight);
  }

  // Pure starry black zenith by 100 km (Karman line) while preserving Earth's limb
  float karmanZenithFade = 1.0 - smoothstep(70000.0, 100000.0, uCameraAltitude) * zenithUp;
  scatter *= mix(1.0, karmanZenithFade, 1.0 - limbProximity * orbitalWeight);

  vec3 color = vec3(1.0) - exp(-scatter * 1.48);
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
