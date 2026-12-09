export const PLASMA_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aSmoothNormal;

uniform vec3 uAirflowDir;
uniform float uIntensity;
uniform float uMode;
uniform float uTime;
uniform float uNormalOffset;
uniform float uWakeLength;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSmoothNormal;
varying vec3 vViewDir;
varying float vWakeT;

void main() {
  vUv = uv;

  vec3 invScaleSq = vec3(
    1.0 / max(1e-8, dot(modelMatrix[0].xyz, modelMatrix[0].xyz)),
    1.0 / max(1e-8, dot(modelMatrix[1].xyz, modelMatrix[1].xyz)),
    1.0 / max(1e-8, dot(modelMatrix[2].xyz, modelMatrix[2].xyz))
  );
  vec3 rawNormal = mat3(modelMatrix) * (normal * invScaleSq);
  float nLen = length(rawNormal);
  vec3 worldNormal = nLen > 1e-6 ? (rawNormal / nLen) : vec3(0.0, 1.0, 0.0);

  vec3 rawSmooth = mat3(modelMatrix) * (aSmoothNormal * invScaleSq);
  float sLen = length(rawSmooth);
  vec3 smoothWorldN = sLen > 1e-6 ? (rawSmooth / sLen) : worldNormal;

  vec3 flow = normalize(uAirflowDir);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWakeT = 0.0;

  if (uMode < 0.5) {
    worldPos.xyz += smoothWorldN * uNormalOffset;
  } else if (uMode < 1.5) {
    float wind = max(0.0, dot(smoothWorldN, flow));
    float sheathOffset = uNormalOffset * pow(wind, 0.65);
    worldPos.xyz += smoothWorldN * sheathOffset;
  } else {
    float lee = max(0.0, dot(smoothWorldN, -flow));
    float wakeT = pow(lee, 0.75);
    vWakeT = wakeT;
    if (wakeT > 0.0) {
      float isOuter = step(2.5, uMode);
      float len = uWakeLength * mix(0.65, 1.0, isOuter);
      float spread = uNormalOffset * mix(0.35, 1.25, isOuter) * wakeT;
      vec3 perpN = smoothWorldN - flow * dot(smoothWorldN, flow);
      float pLen = length(perpN);
      vec3 radialOut = pLen > 1e-4 ? (perpN / pLen) : smoothWorldN;
      float phase = dot(worldPos.xyz, vec3(1.7, 2.3, 1.9)) + wakeT * 6.0;
      float flutter = sin(uTime * mix(26.0, 34.0, isOuter) + phase);
      worldPos.xyz += -flow * (wakeT * len)
        + radialOut * (spread + wakeT * mix(0.14, 0.34, isOuter) * flutter);
    }
  }

  vWorldPos = worldPos.xyz;
  vWorldNormal = worldNormal;
  vSmoothNormal = smoothWorldN;
  vViewDir = normalize(cameraPosition - worldPos.xyz);

  vec4 mvPosition = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const PLASMA_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uAirflowDir;
uniform float uIntensity;
uniform float uOrbital;
uniform float uMode;
uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSmoothNormal;
varying vec3 vViewDir;
varying float vWakeT;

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
  vec3 SN = normalize(vSmoothNormal);
  vec3 V = normalize(vViewDir);
  vec3 flow = normalize(uAirflowDir);
  float ndotv = abs(dot(N, V));
  float sndotv = abs(dot(SN, V));
  float glow = pow(clamp(uIntensity, 0.0, 1.0), 0.68);

  vec3 fierceRed = vec3(2.25, 0.085, 0.001);
  vec3 blazingOrange = vec3(2.85, 0.34, 0.003);
  vec3 solarYellow = vec3(3.45, 1.38, 0.08);
  vec3 whiteHot = vec3(3.95, 3.60, 3.05);
  vec3 cyanIon = vec3(0.08, 0.98, 3.65);
  vec3 violetIon = vec3(0.56, 0.16, 3.25);

  float alongFlow = dot(vWorldPos, flow);
  vec3 acrossFlow = vWorldPos - flow * alongFlow;
  float alpha = 0.0;
  vec3 color = blazingOrange;

  if (uMode < 0.5) {
    float ndotf = dot(N, flow);
    if (ndotf <= 0.0) discard;
    float windward = smoothstep(0.02, 0.85, ndotf);
    if (windward <= 0.001) discard;

    vec3 streakCoord = acrossFlow * 1.55 + flow * (alongFlow * 0.28 + uTime * 24.0);
    vec3 fineCoord = acrossFlow * 3.10 + flow * (alongFlow * 0.55 + uTime * 38.0);
    float nCoarse = fbmPlasma(streakCoord);
    float nFine = noise3(fineCoord);
    float streaks = 0.60 + 0.62 * smoothstep(0.20, 0.84, nCoarse * 0.66 + nFine * 0.34);

    float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.35);
    float flick = 0.90 + 0.10 * sin(uTime * 59.0 + alongFlow * 1.9 + nCoarse * 4.2);
    float heat = clamp(windward * (0.50 + 0.68 * glow) + 0.18 * (nCoarse - 0.5), 0.0, 1.0);

    color = mix(fierceRed, blazingOrange, smoothstep(0.02, 0.36, heat));
    color = mix(color, solarYellow, smoothstep(0.32, 0.72, heat));
    color = mix(color, whiteHot, smoothstep(0.68, 0.96, heat) * smoothstep(0.18, 0.85, uIntensity));

    float ionMask = uOrbital * smoothstep(0.40, 0.96, windward) * (0.44 + 0.56 * fresnel) * (0.65 + 0.35 * nFine);
    vec3 ionTint = mix(cyanIon, violetIon, smoothstep(0.35, 0.85, nFine) * 0.42);
    color = mix(color, ionTint, clamp(ionMask * 0.80, 0.0, 0.80));

    alpha = glow * windward * (0.50 + 0.72 * fresnel) * streaks * flick * 0.92;
  } else if (uMode < 1.5) {
    float wind = dot(SN, flow);
    float windward = smoothstep(-0.08, 0.78, wind);
    if (windward <= 0.002) discard;

    vec3 pNoise = acrossFlow * 1.85 + flow * (alongFlow * 0.42 + uTime * 26.0);
    float turb = fbmPlasma(pNoise);
    float fine = noise3(pNoise * 2.2 + flow * (uTime * 19.0));
    float flick = 0.89 + 0.11 * sin(uTime * 63.0 + turb * 5.2 + alongFlow * 2.1);

    float edgeSoft = smoothstep(0.0, 0.32, sndotv);
    float limb = mix(0.45, 1.42, pow(max(0.0001, 1.0 - sndotv), 1.35)) * edgeSoft;
    float heat = clamp(windward * (0.45 + 0.65 * glow) + 0.20 * (turb - 0.5), 0.0, 1.0);

    color = mix(fierceRed, blazingOrange, smoothstep(0.04, 0.38, heat));
    color = mix(color, solarYellow, smoothstep(0.34, 0.74, heat) * (0.7 + 0.3 * turb));
    vec3 ionColor = mix(cyanIon, violetIon, smoothstep(0.28, 0.82, fine));
    float ionWeight = uOrbital * smoothstep(0.25, 0.88, windward) * (0.45 + 0.55 * pow(max(0.0001, 1.0 - sndotv), 1.1));
    color = mix(color, ionColor, clamp(ionWeight * 0.82, 0.0, 0.82));
    color = mix(color, whiteHot, smoothstep(0.72, 0.98, heat) * smoothstep(0.22, 0.88, uIntensity));

    alpha = glow * windward * limb * (0.65 + 0.48 * turb) * flick * 0.72;
  } else if (uMode < 2.5) {
    if (vWakeT <= 0.002) discard;

    vec3 n1 = acrossFlow * 1.15 + flow * (alongFlow * 0.18 + uTime * 29.0);
    vec3 n2 = acrossFlow * 2.45 + flow * (alongFlow * 0.36 + uTime * 44.0);
    float ribbons = smoothstep(0.18, 0.84, fbmPlasma(n1) * 0.62 + noise3(n2) * 0.46);
    float flick = 0.84 + 0.16 * sin(uTime * 73.0 + alongFlow * 1.4 + ribbons * 4.0);

    float entry = smoothstep(0.0, 0.10, vWakeT);
    float exit = pow(max(0.0001, 1.0 - vWakeT), 1.45);
    float softEdge = smoothstep(0.0, 0.32, sndotv) * mix(0.68, 1.24, 1.0 - sndotv);

    color = mix(solarYellow, blazingOrange, smoothstep(0.04, 0.42, vWakeT));
    color = mix(color, fierceRed, smoothstep(0.44, 0.94, vWakeT));
    color = mix(color, mix(cyanIon, whiteHot, 0.42), uOrbital * exp(-vWakeT * 4.8) * 0.54);

    alpha = glow * entry * exit * softEdge * (0.38 + 0.86 * ribbons) * flick * 0.62;
  } else {
    if (vWakeT <= 0.002) discard;

    vec3 n1 = acrossFlow * 0.85 + flow * (alongFlow * 0.14 + uTime * 22.0);
    vec3 n2 = acrossFlow * 1.90 + flow * (alongFlow * 0.28 + uTime * 36.0);
    float field = fbmPlasma(n1) * 0.65 + noise3(n2) * 0.45;
    float wisp = smoothstep(0.20 + vWakeT * 0.34, 0.88, field);
    float flick = 0.82 + 0.18 * sin(uTime * 59.0 + alongFlow * 1.1 + field * 6.0);

    float entry = smoothstep(0.0, 0.16, vWakeT);
    float exit = pow(max(0.0001, 1.0 - vWakeT), 1.28);
    float softEdge = smoothstep(0.0, 0.36, sndotv) * mix(0.64, 1.26, 1.0 - sndotv);

    color = mix(blazingOrange, fierceRed, smoothstep(0.10, 0.68, vWakeT));
    color = mix(color, vec3(1.85, 0.09, 0.001), smoothstep(0.62, 0.98, vWakeT));

    alpha = glow * entry * exit * softEdge * (0.24 + 0.90 * wisp) * flick * 0.48;
  }

  if (alpha < 0.003) discard;

  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.92));

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
