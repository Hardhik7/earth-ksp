export const STAR_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aColor;
attribute float aSize;

uniform float uPixelRatio;

varying vec3 vColor;

void main() {
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 14.0);

  #include <logdepthbuf_vertex>
}
`;

export const STAR_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uDarkness;

varying vec3 vColor;

void main() {
  vec2 centered = (gl_PointCoord - 0.5) * 2.0;
  float r = length(centered);
  if (r > 1.0) discard;

  float core = exp(-r * r * 10.5);
  float halo = exp(-r * 3.7) * 0.34;
  float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 tint = mix(vColor, vec3(max(lum, 0.001)), core * 0.42);
  vec3 color = tint * (core + halo) * uDarkness;
  if (dot(color, vec3(1.0)) < 0.001) discard;

  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;

export const MILKY_WAY_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const MILKY_WAY_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uGalNorth;
uniform vec3 uGalCenter;
uniform vec3 uGalSide;
uniform float uDarkness;

varying vec3 vLocalDir;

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
    mix(mix(hash31(i + vec3(0, 0, 0)), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float value = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 4; i++) {
    value += amp * noise3(p);
    p = p * 2.09 + vec3(11.3, -6.7, 4.9);
    amp *= 0.50;
  }
  return value;
}

void main() {
  vec3 dir = normalize(vLocalDir);
  float lat = asin(clamp(dot(dir, uGalNorth), -1.0, 1.0));
  float coreDot = 0.5 + 0.5 * dot(dir, uGalCenter);
  float bulge = pow(coreDot, 2.3);

  float n1 = fbm(dir * 3.8);
  float n2 = fbm(dir * 9.5 + vec3(4.1, -2.7, 6.3));
  float n3 = noise3(dir * 26.0 - vec3(1.9, 5.4, -3.2));

  float wideBand = exp(-pow(lat / (0.25 + 0.06 * bulge), 2.0));
  float innerBand = exp(-pow(lat / (0.095 + 0.055 * bulge), 2.0)) * (0.55 + 0.90 * bulge);

  float riftOffset = (n1 - 0.5) * 0.055;
  float riftProfile = exp(-pow((lat - riftOffset) / 0.029, 2.0));
  float riftDensity = smoothstep(0.32, 0.72, n2) * (0.45 + 0.55 * coreDot);
  float dustCut = 1.0 - 0.76 * riftProfile * riftDensity;

  float cloudDetail = 0.56 + 0.52 * n2 + 0.24 * n3;
  float bandStrength = (wideBand * 0.52 + innerBand * 0.85) * cloudDetail * dustCut;

  vec3 outerDust = vec3(0.028, 0.044, 0.075);
  vec3 coreDust = vec3(0.092, 0.074, 0.058);
  vec3 color = mix(outerDust, coreDust, clamp(bulge * 0.85 + innerBand * 0.35, 0.0, 1.0))
    * bandStrength * pow(uDarkness, 1.35);

  if (dot(color, vec3(1.0)) < 0.0005) discard;
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
