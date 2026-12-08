export const moonVertex = `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 terrain;
varying vec3 worldNormal;
void main() {
  vUv = uv;
  terrain = normal;
  worldNormal = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

export const moonFragment = `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSun;
uniform sampler2D uMoonAlbedo;
uniform sampler2D uMoonBump;
uniform float uHasMoonAlbedo;
uniform float uHasMoonBump;
varying vec2 vUv;
varying vec3 terrain;
varying vec3 worldNormal;
float hash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1,0)), f.x),
             mix(hash(cell + vec2(0,1)), hash(cell + 1.0), f.x), f.y);
}
float craters(vec2 p) {
  vec2 id = floor(p);
  float size = 0.055 + 0.35 * pow(hash(id + 17.4), 2.0);
  vec2 center = 0.5 + (0.92 - 2.0 * size) * (vec2(hash(id), hash(id + 73.2)) - 0.5);
  vec2 d = fract(p) - center;
  float r = length(d) / size;
  float rim = exp(-48.0 * (r-1.0) * (r-1.0));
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
  return normalize(N - (east * dHx + north * dHy) * 7.8);
}
void main() {
  vec3 n = normalize(terrain);
  vec3 N = normalize(worldNormal);
  vec3 weights = pow(abs(n), vec3(6.0));
  weights /= dot(weights, vec3(1.0));
  vec2 moonUv = vec2(vUv.x + 0.5, vUv.y);
  vec3 field = n + 0.027 * sin(9.0*n.yzx + sin(14.0*n.zxy));
  float detail = 1.0 - smoothstep(0.04, 0.22, length(fwidth(n))*1400.0);
  float local = 1.0 - smoothstep(0.08, 0.45, length(fwidth(n))*85000.0);
  float closeCraters = detail * 0.26 * layer(field*1400.0, weights) + local * 0.22 * layer(n*85000.0, weights);
  vec3 surfaceColor;
  if (uHasMoonAlbedo > 0.5) {
    vec3 lroColor = texture2D(uMoonAlbedo, moonUv).rgb;
    surfaceColor = max(vec3(0.01), lroColor * (1.0 + closeCraters * 0.38));
    if (uHasMoonBump > 0.5) N = perturbMoonNormal(N, moonUv);
  } else {
    float roughness = noise(n.xz*7.3 + n.y*1.3) + 0.38*noise(n.xy*24.0);
    float maria = sin(5.0*n.x + 2.2*sin(n.z*6.0)) * cos(5.0*n.y - n.z*3.0);
    float highland = smoothstep(-0.42, 0.18, maria + 1.2*(roughness - 0.7));
    float albedo = 0.23 + 0.13*highland + 0.06*roughness;
    albedo += (0.46 + 0.54 * highland) * (layer(field*13.0, weights) + 0.72*layer(field*41.0 + 2.3, weights));
    float midDetail = 1.0 - smoothstep(0.15, 0.6, length(fwidth(n))*540.0);
    albedo += midDetail * 0.38 * layer(field*540.0, weights) + local * 0.24 * layer(n*85000.0, weights);
    surfaceColor = vec3(1.0, 0.98, 0.945) * albedo;
  }
  float sunlight = dot(N, normalize(uSun));
  float light = 0.025 + smoothstep(-0.007, 0.019, sunlight) * sqrt(max(0.0, sunlight));
  gl_FragColor = vec4(surfaceColor * light, 1.0);
  #include <logdepthbuf_fragment>
  #include <colorspace_fragment>
}`;
