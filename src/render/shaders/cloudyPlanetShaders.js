export const CLOUDY_PLANETS = {
  venus: {
    base: [222, 189, 128], band: [24, 18, 12], polar: [212, 182, 134], freq: 11,
    outerScale: 1.045, radialPow: 1.9, pathScale: 0.34, alphaCap: 0.84,
    atmoDay: 0.64, atmoBack: 0.72, atmoTint: [1.0, 0.84, 0.50], backTint: [1.0, 0.72, 0.30],
    limbTint: [1.0, 0.82, 0.46], twilightTint: [1.0, 0.68, 0.30],
    shade: [0.72, 0.66, 0.32, 1.02], fx: [0.36, 2.6, 0.065, 0.018],
    hazeAlt: 0.01983, cirrus: 0.0, hasRings: false,
  },
  jupiter: {
    base: [214, 182, 146], band: [34, 28, 22], polar: [152, 142, 132], freq: 20,
    outerScale: 1.022, radialPow: 2.6, pathScale: 0.38, alphaCap: 0.56,
    atmoDay: 0.44, atmoBack: 0.30, atmoTint: [0.91, 0.94, 0.99], backTint: [0.98, 0.91, 0.78],
    limbTint: [0.92, 0.91, 0.86], twilightTint: [0.96, 0.76, 0.48],
    shade: [0.78, 0.60, 0.36, 1.12], fx: [0.22, 3.4, 0.044, 0.010],
    hazeAlt: 0.0, cirrus: 0.0, hasRings: false,
  },
  uranus: {
    base: [164, 218, 224], band: [10, 12, 11], polar: [188, 228, 232], freq: 8,
    outerScale: 1.032, radialPow: 2.1, pathScale: 0.40, alphaCap: 0.66,
    atmoDay: 0.52, atmoBack: 0.36, atmoTint: [0.80, 0.95, 0.97], backTint: [0.90, 0.98, 0.99],
    limbTint: [0.84, 0.96, 0.98], twilightTint: [0.64, 0.86, 0.92],
    shade: [0.82, 0.68, 0.30, 0.98], fx: [0.32, 2.7, 0.036, 0.012],
    hazeAlt: 0.0, cirrus: 0.0, hasRings: true,
  },
  neptune: {
    base: [62, 104, 210], band: [16, 22, 28], polar: [86, 130, 218], freq: 14,
    outerScale: 1.030, radialPow: 2.3, pathScale: 0.38, alphaCap: 0.70,
    atmoDay: 0.56, atmoBack: 0.42, atmoTint: [0.34, 0.74, 1.0], backTint: [0.58, 0.86, 1.0],
    limbTint: [0.42, 0.78, 1.0], twilightTint: [0.28, 0.54, 0.92],
    shade: [0.74, 0.48, 0.48, 1.16], fx: [0.34, 2.9, 0.042, 0.011],
    hazeAlt: 0.0, cirrus: 0.20, hasRings: false,
  },
};

export const SURFACE_VERT = `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewNormal;
varying vec3 vMvPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 mvPos = viewMatrix * worldPos;
  vMvPos = mvPos.xyz;
  vViewNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}`;

export const SURFACE_FRAG = `
uniform sampler2D albedo;
uniform vec3 sunlight, uLimbTint, uTwilightTint, uHazeTint;
uniform vec4 uShade, uFx;
uniform float uCirrus, uLowHaze;
varying vec2 vUv;
varying vec3 vWorldNormal, vViewNormal, vMvPos;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(sunlight);
  vec3 Nv = normalize(vViewNormal);
  vec3 Vv = normalize(-vMvPos);
  float NdotL = dot(N, L);
  float NdotV = clamp(dot(Nv, Vv), 0.0, 1.0);
  vec3 raw = texture2D(albedo, vUv).rgb;
  float lum = dot(raw, vec3(0.2126, 0.7152, 0.0722));
  vec3 base = clamp(mix(vec3(lum), raw, uShade.w), 0.0, 1.0);
  float posL = max(NdotL, 0.0);
  float diffuse = mix(posL, pow(posL, uShade.x), 0.55);
  float limbDark = mix(uShade.y, 1.0, pow(NdotV, uShade.z));
  float twilight = uFx.z * smoothstep(-0.18, 0.14, NdotL) * (1.0 - smoothstep(0.10, 0.46, NdotL));
  vec3 limbGlow = uLimbTint * pow(1.0 - NdotV, uFx.y) * smoothstep(-0.18, 0.42, NdotL) * uFx.x;
  vec3 color = base * (diffuse * limbDark + uFx.w) + base * uTwilightTint * twilight + limbGlow;
  if (uCirrus > 0.0) {
    float lat = (vUv.y - 0.5) * 3.14159265;
    float lon = vUv.x * 6.2831853;
    float midLat = exp(-pow((abs(lat) - 0.48) / 0.24, 2.0));
    float wisp = sin(lon * 5.0 + sin(lat * 14.0) * 1.5) * cos(lat * 26.0 + lon * 2.0);
    float streak = smoothstep(0.58, 0.92, wisp) * midLat * smoothstep(0.05, 0.55, NdotL);
    color += vec3(0.84, 0.94, 1.0) * streak * uCirrus * (0.45 + 0.55 * NdotV);
  }
  if (uLowHaze > 0.0) {
    float dayFill = mix(0.05, 1.0, smoothstep(-0.22, 0.35, NdotL));
    color = mix(color, uHazeTint * dayFill, uLowHaze * mix(0.22, 0.62, 1.0 - NdotV));
  }
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

export const ATMO_VERT = `
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}`;

export const ATMO_FRAG = `
uniform vec3 uSunlight, uCameraRel, uAtmoTint, uBackTint;
uniform vec4 uAtmoParams, uAtmoGain;
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 o = uCameraRel / uAtmoParams.x;
  vec3 d = normalize(vWorldPos - cameraPosition);
  vec3 L = normalize(uSunlight);
  float tClosest = -dot(o, d);
  vec3 pClosest = o + max(tClosest, 0.0) * d;
  float b = length(pClosest);
  float altNorm = clamp((b - 1.0) / (uAtmoParams.y - 1.0), 0.0, 1.0);
  float radial = pow(1.0 - altNorm, uAtmoParams.z);
  float tExit = length(vWorldPos - cameraPosition) / uAtmoParams.x;
  float halfChord = sqrt(max(0.0, uAtmoParams.y * uAtmoParams.y - b * b));
  float pathLen = clamp((tExit - max(0.0, tClosest - halfChord)) / uAtmoParams.w, 0.0, 1.4);
  vec3 nLimb = b > 1e-4 ? pClosest / b : normalize(o);
  float sunDot = dot(nLimb, L);
  float daySide = smoothstep(-0.22, 0.32, sunDot);
  float backScatter = pow(max(dot(d, L), 0.0), 3.6) * smoothstep(-0.36, 0.25, sunDot);
  vec3 tint = mix(uAtmoTint, uBackTint, clamp(backScatter * 1.4, 0.0, 1.0));
  float lowFill = uAtmoGain.w * 0.42 * smoothstep(-0.24, 0.30, dot(normalize(o), L));
  float alpha = clamp(radial * pathLen * (uAtmoGain.x * daySide + uAtmoGain.y * backScatter) + lowFill, 0.0, uAtmoGain.z);
  gl_FragColor = vec4(tint * alpha, alpha);
  #include <colorspace_fragment>
}`;

export const RING_VERT = `
varying vec3 vLocalPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

export const RING_FRAG = `
uniform vec3 uSunlight;
uniform float uRadius;
varying vec3 vLocalPos;
#include <common>
#include <logdepthbuf_pars_fragment>
float band(float r, float c, float w) { return exp(-pow((r - c) / w, 2.0)); }
void main() {
  #include <logdepthbuf_fragment>
  vec3 p = vLocalPos / uRadius;
  float r = length(p.xz);
  float d = 0.05 * band(r, 1.65, 0.018) + 0.09 * band(r, 1.77, 0.014)
    + 0.12 * band(r, 1.87, 0.012) + 0.25 * band(r, 1.995, 0.011);
  float dust = 0.025 * smoothstep(1.52, 1.62, r) * (1.0 - smoothstep(1.98, 2.02, r));
  float alpha = clamp(d + dust, 0.0, 0.28);
  if (alpha < 0.004) discard;
  vec3 L = normalize(uSunlight);
  float proj = dot(p, L);
  float perp = length(p - proj * L);
  float umbra = smoothstep(0.02, -0.05, proj) * (1.0 - smoothstep(0.985, 1.015, perp));
  vec3 col = mix(vec3(0.58, 0.65, 0.70), vec3(0.76, 0.83, 0.88), clamp(d * 3.5, 0.0, 1.0));
  gl_FragColor = vec4(col * mix(1.0, 0.05, umbra), alpha);
  #include <colorspace_fragment>
}`;
