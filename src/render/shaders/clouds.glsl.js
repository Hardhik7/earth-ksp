import { SCATTERING_GLSL } from './scattering.glsl.js';

export const CLOUDS_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vWorldNormal;
varying vec3 vLocalDir;
varying vec3 vToFragment;

void main() {
  vLocalDir = normalize(position);
  vWorldNormal = normalize(mat3(modelMatrix) * normalize(position));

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

uniform vec3 uSunDirection;
uniform vec3 uCameraUp;
uniform float uCamAltNorm;
uniform float uCEarth;
uniform float uCAtmo;
uniform float uCameraAltitude;
uniform float uTime;

varying vec3 vWorldNormal;
varying vec3 vLocalDir;
varying vec3 vToFragment;

${SCATTERING_GLSL}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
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
    p = p * 2.07 + vec3(13.7, -7.3, 5.1);
    amp *= 0.50;
  }
  return value;
}

float cloudDensity(vec3 dir, float drift) {
  vec3 windPos = vec3(dir.x * 1.15, dir.y * 1.65, dir.z * 1.15) * 4.6;
  float swirlA = noise3(windPos * 0.85 + vec3(drift * 0.15, 0.0, -drift * 0.10));
  float swirlB = noise3(windPos * 1.40 + vec3(-drift * 0.12, 3.1, drift * 0.18));
  vec3 warp = vec3(swirlA - 0.5, (swirlB - 0.5) * 0.55, swirlB - swirlA) * 1.35;

  float base = fbmClouds(windPos + warp + vec3(drift * 0.08, 0.0, drift * 0.04));
  float lat = abs(dir.y);
  float bands = 0.08 * exp(-pow(lat / 0.18, 2.0))
              + 0.06 * exp(-pow((lat - 0.65) / 0.24, 2.0))
              - 0.06 * exp(-pow((lat - 0.34) / 0.14, 2.0));
  return smoothstep(0.51, 0.80, base + bands);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 sunDir = normalize(uSunDirection);
  float distMeters = length(vToFragment);
  vec3 rd = vToFragment / max(distMeters, 1e-4);

  // Fade smoothly while passing directly through the 13.5 km cloud deck
  float deckDist = abs(uCameraAltitude - 13500.0);
  float deckFade = smoothstep(1800.0, 6500.0, deckDist);
  float ndotv = abs(dot(N, -rd));
  float horizonFade = smoothstep(0.04, 0.28, ndotv);
  if (deckFade < 0.01) discard;

  float drift = uTime * 0.008;
  float density = cloudDensity(normalize(vLocalDir), drift);
  if (density < 0.015) discard;

  float ndotl = dot(N, sunDir);
  float sunVis = 1.0;
  vec3 sunOd = sunOpticalDepth(N * 1.0021, 0.0021, sunDir, 0.0, sunVis);
  vec3 sunTrans = exp(-(BETA_R * sunOd.x + BETA_M * 0.70 * sunOd.y + BETA_OZONE * sunOd.z));
  float wrapDiff = smoothstep(-0.14, 0.30, ndotl);
  vec3 sunsetWarm = mix(vec3(1.22, 0.44, 0.18), vec3(1.0, 0.98, 0.96), smoothstep(-0.04, 0.28, ndotl));
  vec3 litCloud = vec3(0.95, 0.97, 1.0) * (vec3(0.008, 0.012, 0.020) + wrapDiff * sunTrans * sunsetWarm * 1.35);

  // Softly blend underside clouds into sky when viewed from launchpad
  float fromBelow = 1.0 - smoothstep(10000.0, 18000.0, uCameraAltitude);
  litCloud = mix(litCloud, mix(litCloud, vec3(0.82, 0.89, 0.98), 0.28), fromBelow);

  // Gentle orbital limb tint without washing out cloud contrast
  float grazing = pow(1.0 - ndotv, 2.8);
  vec3 limbTint = mix(vec3(1.0, 0.45, 0.18), vec3(0.32, 0.64, 1.0), smoothstep(-0.06, 0.28, ndotl));
  litCloud = mix(litCloud, limbTint * 0.95, grazing * 0.35 * (1.0 - fromBelow));

  vec3 color = vec3(1.0) - exp(-litCloud * 1.32);
  float alpha = density * mix(0.84, 0.48, fromBelow) * deckFade * mix(0.92, horizonFade, fromBelow);

  gl_FragColor = vec4(color, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
