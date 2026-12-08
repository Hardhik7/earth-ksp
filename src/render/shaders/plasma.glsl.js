export const PLASMA_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vUv = uv;

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;

  vec3 invScaleSq = vec3(
    1.0 / max(1e-8, dot(modelMatrix[0].xyz, modelMatrix[0].xyz)),
    1.0 / max(1e-8, dot(modelMatrix[1].xyz, modelMatrix[1].xyz)),
    1.0 / max(1e-8, dot(modelMatrix[2].xyz, modelMatrix[2].xyz))
  );
  vWorldNormal = normalize(mat3(modelMatrix) * (normal * invScaleSq));
  vViewDir = normalize(cameraPosition - worldPos.xyz);

  vec4 mvPosition = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const PLASMA_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uFlowDirWorld;
uniform float uIntensity;
uniform float uOrbital;
uniform float uMode;
uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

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
    mix(mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float fbmPlasma(vec3 p) {
  float value = 0.0;
  float amp = 0.54;
  for (int i = 0; i < 4; i++) {
    value += amp * noise3(p);
    p = p * 2.08 + vec3(5.3, -8.1, 3.7);
    amp *= 0.49;
  }
  return value;
}

void main() {
  if (uIntensity <= 0.002) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 flow = normalize(uFlowDirWorld);
  float ndotv = abs(dot(N, V));
  float windward = dot(N, flow);

  float alpha = 0.0;
  vec3 color = vec3(1.0, 0.35, 0.06);

  vec3 deepEmber = vec3(0.95, 0.11, 0.01);
  vec3 orangeGold = vec3(2.15, 0.72, 0.09);
  vec3 yellowWhite = vec3(2.55, 2.05, 1.15);
  vec3 whiteHot = vec3(2.85, 2.78, 2.72);
  vec3 cyanIon = vec3(0.26, 0.84, 2.40);
  vec3 violetIon = vec3(0.68, 0.46, 2.25);

  if (uMode < 0.5) {
    float windMask = smoothstep(-0.16, 0.68, windward);
    float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.35);
    vec3 scrollPos = vWorldPos * 1.15 - flow * (uTime * 24.0);
    float streak = 0.72 + 0.42 * fbmPlasma(scrollPos);
    float flick = 0.90 + 0.10 * sin(uTime * 57.0 + vWorldPos.y * 2.3);
    float hot = clamp(windward * (0.45 + 0.75 * uIntensity), 0.0, 1.0);

    color = mix(deepEmber, orangeGold, smoothstep(0.05, 0.62, hot));
    color = mix(color, yellowWhite, smoothstep(0.50, 0.95, hot));
    color = mix(color, cyanIon, uOrbital * fresnel * smoothstep(0.25, 0.85, windward) * 0.55);
    alpha = uIntensity * windMask * (0.36 + 0.82 * fresnel) * streak * flick * 0.62;
  } else if (uMode < 1.5) {
    float angle = vUv.x * 6.28318530718;
    float t = vUv.y;
    vec3 pNoise = vec3(cos(angle) * (1.1 + t * 2.4), sin(angle) * (1.1 + t * 2.4), t * 4.8 - uTime * 24.0);
    float turb = fbmPlasma(pNoise);
    float fine = noise3(pNoise * 2.35 - vec3(0.0, 0.0, uTime * 21.0));
    float flick = 0.89 + 0.11 * sin(uTime * 63.0 + turb * 5.2) + 0.05 * sin(uTime * 113.0 + angle * 3.0);

    float apexCore = exp(-pow(t / 0.25, 2.0));
    float ionRing = exp(-pow((t - 0.17) / 0.28, 2.0)) * (1.0 - 0.40 * apexCore);
    float midSheath = exp(-pow((t - 0.38) / 0.36, 2.0));
    float aftFade = 1.0 - smoothstep(0.54, 1.0, t);
    float limb = mix(0.64, 1.42, pow(max(0.0001, 1.0 - ndotv), 1.40)) * smoothstep(0.0, 0.13, ndotv);

    color = mix(deepEmber, orangeGold, smoothstep(0.95, 0.38, t));
    color = mix(color, yellowWhite, smoothstep(0.55, 0.12, t) * (0.65 + 0.35 * turb));
    vec3 ionColor = mix(cyanIon, violetIon, smoothstep(0.25, 0.80, fine));
    float ionWeight = ionRing * uOrbital * (0.42 + 0.58 * pow(max(0.0001, 1.0 - ndotv), 1.1));
    color = mix(color, ionColor, clamp(ionWeight * 0.85, 0.0, 0.85));
    color = mix(color, whiteHot, apexCore * smoothstep(0.16, 0.88, uIntensity));

    float density = (apexCore * 0.96 + midSheath * 0.72 + ionRing * uOrbital * 0.50) * aftFade;
    alpha = uIntensity * limb * density * (0.72 + 0.42 * turb) * flick * 0.82;
  } else if (uMode < 2.5) {
    float angle = vUv.x * 6.28318530718;
    float wake = vUv.y;
    vec3 n1 = vec3(cos(angle) * 3.2, sin(angle) * 3.2, wake * 4.8 - uTime * 29.0);
    vec3 n2 = vec3(cos(angle * 2.0 + wake * 2.2) * 2.4, sin(angle * 2.0 + wake * 2.2) * 2.4, wake * 10.5 - uTime * 44.0);
    float ribbons = smoothstep(0.20, 0.84, fbmPlasma(n1) * 0.62 + noise3(n2) * 0.46);
    float flick = 0.84 + 0.16 * sin(uTime * 73.0 - wake * 16.0 + angle * 2.0);

    float entry = smoothstep(0.0, 0.09, wake);
    float exit = pow(max(0.0001, 1.0 - wake), 1.45);
    float softEdge = pow(max(0.0001, ndotv), 0.45) * mix(0.68, 1.28, 1.0 - ndotv);

    color = mix(yellowWhite, orangeGold, smoothstep(0.04, 0.42, wake));
    color = mix(color, deepEmber, smoothstep(0.45, 0.96, wake));
    color = mix(color, mix(cyanIon, whiteHot, 0.45), uOrbital * exp(-wake * 5.2) * 0.48);

    alpha = uIntensity * entry * exit * softEdge * (0.34 + 0.88 * ribbons) * flick * 0.56;
  } else {
    float angle = vUv.x * 6.28318530718;
    float wake = vUv.y;
    vec3 n1 = vec3(cos(angle) * 2.5, sin(angle) * 2.5, wake * 3.6 - uTime * 22.0);
    vec3 n2 = vec3(cos(angle * 3.0 - wake * 3.0) * 1.9, sin(angle * 3.0 - wake * 3.0) * 1.9, wake * 8.2 - uTime * 36.0);
    float field = fbmPlasma(n1) * 0.65 + noise3(n2) * 0.45;
    float wisp = smoothstep(0.24 + wake * 0.34, 0.88, field);
    float flick = 0.82 + 0.18 * sin(uTime * 59.0 - wake * 12.0 + field * 6.0);

    float entry = smoothstep(0.0, 0.15, wake);
    float exit = pow(max(0.0001, 1.0 - wake), 1.25);
    float softEdge = pow(max(0.0001, ndotv), 0.52) * mix(0.62, 1.32, 1.0 - ndotv);

    color = mix(orangeGold, vec3(1.55, 0.28, 0.03), smoothstep(0.08, 0.52, wake));
    color = mix(color, vec3(0.62, 0.05, 0.006), smoothstep(0.52, 0.98, wake));

    alpha = uIntensity * entry * exit * softEdge * (0.22 + 0.92 * wisp) * flick * 0.44;
  }

  if (alpha < 0.003) discard;

  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.90));

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
