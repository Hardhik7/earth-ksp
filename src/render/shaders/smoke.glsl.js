export const SMOKE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aCenter;
attribute vec4 aParams;

varying vec2 vUv;
varying float vAgeNorm;
varying float vSeed;
varying vec3 vCamRight;
varying vec3 vCamUp;
varying vec3 vCamForward;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  float size = aParams.x;
  vAgeNorm = aParams.y;
  vSeed = aParams.z;
  float rot = aParams.w;

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vCamRight = camRight;
  vCamUp = camUp;
  vCamForward = normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));

  float c = cos(rot);
  float s = sin(rot);
  vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * size;
  vec3 worldPos = aCenter + camRight * corner.x + camUp * corner.y;
  vWorldPos = worldPos;

  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const SMOKE_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDirection;
uniform vec3 uNozzleGlowPos;
uniform float uNozzleGlowStrength;
uniform float uSunDaylight;
uniform float uPadNightFactor;

varying vec2 vUv;
varying float vAgeNorm;
varying float vSeed;
varying vec3 vCamRight;
varying vec3 vCamUp;
varying vec3 vCamForward;
varying vec3 vWorldPos;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbmSmoke(vec2 p) {
  float value = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 4; i++) {
    value += amp * noise2(p);
    p = p * 2.07 + vec2(7.3, -5.1);
    amp *= 0.48;
  }
  return value;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r >= 1.0) discard;

  vec2 seedOffset = vec2(vSeed * 19.7, vSeed * 31.3 + vAgeNorm * 1.45);
  float puff = fbmSmoke(p * 2.35 + seedOffset);
  float eroded = r + (0.42 - puff) * 0.56;
  float shape = (1.0 - smoothstep(0.32, 0.96, eroded)) * smoothstep(1.0, 0.56, r);
  if (shape < 0.01) discard;

  float nz = sqrt(max(0.04, 1.0 - r * r));
  vec3 bump = (puff - 0.48) * 0.45 * (vCamRight + vCamUp);
  vec3 N = normalize(vCamRight * p.x + vCamUp * p.y + vCamForward * nz + bump);
  float sunDiff = smoothstep(-0.35, 0.85, dot(N, normalize(uSunDirection)));
  vec3 dayColor = mix(vec3(0.66, 0.72, 0.80), vec3(0.99, 0.99, 0.98), sunDiff);
  vec3 nightColor = mix(vec3(0.06, 0.08, 0.12), vec3(0.20, 0.25, 0.34), uPadNightFactor * (0.45 + 0.55 * nz));
  vec3 color = mix(nightColor, dayColor, uSunDaylight);

  vec3 toGlow = uNozzleGlowPos - vWorldPos;
  float distGlow = length(toGlow);
  vec3 glowDir = toGlow / max(distGlow, 0.05);
  float glowFacing = 0.42 + 0.58 * smoothstep(-0.35, 0.80, dot(N, glowDir));
  float glowAtten = exp(-distGlow * 0.036) + 0.35 / (1.0 + distGlow * distGlow * 0.012);
  float engineGlow = uNozzleGlowStrength * glowAtten * glowFacing * (1.0 - smoothstep(0.05, 0.78, vAgeNorm));
  vec3 fireTint = mix(vec3(1.0, 0.42, 0.09), vec3(1.0, 0.72, 0.28), smoothstep(0.35, 1.3, engineGlow));
  color += fireTint * engineGlow * mix(1.05, 0.65, uSunDaylight);

  float fadeIn = smoothstep(0.0, 0.08, vAgeNorm);
  float fadeOut = pow(max(0.0001, 1.0 - smoothstep(0.18, 1.0, vAgeNorm)), 1.55);
  float alpha = shape * fadeIn * fadeOut * 0.50;
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(color, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
