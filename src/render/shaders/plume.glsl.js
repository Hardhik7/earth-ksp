const SAFE_UNIT = /* glsl */ `
vec3 safeUnit(vec3 v) {
  return v * inversesqrt(max(0.00000001, dot(v, v)));
}
`;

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
varying float vAxial;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

${SAFE_UNIT}

float evalProfile(float t, float angle) {
  float tp = max(t, 0.0001);
  float seaRadius;
  float vacRadius;
  if (uLayer < 0.5) {
    float pinch = 1.0 - 0.14 * sin(t * 14.0) * exp(-t * 2.0);
    seaRadius = 0.78 * mix(1.0, 0.40, pow(tp, 1.05)) * pinch;
    vacRadius = 0.82 + 1.45 * pow(tp, 0.66);
  } else if (uLayer < 1.5) {
    float pinch = 1.0 - 0.10 * sin(t * 12.0) * exp(-t * 2.0);
    seaRadius = 0.98 * mix(1.0, 0.56, pow(tp, 1.12)) * pinch;
    vacRadius = 0.98 + 2.75 * pow(tp, 0.58);
  } else {
    seaRadius = 1.15 * mix(1.0, 0.82, pow(tp, 1.08));
    vacRadius = 1.08 + 4.15 * pow(tp, 0.54);
  }
  float baseR = uNozzleRadius * mix(seaRadius, vacRadius, uVacuumBlend);
  float wave = sin(t * 16.0 - uTime * 34.0 + angle * 3.0) * 0.5
             + sin(t * 27.0 - uTime * 48.0 - angle * 2.0) * 0.5;
  float flutter = 1.0 + wave * 0.042 * smoothstep(0.0, 0.25, t) * (1.0 - 0.65 * uVacuumBlend);
  return baseR * flutter;
}

void main() {
  vUv = uv;
  vAxial = uv.y;
  float angle = uv.x * 6.28318530718;

  vec3 localPos;
  vec3 localNormal;
  if (uv.y < 0.0) {
    float throatScale = mix(0.76, 1.04, clamp(uLayer * 0.5, 0.0, 1.0));
    localPos = vec3(position.x * uNozzleRadius * throatScale, position.y, position.z * uNozzleRadius * throatScale);
    localNormal = vec3(0.0, -1.0, 0.0);
  } else {
    float t = clamp(uv.y, 0.0, 1.0);
    float r = evalProfile(t, angle);
    float dt = 0.015;
    float tA = max(0.0, t - dt);
    float tB = min(1.0, t + dt);
    float drdt = (evalProfile(tB, angle) - evalProfile(tA, angle)) / max(0.001, tB - tA);

    vec2 dirXZ = vec2(cos(angle), sin(angle));
    localPos = vec3(dirXZ.x * r, -t * uLength, dirXZ.y * r);
    float bendScale = uLength * 0.65;
    localPos.xz += uPlumeBend * (t * t) * bendScale;
    float tail = smoothstep(0.35, 0.92, t);
    localPos.xz += vec2(sin(t * 17.0 - uTime * 37.0), cos(t * 21.0 - uTime * 43.0))
      * (tail * uNozzleRadius * mix(0.12, 0.22, uVacuumBlend));
    float bentSlope = drdt + dot(dirXZ, uPlumeBend) * (2.0 * t * bendScale);
    localNormal = safeUnit(vec3(dirXZ.x * uLength, bentSlope, dirXZ.y * uLength));
  }

  vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
  vWorldNormal = safeUnit(mat3(modelMatrix) * localNormal);
  vViewDir = safeUnit(cameraPosition - worldPos.xyz);

  vec4 mvPosition = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPosition;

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
varying float vAxial;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

${SAFE_UNIT}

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
    mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float billowFbm(vec3 p) {
  return 0.56 * noise3(p)
       + 0.29 * noise3(p * 2.09 + vec3(4.1, -2.7, 1.9))
       + 0.15 * noise3(p * 4.31 + vec3(-1.8, 3.4, -5.2));
}

void main() {
  float ndotv = abs(dot(safeUnit(vWorldNormal), safeUnit(vViewDir)));
  float edgePower = mix(1.05, 1.95, uVacuumBlend);
  float edgeSoft = pow(max(0.0001, clamp(ndotv * 1.55, 0.0, 1.0)), edgePower) * smoothstep(0.0, 0.03, ndotv);
  float rApprox = sqrt(max(0.0, 1.0 - ndotv * ndotv));

  float throttleVis = smoothstep(0.0, 0.05, uThrottle) * (0.24 + 0.76 * pow(max(0.0001, uThrottle), 0.56));
  float angle = vUv.x * 6.28318530718;
  float t = max(0.0, vAxial);

  vec3 streakCoord = vec3(cos(angle) * 1.6, sin(angle) * 1.6, t * 7.5 - uTime * 19.0);
  float turb = noise3(streakCoord) * 0.65 + noise3(streakCoord * 2.3 + vec3(4.1, -2.7, 1.9)) * 0.35;
  float flicker = 0.86 + 0.28 * turb;

  float shockGlow = 0.0;
  if (vAxial >= 0.0 && t < 0.35 && uLayer < 1.5) {
    float shockFreq = mix(11.2, 6.0, uVacuumBlend) * mix(0.86, 1.08, uThrottle);
    float phase = t * shockFreq + (turb - 0.5) * 0.06;
    float f = fract(phase);
    float dLine = abs(abs(f - 0.5) * 2.0 - rApprox) * 5.6;
    float xShock = exp(-(dLine * dLine));
    float dCore = (f - 0.5) * 4.1;
    float dRad = rApprox * 2.6;
    float nodeSpot = exp(-(dCore * dCore)) * exp(-(dRad * dRad));
    float shockDecay = exp(-t * 2.4) * (1.0 - smoothstep(0.23, 0.35, t));
    float shockVis = (1.0 - smoothstep(0.10, 0.68, uVacuumBlend)) * smoothstep(0.06, 0.32, uThrottle);
    shockGlow = (nodeSpot * 1.9 + xShock * 0.62) * shockDecay * shockVis;
  }

  float vacuumBell = smoothstep(0.88, 1.0, uVacuumBlend);
  float billow = turb;
  float breakup = 1.0;
  if (t > 0.28) {
    float curl = angle + uTime * 2.4 + t * (3.6 + 2.5 * uVacuumBlend) + (turb - 0.5) * 1.6;
    vec3 wispCoord = vec3(cos(curl) * 2.2, sin(curl) * 2.2, t * 6.5 - uTime * 8.0);
    billow = billowFbm(wispCoord);
    float wisps = mix(0.14, 1.15, smoothstep(0.26, 0.70, billow));
    float trailingEdge = mix(0.74, 0.98, billow);
    trailingEdge = mix(trailingEdge, 0.98, vacuumBell);
    breakup = mix(1.0, mix(wisps, 1.0, vacuumBell * 0.82), smoothstep(0.28, 0.58, t))
      * (1.0 - smoothstep(trailingEdge - 0.15, trailingEdge, t));
  }

  float throatGlow = vAxial < 0.0 ? 1.1 : exp(-t * mix(9.5, 5.2, uVacuumBlend));
  float axialFade = vAxial < 0.0
    ? smoothstep(-1.05, -0.05, vAxial) * 0.9 + 0.35
    : (1.0 - smoothstep(mix(0.24, 0.14, uVacuumBlend), 1.0, t)) * (0.48 + 0.52 * (1.0 - t));

  float vacDim;
  if (uLayer < 0.5) vacDim = mix(1.0, 0.12, uVacuumBlend);
  else if (uLayer < 1.5) vacDim = mix(0.82, 0.24, uVacuumBlend);
  else vacDim = mix(0.36, 0.14, uVacuumBlend);

  float layerAlpha = uLayer < 0.5 ? 1.0 : (uLayer < 1.5 ? 0.88 : 0.42);
  float coreMix = clamp(throatGlow * 0.52 + shockGlow * 0.95, 0.0, 1.0);
  vec3 seaColor = mix(uMidColor, uCoreColor, coreMix);
  seaColor = mix(uOuterColor, seaColor, clamp(edgeSoft * 0.85 + coreMix * 0.40, 0.0, 1.0));
  vec3 vacTint = mix(uMidColor, uOuterColor, 0.35 + 0.45 * t);
  vacTint = mix(vacTint, vec3(0.45, 0.58, 1.0), 0.26 * uVacuumBlend);
  vec3 plumeColor = mix(seaColor, vacTint, uVacuumBlend * (0.35 + 0.55 * t));
  vec3 rose = mix(vec3(0.84, 0.045, 0.50), vec3(1.0, 0.27, 0.44), smoothstep(0.28, 0.56, billow));
  rose = mix(rose, vec3(1.0, 0.52, 0.25), smoothstep(0.55, 0.75, billow));
  float upperTint = smoothstep(0.25, 0.77, uVacuumBlend) * smoothstep(0.08, 0.42, t);
  plumeColor = mix(plumeColor, mix(rose, vec3(0.77, 0.48, 0.78), vacuumBell * 0.65), upperTint);

  float baseBody = axialFade * (0.52 + 0.45 * throatGlow) * flicker;
  baseBody += vacuumBell * axialFade * smoothstep(0.0, 0.27, t) * 0.52;
  float energy = uLayer < 0.5
    ? (shockGlow * 1.45 + throatGlow * axialFade * 0.65) * edgeSoft * throttleVis * vacDim
    : (baseBody + shockGlow * 0.45) * edgeSoft * throttleVis * vacDim * layerAlpha;
  energy *= breakup;

  if (energy < 0.003) discard;

  float alpha = clamp(energy * mix(uLayer < 0.5 ? 0.92 : 0.88, 0.20, uVacuumBlend), 0.0, 0.95);
  vec3 finalColor = uLayer < 0.5 ? plumeColor * clamp(energy * 1.1, 0.0, 1.5) : plumeColor;
  gl_FragColor = vec4(finalColor, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
