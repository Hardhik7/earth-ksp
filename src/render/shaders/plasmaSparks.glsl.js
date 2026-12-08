export const PLASMA_SPARKS_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aCenter;
attribute vec3 aTrail;
attribute vec4 aParams;
attribute vec2 aStyle;

varying vec2 vUv;
varying float vAgeNorm;
varying float vSeed;
varying float vColorMix;

void main() {
  vUv = uv;
  float streakLen = aParams.x;
  float baseWidth = aParams.y;
  vAgeNorm = aParams.z;
  float brightness = aParams.w;
  vSeed = aStyle.x;
  vColorMix = aStyle.y;

  float trailMag = length(aTrail);
  vec3 trailDir = trailMag > 1e-5 ? (aTrail / trailMag) : vec3(0.0, -1.0, 0.0);

  vec4 anchorWorld = modelMatrix * vec4(aCenter, 1.0);
  vec3 worldDir = normalize(mat3(modelMatrix) * trailDir);

  vec3 toCam = cameraPosition - anchorWorld.xyz;
  float camDist = max(length(toCam), 0.1);
  vec3 viewDir = toCam / camDist;

  vec3 side = cross(worldDir, viewDir);
  if (dot(side, side) < 1e-5) {
    vec3 refAxis = abs(worldDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    side = cross(worldDir, refAxis);
  }
  side = normalize(side);

  float minWidth = camDist * 0.0022;
  float width = min(streakLen * 0.24, max(baseWidth, minWidth)) * (0.85 + 0.30 * brightness);
  vec3 worldPos = anchorWorld.xyz + worldDir * (position.x * streakLen) + side * (position.y * width);

  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const PLASMA_SPARKS_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;

varying vec2 vUv;
varying float vAgeNorm;
varying float vSeed;
varying float vColorMix;

void main() {
  float t = vUv.x;
  float s = abs(vUv.y - 0.5) * 2.0;

  float taper = mix(1.0, 0.10, pow(max(0.0001, t), 0.65));
  float radial = s / max(taper, 0.06);
  if (radial >= 1.25) discard;

  float core = exp(-radial * radial * 5.2);
  float halo = exp(-radial * radial * 1.6) * 0.42;

  float head = smoothstep(0.0, 0.032, t) * exp(-t * 13.0);
  float tail = smoothstep(0.0, 0.045, t) * pow(max(0.0001, 1.0 - t), 1.60);
  float sputter = 0.78 + 0.22 * sin(t * 26.0 - uTime * 38.0 + vSeed * 41.0);
  float lifeFade = smoothstep(0.0, 0.06, vAgeNorm) * (1.0 - smoothstep(0.52, 1.0, vAgeNorm));

  float alpha = (head * 1.25 + tail * 0.78 * sputter) * (core + halo) * lifeFade;
  if (alpha < 0.004) discard;

  vec3 warmHead = vec3(2.90, 2.60, 1.85);
  vec3 warmMid = vec3(2.25, 0.96, 0.16);
  vec3 warmTail = vec3(1.35, 0.22, 0.025);
  vec3 warmColor = mix(warmHead, warmMid, smoothstep(0.03, 0.30, t));
  warmColor = mix(warmColor, warmTail, smoothstep(0.28, 0.92, t));

  vec3 cyanHead = vec3(2.15, 2.70, 2.95);
  vec3 cyanMid = vec3(0.58, 1.48, 2.45);
  vec3 cyanColor = mix(cyanHead, cyanMid, smoothstep(0.04, 0.36, t));
  cyanColor = mix(cyanColor, warmMid, smoothstep(0.38, 0.90, t));

  vec3 color = mix(warmColor, cyanColor, vColorMix);
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.95));

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
