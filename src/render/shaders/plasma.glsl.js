export const PLASMA_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vLocalPos = position;

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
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
uniform float uMode;
uniform float uTime;

varying vec2 vUv;
varying vec3 vLocalPos;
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
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbmPlasma(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    value += amp * noise3(p);
    p = p * 2.13 + vec3(5.3, -8.1, 3.7);
    amp *= 0.48;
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
  vec3 color = vec3(1.0, 0.30, 0.06);

  if (uMode < 0.5) {
    float windMask = smoothstep(-0.18, 0.62, windward);
    float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.30);
    float edgeWeight = windMask * (0.45 + 0.85 * fresnel);
    float streak = 0.75 + 0.35 * fbmPlasma(vLocalPos * 1.4 - vec3(0.0, uTime * 20.0, 0.0));
    alpha = uIntensity * edgeWeight * streak * 0.62;
    float hot = clamp(windward * uIntensity, 0.0, 1.0);
    color = mix(vec3(0.88, 0.04, 0.003), vec3(1.0, 0.24, 0.014), hot);
  } else {
    float angle = vUv.x * 6.28318530718;
    float wake = vUv.y;
    float tipGlow = exp(-wake * 3.8);
    float trailFade = (1.0 - smoothstep(0.16, 1.0, wake)) * smoothstep(0.0, 0.08, wake + 0.03);
    float limbBoost = mix(0.45, 1.25, 1.0 - ndotv) * smoothstep(0.0, 0.16, ndotv);
    vec3 noiseCoord = vec3(cos(angle) * 2.1, sin(angle) * 2.1, wake * 5.2 - uTime * 24.0);
    float wisps = 0.62 + 0.52 * fbmPlasma(noiseCoord);

    alpha = uIntensity * limbBoost * (tipGlow * 0.68 + trailFade * 0.42 * wisps) * 0.54;
    vec3 deepRed = vec3(0.88, 0.04, 0.003);
    vec3 orange = vec3(1.0, 0.22, 0.012);
    vec3 core = vec3(1.0, 0.52, 0.12);
    color = mix(deepRed, orange, clamp(tipGlow * 0.7 + wisps * 0.3, 0.0, 1.0));
    color = mix(color, core, tipGlow * smoothstep(0.45, 1.0, uIntensity) * 0.65);
  }

  if (alpha < 0.003) discard;

  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.75));

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
