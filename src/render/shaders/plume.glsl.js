export const PLUME_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform float uNozzleRadius;
uniform float uLength;
uniform float uVacuumBlend;
uniform float uLayer;
uniform float uTime;
uniform vec2 uPlumeBend;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  float angle = uv.x * TWO_PI;
  vec2 radial = vec2(cos(angle), sin(angle));
  vec3 localPos;
  vec3 localNormal;
  if (uv.y < 0.0) {
    float throatScale = mix(0.80, 1.04, uLayer * 0.5);
    vec2 throatXZ = position.xz * uNozzleRadius * throatScale;
    localPos = vec3(throatXZ.x, position.y, throatXZ.y);
    localNormal = vec3(0.0, -1.0, 0.0);
  } else {
    float t = uv.y;
    float nozzle = mix(0.78, 1.05, uLayer * 0.5);
    float seaGrowth = mix(-0.26, 0.34, uLayer * 0.5);
    float vacGrowth = mix(1.65, 4.15, uLayer * 0.5);
    float flare = sqrt(t + 0.04);
    float growth = mix(seaGrowth, vacGrowth, uVacuumBlend);
    float earlyPinch = 0.07 * sin(t * 47.0) * (1.0 - smoothstep(0.05, 0.33, t));
    float billow = sin(t * 17.0 - uTime * 22.0 + angle * 3.0)
                 + 0.5 * sin(t * 31.0 - uTime * 35.0 - angle * 2.0);
    float turbulence = (1.0 - smoothstep(0.94, 1.0, uVacuumBlend)) * smoothstep(0.28, 0.74, t);
    float radius = uNozzleRadius * (nozzle + growth * (flare - 0.2)
      - earlyPinch * (1.0 - uVacuumBlend)) * (1.0 + 0.13 * billow * turbulence);

    float bendScale = uLength * 0.72;
    vec2 flutter = vec2(sin(t * 24.0 - uTime * 39.0), cos(t * 19.0 - uTime * 33.0));
    flutter *= uNozzleRadius * 0.16 * smoothstep(0.35, 1.0, t) * (1.0 - uVacuumBlend);
    localPos = vec3(radial.x * radius, -t * uLength, radial.y * radius);
    localPos.xz += uPlumeBend * (t * t) * bendScale + flutter;

    float radiusSlope = uNozzleRadius * growth / (2.0 * flare);
    float axisSlope = dot(radial, uPlumeBend) * (2.0 * t * bendScale);
    localNormal = vec3(radial.x * uLength, radiusSlope + axisSlope, radial.y * uLength);
  }

  vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
  vViewDir = cameraPosition - worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;

  #include <logdepthbuf_vertex>
}
`;

export const PLUME_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uOuterColor;
uniform float uThrottle;
uniform float uVacuumBlend;
uniform float uLayer;
uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

float hashCell(vec2 cell) {
  vec3 p = fract(vec3(mod(cell.x, 8.0), cell.y, cell.y) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noiseField(vec2 xy) {
  vec2 i = floor(xy);
  vec2 f = fract(xy);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hashCell(i), hashCell(i + vec2(1.0, 0.0)), f.x),
    mix(hashCell(i + vec2(0.0, 1.0)), hashCell(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  float t = max(0.0, vUv.y);
  float face = abs(dot(normalize(vWorldNormal), normalize(vViewDir)));
  float edge = smoothstep(0.0, 0.65, face);
  float throttle = smoothstep(0.0, 0.08, uThrottle) * (0.3 + 0.7 * sqrt(uThrottle));
  float vacuum = smoothstep(0.94, 1.0, uVacuumBlend);
  float throat = exp(-t * 24.0);
  float glow = 0.0;

  // Pressure shortens the standing shock train and dims the individual nodes.
  float shockEnd = mix(0.35, 0.10, smoothstep(0.0, 0.65, uVacuumBlend));
  if (vUv.y >= 0.0 && t < shockEnd && uLayer < 1.5) {
    float cell = abs(fract(t * mix(10.0, 8.0, uThrottle)) * 2.0 - 1.0);
    float radius = sqrt(max(0.0, 1.0 - face * face));
    float front = 1.0 - smoothstep(0.035, 0.18, abs(cell - radius));
    float node = (1.0 - smoothstep(0.02, 0.32, cell)) * (1.0 - smoothstep(0.05, 0.45, radius));
    float confined = (1.0 - smoothstep(0.42 * shockEnd, shockEnd, t))
      * (1.0 - smoothstep(0.04, 0.65, uVacuumBlend));
    glow = (0.38 * front + 0.8 * node) * confined * smoothstep(0.08, 0.35, uThrottle);
  }

  float axial = 1.0 - smoothstep(0.14, 1.0, t);
  float gas = axial * mix(0.68, 0.46, uLayer * 0.5);
  float eddy = 0.5;
  if (t > 0.28 && vacuum < 1.0) {
    vec2 stream = vec2(vUv.x * 8.0 + 1.7 * t + uLayer * 2.3, t * 8.0 - uTime * 12.0);
    float swirl = noiseField(stream);
    stream += vec2(2.6, 1.1) * swirl;
    eddy = 0.52 * swirl + 0.31 * noiseField(stream * 2.0 + vec2(3.3, 1.9))
      + 0.17 * noiseField(stream * 4.0 + vec2(1.7, 5.3));
    float tail = smoothstep(0.56, 0.98, t);
    float fray = smoothstep(0.19 + 0.30 * tail, 0.66 + 0.15 * tail, eddy);
    float tip = mix(0.73, 1.0, smoothstep(0.25, 0.74, eddy));
    float strands = axial * fray * (1.0 - smoothstep(tip - 0.16, tip, t));
    gas = mix(gas, strands * 1.28, smoothstep(0.28, 0.54, t) * (1.0 - vacuum));
  }

  float hot = clamp(throat * 0.95 + glow, 0.0, 1.0);
  vec3 flame = mix(uOuterColor, uMidColor, mix(0.20, 0.94, edge));
  vec3 upperAir = mix(vec3(0.92, 0.045, 0.33), vec3(1.0, 0.38, 0.19), smoothstep(0.32, 0.74, eddy));
  flame = mix(flame, upperAir, smoothstep(0.33, 0.83, uVacuumBlend) * smoothstep(0.04, 0.31, t));
  flame = mix(flame, mix(vec3(0.43, 0.24, 0.59), uCoreColor, 0.35), vacuum);
  vec3 color = mix(flame, mix(uCoreColor, vec3(1.0), throat * 0.83), hot);

  float layer = uLayer < 0.5 ? 0.75 : (uLayer < 1.5 ? 0.63 : 0.32);
  float energy = mix(gas + 0.6 * throat + glow, axial * 0.17 + throat * 0.25, vacuum);
  float opacity = energy * edge * throttle * layer * mix(1.0, 0.46, vacuum);
  gl_FragColor = vec4(color, min(opacity, 0.92));

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
