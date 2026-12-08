import { CLOUD_RADIUS_NORM } from '../atmosphereMath.js';
import { SCATTERING_GLSL } from './scattering.glsl.js';

export const CLOUDS_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec2 vUv;
varying vec3 vToFragment;

void main() {
  vUv = uv;

  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vToFragment = worldPosition.xyz - cameraPosition;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const CLOUDS_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uCloudMap;
uniform float uHasCloudMap;
uniform vec3 uSunDirection;
uniform vec3 uCameraUp;
uniform float uCamAltNorm;
uniform float uCEarth;
uniform float uCCloud;
uniform float uCAtmo;
uniform float uCameraAltitude;
uniform vec2 uCloudRot;
uniform float uTime;

varying vec2 vUv;
varying vec3 vToFragment;

${SCATTERING_GLSL}

const float R_CLOUD_NORM = ${CLOUD_RADIUS_NORM.toFixed(8)};
const mat3 CLOUD_OCTAVE_ROT = mat3(
   0.80,  0.60,  0.00,
  -0.48,  0.64,  0.60,
   0.36, -0.48,  0.80
);

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbmClouds(vec3 p) {
  float value = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 4; i++) {
    value += amp * noise3(p);
    p = (CLOUD_OCTAVE_ROT * p) * 2.07 + vec3(13.7, -7.3, 5.1);
    amp *= 0.50;
  }
  return value;
}

float cloudDensity(vec3 dir, float drift) {
  vec3 windPos = vec3(dir.x * 1.15, dir.y * 1.65, dir.z * 1.15) * 4.6;
  float swirlA = noise3(windPos * 0.85 + vec3(drift * 0.15, 0.0, -drift * 0.10));
  float swirlB = noise3((CLOUD_OCTAVE_ROT * windPos) * 1.40 + vec3(-drift * 0.12, 3.1, drift * 0.18));
  vec3 warp = vec3(swirlA - 0.5, (swirlB - 0.5) * 0.55, swirlB - swirlA) * 1.35;

  float base = fbmClouds(windPos + warp + vec3(drift * 0.08, 0.0, drift * 0.04));
  float lat = abs(dir.y);
  float bands = 0.08 * exp(-pow(lat / 0.18, 2.0))
              + 0.06 * exp(-pow((lat - 0.65) / 0.24, 2.0))
              - 0.06 * exp(-pow((lat - 0.34) / 0.14, 2.0));
  return smoothstep(0.51, 0.80, base + bands);
}

void main() {
  vec3 sunDir = normalize(uSunDirection);
  vec3 rd = normalize(vToFragment);

  // Fade smoothly while passing through the 13.5 km deck and suppress grazing horizon stacking
  float deckDist = abs(uCameraAltitude - 13500.0);
  float deckFade = smoothstep(1800.0, 6500.0, deckDist);
  if (deckFade < 0.01) discard;

  // Analytical ray-sphere intersection on the true cloud sphere eliminates chord-sagitta grid
  vec3 ro = uCameraUp * (1.0 + uCamAltNorm);
  float b = dot(ro, rd);
  vec3 dPerp = ro - rd * b;
  float discCloud = uCamAltNorm < 1.0
    ? (b * b - uCCloud)
    : (R_CLOUD_NORM * R_CLOUD_NORM - dot(dPerp, dPerp));

  float tHitCloud;
  if (uCCloud > 0.0) {
    if (b >= 0.0) discard;
    tHitCloud = discCloud > 0.0
      ? (uCCloud / max(1e-7, -b + sqrt(discCloud)))
      : (-b);
  } else {
    float sqCloud = sqrt(max(0.0, discCloud));
    tHitCloud = b > 0.0
      ? ((-uCCloud) / max(1e-7, b + sqCloud))
      : (-b + sqCloud);
  }

  vec3 N = normalize(ro + rd * tHitCloud);
  vec3 dir = normalize(vec3(
    uCloudRot.x * N.x - uCloudRot.y * N.z,
    N.y,
    uCloudRot.y * N.x + uCloudRot.x * N.z
  ));

  float ndotv = abs(dot(N, -rd));
  float fromBelow = 1.0 - smoothstep(10000.0, 18000.0, uCameraAltitude);
  float highAlt = smoothstep(15000.0, 35000.0, uCameraAltitude);
  // Above 13.5 km, rays clearing Earth's limb always have ndotv <= 0.065; fade strictly inside Earth's disk
  float horizonFade = smoothstep(mix(0.068, 0.14, highAlt), mix(0.32, 0.48, highAlt), ndotv);
  if (horizonFade < 0.005) discard;

  float drift = uTime * 0.008;
  float procDensity = cloudDensity(dir, drift);
  float density = procDensity;
  if (uHasCloudMap > 0.5) {
    float mapCloud = texture2D(uCloudMap, vUv).r;
    float polarClean = 1.0 - 0.35 * smoothstep(0.86, 0.98, abs(dir.y));
    float wisp = fbmClouds(dir * 12.0 + vec3(drift * 0.20, 0.0, -drift * 0.14));
    float mapped = smoothstep(0.14, 0.84, mapCloud * polarClean) * (0.76 + 0.44 * wisp);
    density = clamp(mapped + procDensity * 0.16, 0.0, 1.0);
  }
  if (density < 0.015) discard;

  float ndotl = dot(N, sunDir);
  float sunVis = 1.0;
  vec3 sunOd = sunOpticalDepth(N * R_CLOUD_NORM, R_CLOUD_NORM - 1.0, sunDir, 0.0, sunVis);
  vec3 sunTrans = exp(-(BETA_R * sunOd.x + BETA_M * 0.70 * sunOd.y + BETA_OZONE * sunOd.z));
  float wrapDiff = smoothstep(-0.14, 0.30, ndotl);
  vec3 sunsetWarm = mix(vec3(1.22, 0.44, 0.18), vec3(1.0, 0.98, 0.96), smoothstep(-0.04, 0.28, ndotl));
  vec3 litCloud = vec3(0.95, 0.97, 1.0) * (vec3(0.010, 0.014, 0.022) + wrapDiff * sunTrans * sunsetWarm * 1.48);

  // Softly blend underside clouds into sky when viewed from launchpad
  litCloud = mix(litCloud, mix(litCloud, vec3(0.82, 0.89, 0.98), 0.24), fromBelow);

  // Gentle grazing atmospheric blend without brightening into a white rim
  float grazing = pow(1.0 - ndotv, 2.4);
  vec3 limbTint = mix(vec3(0.95, 0.48, 0.22), vec3(0.45, 0.74, 0.98), smoothstep(-0.04, 0.28, ndotl));
  litCloud = mix(litCloud, limbTint * 0.85, grazing * 0.28 * (1.0 - fromBelow));

  vec3 color = toneMapHDR(litCloud, ATMOSPHERE_EXPOSURE);
  float alpha = density * mix(0.76, 0.46, fromBelow) * deckFade * horizonFade * mix(1.0, 0.86, highAlt);

  gl_FragColor = vec4(color, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
