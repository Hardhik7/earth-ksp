export const SURFACE_VERT = `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vLocalNormal;
varying vec3 vPoleAxis;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = uv;
  vLocalNormal = normalize(normal);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vPoleAxis = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const SURFACE_FRAG = `
uniform sampler2D albedo;
uniform sampler2D uNormalRough;
uniform vec3 sunlight;
uniform vec3 uCameraRel;
uniform float uRadius;
uniform float uCamAltitude;
uniform float uBumpStrength;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vLocalNormal;
varying vec3 vPoleAxis;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(sunlight);
  vec3 V = normalize(uCameraRel - N * uRadius);
  vec3 poleAxis = normalize(vPoleAxis);
  vec3 tRaw = cross(poleAxis, N);
  vec3 T = length(tRaw) > 1e-4 ? normalize(tRaw) : vec3(1.0, 0.0, 0.0);
  vec3 B = cross(N, T);

  float poleTaper = 1.0 - smoothstep(0.78, 0.96, abs(normalize(vLocalNormal).y));
  float bump = uBumpStrength * poleTaper;

  vec4 nr = texture2D(uNormalRough, vUv);
  vec3 tn = normalize(vec3((nr.xy * 2.0 - 1.0) * bump, max(0.2, nr.z)));
  vec3 bN = normalize(T * tn.x + B * tn.y + N * tn.z);
  float rough = mix(0.72, 0.96, nr.a);

  float geomSun = dot(N, L);
  float bumpSun = max(dot(bN, L), 0.0);
  float termMask = smoothstep(-0.08, 0.16, geomSun);
  float nDotV = max(dot(bN, V), 0.0);
  float diff = pow(bumpSun, 0.88) * termMask * (0.88 + 0.12 * nDotV);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(bN, H), 0.0), mix(18.0, 6.0, rough)) * (1.0 - rough) * 0.2 * termMask;
  vec3 baseCol = texture2D(albedo, vUv).rgb;
  vec3 lit = baseCol * (diff * 1.18 + 0.018 * smoothstep(-0.18, 0.35, geomSun)) + vec3(1.0, 0.84, 0.72) * spec;

  float limb = pow(1.0 - max(dot(N, V), 0.0), 2.7);
  float dayFade = smoothstep(-0.14, 0.28, geomSun);
  float twilight = exp(-pow((geomSun + 0.02) / 0.14, 2.0));
  vec3 dustTint = vec3(0.78, 0.43, 0.27);
  vec3 twilTint = vec3(0.42, 0.56, 0.72);
  float lowAlt = smoothstep(45000.0, 3000.0, uCamAltitude);
  float haze = clamp(limb * (0.32 + 0.28 * lowAlt) * dayFade + limb * twilight * 0.22, 0.0, 0.72);
  vec3 hazeCol = mix(dustTint, twilTint, twilight * 0.58 * (1.0 - 0.55 * dayFade));
  gl_FragColor = vec4(mix(lit, hazeCol * (0.32 + 0.68 * dayFade), haze), 1.0);
  #include <colorspace_fragment>
}`;

export const ATMO_VERT = `
uniform float uOuterScale;
varying vec3 vShellPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vShellPos = position * uOuterScale;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

export const ATMO_FRAG = `
uniform vec3 uSunlight;
uniform vec3 uCameraRel;
uniform float uRadius;
uniform float uOuterScale;
uniform float uCamAltitude;
varying vec3 vShellPos;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 ro = uCameraRel;
  vec3 rd = normalize(vShellPos - ro);
  vec3 L = normalize(uSunlight);
  float rAtmo = uRadius * uOuterScale;
  float b = dot(ro, rd);
  float disc = b * b - (dot(ro, ro) - rAtmo * rAtmo);
  if (disc < 0.0) discard;

  float s = sqrt(disc);
  float tStart = max(0.0, -b - s);
  float tEnd = max(0.0, -b + s);
  float tLen = max(0.0, tEnd - tStart);
  float cosT = dot(rd, L);
  float g = 0.62;
  float mieP = (1.0 - g * g) / pow(max(0.16, 1.0 + g * g - 2.0 * g * cosT), 1.5);

  vec3 scatter = vec3(0.0);
  float stepLen = tLen / 6.0;
  float ds = stepLen / 115000.0;
  for (int i = 0; i < 6; i++) {
    vec3 p = ro + rd * (tStart + (float(i) + 0.5) * stepLen);
    float alt = max(0.0, length(p) - uRadius);
    float rhoDust = exp(-alt / 14500.0);
    float rhoRay = exp(-alt / 11000.0);
    float sunDot = dot(normalize(p), L);
    float day = smoothstep(-0.15, 0.22, sunDot);
    float twil = exp(-pow((sunDot + 0.03) / 0.13, 2.0));
    vec3 warm = vec3(0.86, 0.45, 0.26) * rhoDust * day * (0.76 + 0.26 * min(mieP, 3.0));
    vec3 blue = vec3(0.45, 0.62, 0.82) * (rhoRay * 0.65 + rhoDust * 0.45) * twil * (0.75 + 0.45 * smoothstep(-0.1, 1.0, cosT));
    scatter += (warm + blue) * ds;
  }

  vec3 orbCol = 1.0 - exp(-scatter * 1.48);
  float orbAlpha = clamp(max(orbCol.r, max(orbCol.g, orbCol.b)) * 1.38, 0.0, 0.94);

  float lowAlt = smoothstep(40000.0, 2000.0, uCamAltitude);
  vec3 zen = normalize(ro);
  float camSun = dot(zen, L);
  float horz = pow(1.0 - clamp(dot(rd, zen), 0.0, 1.0), 1.55);
  float skyDay = smoothstep(-0.08, 0.22, camSun);
  float skyTwil = exp(-pow((camSun + 0.01) / 0.12, 2.0));
  float sunHalo = pow(max(0.0, cosT), 6.0);
  vec3 domeDay = mix(vec3(0.55, 0.27, 0.19), vec3(0.88, 0.50, 0.34), horz);
  vec3 domeTwil = mix(vec3(0.22, 0.27, 0.37), vec3(0.50, 0.67, 0.86), 0.45 * horz + 0.55 * sunHalo);
  vec3 skyCol = domeDay * skyDay + domeTwil * skyTwil * (0.85 - 0.35 * skyDay);
  float skyAlpha = lowAlt * clamp((0.76 + 0.22 * horz) * skyDay + (0.46 + 0.32 * horz) * skyTwil, 0.0, 0.96);

  vec3 col = mix(orbCol, skyCol, lowAlt * 0.72);
  float alpha = clamp(max(orbAlpha, skyAlpha), 0.0, 0.96);
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}`;
