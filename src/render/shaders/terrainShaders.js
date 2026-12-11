export const TERRAIN_VERT = `
attribute vec2 aLocalXZ;
varying vec3 vWorldNormal;
varying vec2 vSampleXZ;
varying float vPatchDist;
varying float vCamDist;
uniform vec2 uGridOffset;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vSampleXZ = aLocalXZ + uGridOffset;
  vPatchDist = length(aLocalXZ);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vCamDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const TERRAIN_FRAG = `
uniform vec3 uSunlight;
uniform vec3 uUp;
uniform vec3 uDustCol;
uniform vec3 uRockCol;
uniform vec3 uPebbleCol;
uniform vec3 uHazeDay;
uniform vec3 uHazeTwil;
uniform float uFade;
uniform float uDetail;
uniform float uHazeDensity;
varying vec3 vWorldNormal;
varying vec2 vSampleXZ;
varying float vPatchDist;
varying float vCamDist;
#include <common>
#include <logdepthbuf_pars_fragment>
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float microH(vec2 p, float aa) {
  float w = n2(p * 0.14) * 2.4;
  float r1 = sin(p.x * 2.2 + p.y * 0.7 + w) * 0.5 + 0.5;
  float r2 = sin(p.x * 7.5 - p.y * 2.4 + w * 1.7) * 0.5 + 0.5;
  float grit = n2(p * 4.5);
  return mix(0.5, r1 * 0.52 + r2 * 0.28 + grit * 0.20, aa);
}
void main() {
  #include <logdepthbuf_fragment>
  float edge = smoothstep(6350.0, 5000.0, vPatchDist);
  float alpha = uFade * edge;
  if (alpha < 0.004) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunlight);
  float slope = clamp(1.0 - max(dot(N, uUp), 0.0), 0.0, 1.0);
  float macro = n2(vSampleXZ * 0.025) * 0.65 + n2(vSampleXZ * 0.11) * 0.35;
  vec3 albedo = mix(uDustCol, uRockCol, smoothstep(0.03, 0.28, slope) * 0.8 + macro * 0.25);

  if (uDetail > 0.5) {
    float nearAA = 1.0 / (1.0 + vCamDist * 0.014);
    float eps = 0.08 + vCamDist * 0.0012;
    float hc = microH(vSampleXZ, nearAA);
    float hx = microH(vSampleXZ + vec2(eps, 0.0), nearAA);
    float hz = microH(vSampleXZ + vec2(0.0, eps), nearAA);
    vec3 T = normalize(abs(N.y) < 0.99 ? cross(vec3(0.0, 1.0, 0.0), N) : vec3(1.0, 0.0, 0.0));
    vec3 B = cross(N, T);
    vec2 grad = vec2(hc - hx, hc - hz) * (1.8 * nearAA / max(eps, 0.08));
    N = normalize(N + T * grad.x + B * grad.y);
    float pebbles = smoothstep(0.76, 0.92, n2(vSampleXZ * 3.8)) * nearAA + smoothstep(0.80, 0.94, n2(vSampleXZ * 0.95)) * 0.55;
    albedo = mix(albedo, uPebbleCol, clamp(pebbles * 0.72, 0.0, 0.75));
    albedo *= 0.86 + 0.26 * hc;
  }

  float sunElev = dot(uUp, L);
  float day = smoothstep(-0.10, 0.22, sunElev);
  float twil = exp(-pow((sunElev + 0.01) / 0.13, 2.0));
  float ndl = max(dot(N, L), 0.0) * smoothstep(-0.08, 0.12, sunElev);
  vec3 amb = mix(uHazeTwil * 0.09, uHazeDay * 0.14, day) * (day + twil * 0.65);
  vec3 col = albedo * (ndl * 1.24 + amb + 0.008);

  if (uDetail > 0.5) {
    float hazeAmt = (1.0 - exp(-vCamDist * 0.00024 * uHazeDensity)) * clamp(day + twil * 0.6, 0.0, 1.0);
    vec3 hazeCol = mix(uHazeTwil * 0.55, uHazeDay * 0.72, day) * (0.28 + 0.72 * day);
    col = mix(col, hazeCol, hazeAmt * 0.78);
  }
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}`;

export const BOULDER_VERT = `
attribute vec3 aTint;
varying vec3 vWorldNormal;
varying vec3 vTint;
varying float vCamDist;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  mat4 im = mat4(1.0);
  #ifdef USE_INSTANCING
    im = instanceMatrix;
  #endif
  vTint = aTint;
  vWorldNormal = normalize(mat3(modelMatrix) * mat3(im) * normal);
  vec4 mv = modelViewMatrix * im * vec4(position, 1.0);
  vCamDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const BOULDER_FRAG = `
uniform vec3 uSunlight;
uniform vec3 uUp;
uniform vec3 uHazeDay;
uniform vec3 uHazeTwil;
uniform float uFade;
uniform float uHazeDensity;
varying vec3 vWorldNormal;
varying vec3 vTint;
varying float vCamDist;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  if (uFade < 0.01) discard;
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunlight);
  float sunElev = dot(uUp, L);
  float day = smoothstep(-0.10, 0.22, sunElev);
  float twil = exp(-pow((sunElev + 0.01) / 0.13, 2.0));
  float ndl = max(dot(N, L), 0.0) * smoothstep(-0.08, 0.12, sunElev);
  vec3 amb = mix(uHazeTwil * 0.10, uHazeDay * 0.15, day) * (day + twil * 0.65);
  vec3 col = vTint * (ndl * 1.25 + amb + 0.01);
  float hazeAmt = (1.0 - exp(-vCamDist * 0.00024 * uHazeDensity)) * clamp(day + twil * 0.6, 0.0, 1.0);
  vec3 hazeCol = mix(uHazeTwil * 0.55, uHazeDay * 0.72, day) * (0.28 + 0.72 * day);
  gl_FragColor = vec4(mix(col, hazeCol, hazeAmt * 0.78), uFade);
  #include <colorspace_fragment>
}`;
