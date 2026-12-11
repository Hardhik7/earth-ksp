export const TERRAIN_VERT = `
attribute vec2 aLocalXZ;
attribute vec3 aPlanetDir;
attribute float aRelief;
uniform vec2 uCenterXZ;
uniform float uInvRadius, uHeightFade;
varying vec3 vNormalW, vWorldPos, vViewPos, vToCamW, vPlanetDir;
varying vec2 vLocalXZ;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec3 sphereN = normalize(vec3((aLocalXZ.x + uCenterXZ.x) * uInvRadius, 1.0, (aLocalXZ.y + uCenterXZ.y) * uInvRadius));
  vec3 pos = position - sphereN * (aRelief * (1.0 - uHeightFade));
  vec3 localN = normalize(mix(sphereN, normal, uHeightFade));
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vec4 mv = viewMatrix * wp;
  vWorldPos = wp.xyz; vViewPos = mv.xyz; vToCamW = cameraPosition - wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * localN);
  vLocalXZ = aLocalXZ; vPlanetDir = aPlanetDir;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const TERRAIN_FRAG = `
uniform sampler2D uPlanetMap;
uniform float uHasPlanetMap, uFade, uHeightFade, uDetail, uHazeFade, uHazeDensity;
uniform float uRippleWeight, uAmbientBoost, uVenusBlend, uLampOn;
uniform vec3 uSunlight, uUp, uEast, uSouth, uLamp, uLampDir;
uniform vec3 uDustCol, uRockCol, uPebbleCol, uHazeDay, uHazeTwil;
uniform vec2 uGridOffset;
varying vec3 vNormalW, vWorldPos, vViewPos, vToCamW, vPlanetDir;
varying vec2 vLocalXZ;
#include <common>
#include <logdepthbuf_pars_fragment>
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}
void main() {
  #include <logdepthbuf_fragment>
  float vPatchDist = length(vLocalXZ);
  float radialFade = 1.0 - smoothstep(2200.0, 6350.0, vPatchDist);
  float alpha = uFade * radialFade;
  if (alpha < 0.004) discard;
  float camDist = length(vViewPos);
  vec3 upW = normalize(uUp), sun = normalize(uSunlight), N = normalize(vNormalW);
  vec3 pDir = normalize(vPlanetDir);
  float lon = (abs(pDir.x) + abs(pDir.z)) > 1e-6 ? atan(-pDir.z, pDir.x) : 0.0;
  vec2 pUv = vec2(lon * 0.15915494309 + 0.5, asin(clamp(pDir.y, -1.0, 1.0)) * 0.31830988618 + 0.5);
  vec3 planetCol = uHasPlanetMap > 0.5 ? texture2D(uPlanetMap, pUv).rgb : uDustCol;
  float dFade = uDetail * (1.0 - smoothstep(180.0, 2600.0, camDist)) * (1.0 - smoothstep(1400.0, 4200.0, vPatchDist)) * uHeightFade;
  vec2 wXZ = vLocalXZ + uGridOffset;
  float macroF = fbm(wXZ * 0.012), fineF = fbm(wXZ * 0.14), pebbleF = vnoise(wXZ * 1.85);
  float ripple = sin(wXZ.x * 0.85 + wXZ.y * 0.35 + macroF * 5.0) * 0.5 + 0.5;
  float slope = clamp(1.0 - dot(N, upW), 0.0, 1.0);
  vec3 baseCol = planetCol * mix(1.0, 0.82 + 0.24 * macroF + 0.14 * fineF + 0.06 * (pebbleF - 0.5), dFade);
  baseCol = mix(baseCol, mix(planetCol * 0.72, uRockCol, 0.55), smoothstep(0.08, 0.36, slope) * dFade * 0.7);
  baseCol = mix(baseCol, uPebbleCol, smoothstep(0.62, 0.92, pebbleF) * 0.25 * dFade);
  if (uVenusBlend > 0.001) {
    vec3 venusSoil = mix(uDustCol, uRockCol, clamp(0.35 + 0.45 * macroF + slope * 1.4, 0.0, 1.0)) * (0.85 + 0.28 * fineF);
    baseCol = mix(baseCol, venusSoil, uVenusBlend * (1.0 - smoothstep(1800.0, 6100.0, vPatchDist)) * 0.82);
  }
  if (dFade > 0.01) {
    float eps = 0.35;
    float hC = fineF * 0.6 + pebbleF * 0.25 + ripple * 0.35 * uRippleWeight;
    float hX = fbm((wXZ + vec2(eps, 0.0)) * 0.14) * 0.6 + vnoise((wXZ + vec2(eps, 0.0)) * 1.85) * 0.25
             + (sin((wXZ.x + eps) * 0.85 + wXZ.y * 0.35 + macroF * 5.0) * 0.5 + 0.5) * 0.35 * uRippleWeight;
    float hZ = fbm((wXZ + vec2(0.0, eps)) * 0.14) * 0.6 + vnoise((wXZ + vec2(0.0, eps)) * 1.85) * 0.25
             + (sin(wXZ.x * 0.85 + (wXZ.y + eps) * 0.35 + macroF * 5.0) * 0.5 + 0.5) * 0.35 * uRippleWeight;
    vec3 mN = normalize(vec3((hC - hX) * 0.9 * dFade, 1.0, (hC - hZ) * 0.9 * dFade));
    N = normalize(uEast * mN.x + N * mN.y + uSouth * mN.z);
  }
  float ndl = dot(N, sun), sunUp = dot(upW, sun), posNdl = max(ndl, 0.0);
  float term = smoothstep(-0.14, 0.16, ndl);
  float amb = mix(0.015, 0.03 + uAmbientBoost * 0.22, smoothstep(-0.22, 0.28, sunUp));
  float diff = mix(posNdl, pow(posNdl, 0.92), uAmbientBoost * 0.5) * (1.0 - amb) + term * 0.035 * (1.0 - posNdl);
  vec3 lit = baseCol * (diff + amb);
  if (uLampOn > 0.5) {
    vec3 toF = vWorldPos - uLamp; float lD = length(toF); vec3 lDir = toF / max(lD, 0.001);
    float cone = smoothstep(0.55, 0.92, dot(lDir, normalize(uLampDir)));
    lit += baseCol * vec3(1.0, 0.96, 0.88) * (cone * max(dot(N, -lDir), 0.0) * 2.4 / (1.0 + 0.008 * lD * lD));
  }
  float dayF = smoothstep(-0.12, 0.38, sunUp), twilF = smoothstep(-0.22, 0.04, sunUp) * (1.0 - dayF);
  float grazing = 1.0 - abs(dot(normalize(vToCamW), upW));
  float hazeAmt = (1.0 - exp(-camDist * mix(0.22, 1.0, grazing * grazing) * uHazeDensity)) * uHazeFade * 0.78;
  lit = mix(lit, uHazeDay * dayF + uHazeTwil * twilF, clamp(hazeAmt, 0.0, 0.78));
  gl_FragColor = vec4(lit, alpha);
  #include <colorspace_fragment>
}`;

export const BOULDER_VERT = `
attribute vec3 aTint;
varying vec3 vNormalW, vTint, vViewPos, vToCamW;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * wp;
  vViewPos = mv.xyz; vToCamW = cameraPosition - wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vTint = aTint;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const BOULDER_FRAG = `
uniform vec3 uSunlight, uUp, uHazeDay, uHazeTwil;
uniform float uFade, uHazeFade, uHazeDensity, uAmbientBoost;
varying vec3 vNormalW, vTint, vViewPos, vToCamW;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  if (uFade < 0.004) discard;
  vec3 N = normalize(vNormalW), sun = normalize(uSunlight), upW = normalize(uUp);
  float ndl = dot(N, sun), sunUp = dot(upW, sun), posNdl = max(ndl, 0.0);
  float amb = mix(0.015, 0.03 + uAmbientBoost * 0.22, smoothstep(-0.22, 0.28, sunUp));
  float diff = mix(posNdl, pow(posNdl, 0.92), uAmbientBoost * 0.5) * (1.0 - amb) + smoothstep(-0.14, 0.16, ndl) * 0.035 * (1.0 - posNdl);
  vec3 lit = vTint * (diff + amb);
  float dayF = smoothstep(-0.12, 0.38, sunUp), twilF = smoothstep(-0.22, 0.04, sunUp) * (1.0 - dayF);
  float grazing = 1.0 - abs(dot(normalize(vToCamW), upW));
  float hazeAmt = (1.0 - exp(-length(vViewPos) * mix(0.22, 1.0, grazing * grazing) * uHazeDensity)) * uHazeFade * 0.78;
  lit = mix(lit, uHazeDay * dayF + uHazeTwil * twilF, clamp(hazeAmt, 0.0, 0.78));
  gl_FragColor = vec4(lit, uFade);
  #include <colorspace_fragment>
}`;
