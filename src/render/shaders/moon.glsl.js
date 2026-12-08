import { SURFACE_DETAIL_COMMON_GLSL } from './surfaceDetail.glsl.js';

export const moonVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 terrain;
varying vec3 worldNormal;
varying vec3 vWorldPos;
varying vec3 vToFragment;
void main() {
  vUv = uv;
  terrain = normal;
  worldNormal = mat3(modelMatrix) * normal;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vToFragment = worldPosition.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
  #include <logdepthbuf_vertex>
}`;

export const moonFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSun;
uniform sampler2D uMoonAlbedo;
uniform sampler2D uMoonBump;
uniform float uHasMoonAlbedo;
uniform float uHasMoonBump;
uniform vec2 uMoonRot;
uniform float uCameraAltitude;
uniform vec3 uDetailCoarse;
uniform vec3 uDetailMid;
uniform vec3 uDetailFine;
uniform vec3 uShadowCenter;
uniform vec3 uShadowAxis;
uniform vec4 uShadowParams;

varying vec2 vUv;
varying vec3 terrain;
varying vec3 worldNormal;
varying vec3 vWorldPos;
varying vec3 vToFragment;

${SURFACE_DETAIL_COMMON_GLSL}

float hash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x),
             mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), f.x), f.y);
}
float craters(vec2 p) {
  vec2 id = floor(p);
  float size = 0.055 + 0.35 * pow(hash(id + 17.4), 2.0);
  vec2 center = 0.5 + (0.92 - 2.0 * size) * (vec2(hash(id), hash(id + 73.2)) - 0.5);
  vec2 d = fract(p) - center;
  float r = length(d) / size;
  float rim = exp(-48.0 * (r - 1.0) * (r - 1.0));
  float wall = smoothstep(0.45, 0.92, r) * (1.0 - smoothstep(0.92, 1.22, r));
  return smoothstep(0.22, 0.86, hash(id + 93.7)) * (0.085 * rim - 0.07 * (1.0 - smoothstep(0.62, 1.0, r))
    + 0.12 * wall * dot(d / max(length(d), 0.001), vec2(0.8, 0.6)));
}
float layer(vec3 p, vec3 weights) {
  return dot(weights, vec3(craters(p.yz), craters(p.zx), craters(p.xy)));
}

vec3 perturbMoonNormal(vec3 N, vec2 moonUv) {
  vec2 stepUv = vec2(1.25 / 4096.0, 1.25 / 2048.0);
  float hL = texture2D(uMoonBump, moonUv - vec2(stepUv.x, 0.0)).r;
  float hR = texture2D(uMoonBump, moonUv + vec2(stepUv.x, 0.0)).r;
  float hD = texture2D(uMoonBump, moonUv - vec2(0.0, stepUv.y)).r;
  float hU = texture2D(uMoonBump, moonUv + vec2(0.0, stepUv.y)).r;
  vec3 eastRaw = cross(vec3(0.0, 1.0, 0.0), N);
  float eastLen = length(eastRaw);
  vec3 east = eastLen > 1e-4 ? eastRaw / eastLen : vec3(0.0, 0.0, 1.0);
  vec3 north = cross(N, east);
  float poleAtten = smoothstep(0.06, 0.30, eastLen);
  float dHx = (hR - hL) * poleAtten / max(eastLen, 0.18);
  float dHy = (hU - hD);
  return normalize(N - (east * dHx + north * dHy) * 7.2);
}

// 8-cell periodic 3D crater octave with exact analytic bowl + raised rim gradient.
vec4 craterOctaveP(vec3 p, float period) {
  vec3 base = floor(p - 0.5);
  float albedoMod = 0.0;
  vec3 grad = vec3(0.0);

  for (int oz = 0; oz <= 1; oz++) {
    for (int oy = 0; oy <= 1; oy++) {
      for (int ox = 0; ox <= 1; ox++) {
        vec3 cell = base + vec3(float(ox), float(oy), float(oz));
        float spawn = hash31P(cell + vec3(19.0, 37.0, 53.0), period);
        if (spawn < 0.26) continue;
        vec3 rnd = hash33P(cell, period);
        vec3 center = cell + 0.22 + 0.56 * rnd;
        vec3 d = p - center;
        float dist2 = dot(d, d);
        float radius = 0.14 + 0.26 * pow(fract(spawn * 3.17), 1.55);
        float maxR = radius * 1.38;
        if (dist2 >= maxR * maxR) continue;

        float dist = sqrt(max(dist2, 1e-8));
        float u = dist / radius;
        vec3 dir = d / dist;
        float dHdu = 0.0;

        if (u < 0.90) {
          float q = u / 0.90;
          float t = 1.0 - q * q;
          dHdu += 1.48 * q * t;
          albedoMod -= 0.16 * t * (0.45 + 0.55 * q);
        }
        float ru = u - 0.96;
        float rimEnv = exp(-28.0 * ru * ru);
        dHdu += -5.45 * ru * rimEnv;
        albedoMod += 0.24 * rimEnv * (0.55 + 0.45 * fract(spawn * 7.3));
        grad += dir * (dHdu * 0.44);
      }
    }
  }
  return vec4(clamp(albedoMod, -0.38, 0.38), grad);
}

void evalMoonDetail(
  vec3 dCoarse,
  vec3 dMid,
  vec3 dFine,
  vec3 dRot,
  float dist,
  out vec3 outGradRot,
  out float outAlbedoMod
) {
  outGradRot = vec3(0.0);
  outAlbedoMod = 0.0;

  // Octave 1: 512 m craters & hummocky ridges (100 km -> 10 km)
  float w1 = 1.0 - smoothstep(8000.0, 105000.0, dist);
  if (w1 > 0.002) {
    vec4 c1 = craterOctaveP((dCoarse + dRot) / 512.0, 256.0);
    vec4 r1 = noise3GradP((dCoarse + dRot) / 256.0 + vec3(11.0, 23.0, 7.0), 512.0);
    outGradRot += (c1.yzw * 0.62 + r1.yzw * 0.32) * w1;
    outAlbedoMod += (c1.x * 0.72 + (r1.x - 0.5) * 0.26) * w1;
  }

  // Octave 2: 64 m craters & ejecta streaks (14 km -> 1.2 km)
  float w2 = 1.0 - smoothstep(1100.0, 15000.0, dist);
  if (w2 > 0.002) {
    vec4 c2 = craterOctaveP((dMid + dRot) / 64.0 + vec3(17.0, 5.0, 31.0), 256.0);
    vec4 r2 = noise3GradP((dMid + dRot) / 32.0 + vec3(29.0, 13.0, 41.0), 512.0);
    float streak = smoothstep(0.60, 0.88, r2.x) * max(0.0, c2.x + 0.14);
    outGradRot += (c2.yzw * 0.68 + r2.yzw * 0.34) * w2;
    outAlbedoMod += (c2.x * 0.78 + (r2.x - 0.5) * 0.24 + streak * 0.32) * w2;
  }

  // Octave 3: 8 m micro-craters & rocky scatter (1.6 km -> 140 m)
  float w3 = 1.0 - smoothstep(130.0, 1750.0, dist);
  if (w3 > 0.002) {
    vec4 c3 = craterOctaveP((dFine + dRot) / 8.0 + vec3(7.0, 43.0, 19.0), 128.0);
    vec4 r3 = noise3GradP((dFine + dRot) / 4.0 + vec3(3.0, 17.0, 29.0), 256.0);
    float cobbles = smoothstep(0.76, 0.93, r3.x) * 0.30 - smoothstep(0.24, 0.07, r3.x) * 0.24;
    outGradRot += (c3.yzw * 0.72 + r3.yzw * 0.40) * w3;
    outAlbedoMod += (c3.x * 0.80 + cobbles) * w3;
  }

  // Octave 4: 1 m micro-craters, pebbles & 0.25 m fine dust ripples (220 m -> touchdown)
  float w4 = 1.0 - smoothstep(18.0, 230.0, dist);
  if (w4 > 0.002) {
    vec4 c4 = craterOctaveP((dFine + dRot) / 1.0 + vec3(31.0, 11.0, 5.0), 1024.0);
    vec4 g4 = noise3GradP((dFine + dRot) / 0.5 + vec3(13.0, 37.0, 23.0), 2048.0);
    float speck = smoothstep(0.74, 0.92, g4.x) * 0.32 - smoothstep(0.26, 0.08, g4.x) * 0.26;
    outGradRot += (c4.yzw * 0.68 + g4.yzw * 0.44) * w4;
    outAlbedoMod += (c4.x * 0.72 + speck) * w4;
  }

  float wDust = 1.0 - smoothstep(3.0, 42.0, dist);
  if (wDust > 0.002) {
    vec4 ripple = noise3GradP((dFine + dRot) / 0.25 + vec3(47.0, 19.0, 61.0), 4096.0);
    outGradRot += ripple.yzw * 0.42 * wDust;
    outAlbedoMod += (ripple.x - 0.5) * 0.26 * wDust;
  }
}

vec3 toneMapLunar(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 n = normalize(terrain);
  vec3 Nmacro = normalize(worldNormal);
  vec3 N = Nmacro;
  float distMeters = length(vToFragment);
  vec3 V = -vToFragment / max(distMeters, 1e-4);
  vec2 moonUv = vec2(vUv.x + 0.5, vUv.y);

  vec3 baseAlbedo;
  if (uHasMoonAlbedo > 0.5) {
    vec3 lroColor = texture2D(uMoonAlbedo, moonUv).rgb;
    float lroLum = dot(lroColor, vec3(0.2126, 0.7152, 0.0722));
    vec3 lroChroma = lroColor / max(lroLum, 1e-4);
    float refl = 0.075 + 0.215 * pow(clamp(lroLum, 0.0, 1.0), 0.78);
    baseAlbedo = mix(vec3(1.0), clamp(lroChroma, 0.85, 1.15), 0.35) * refl * vec3(0.98, 0.96, 0.93);
    if (uHasMoonBump > 0.5) N = perturbMoonNormal(N, moonUv);
  } else {
    vec3 weights = pow(abs(n), vec3(6.0));
    weights /= dot(weights, vec3(1.0));
    vec3 field = n + 0.027 * sin(9.0 * n.yzx + sin(14.0 * n.zxy));
    float roughness = noise(n.xz * 7.3 + n.y * 1.3) + 0.38 * noise(n.xy * 24.0);
    float maria = sin(5.0 * n.x + 2.2 * sin(n.z * 6.0)) * cos(5.0 * n.y - n.z * 3.0);
    float highland = smoothstep(-0.42, 0.18, maria + 1.2 * (roughness - 0.7));
    float refl = 0.105 + 0.095 * highland + 0.032 * roughness;
    refl += (0.045 + 0.055 * highland) * (layer(field * 13.0, weights) + 0.72 * layer(field * 41.0 + 2.3, weights));
    baseAlbedo = vec3(0.98, 0.96, 0.93) * clamp(refl, 0.07, 0.28);
  }

  float albedoMod = 0.0;
  if (distMeters < 105000.0) {
    vec3 dRot = toDetailSpace(vWorldPos, uMoonRot);
    vec3 gradRot;
    evalMoonDetail(uDetailCoarse, uDetailMid, uDetailFine, dRot, distMeters, gradRot, albedoMod);
    vec3 gWorld = gradToWorld(gradRot, uMoonRot);
    vec3 gTan = gWorld - N * dot(gWorld, N);
    float gLen = length(gTan);
    if (gLen > 1.45) gTan *= 1.45 / gLen;
    N = normalize(N - gTan);
  }

  vec3 surfaceColor = max(vec3(0.02), baseAlbedo * (1.0 + clamp(albedoMod, -0.52, 0.55)));
  vec3 sunDir = normalize(uSun);
  float macroLit = smoothstep(-0.012, 0.028, dot(Nmacro, sunDir));
  float ndotl = max(0.0, dot(N, sunDir));
  float ndotv = max(0.08, dot(N, V));
  float lommel = ndotl / max(ndotl + ndotv * 0.65, 0.12);
  float direct = mix(lommel * 1.15, ndotl * 1.35, 0.62) * macroLit;

  float landerShadow = computeLanderShadow(vWorldPos, uShadowCenter, uShadowAxis, uShadowParams);
  float ambShadow = mix(1.0, landerShadow, 0.40);
  vec3 radiance = surfaceColor * (0.010 * ambShadow + direct * 2.15 * landerShadow);

  gl_FragColor = vec4(toneMapLunar(radiance), 1.0);
  #include <logdepthbuf_fragment>
  #include <colorspace_fragment>
}`;
