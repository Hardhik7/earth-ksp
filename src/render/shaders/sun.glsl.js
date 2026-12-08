export const SUN_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vToFragment;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vToFragment = worldPosition.xyz - cameraPosition;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;

  #include <logdepthbuf_vertex>
}
`;

export const SUN_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDir;
uniform vec3 uSunRight;
uniform vec3 uSunUp;
uniform vec3 uEarthLimbDir;
uniform float uVisibility;
uniform float uLimbFlash;
uniform float uLimbWarmth;
uniform float uDaylight;

varying vec3 vToFragment;

void main() {
  vec3 rd = normalize(vToFragment);
  vec3 sunDir = normalize(uSunDir);
  float cosTheta = dot(rd, sunDir);
  float sinTheta = length(cross(rd, sunDir));
  float theta = atan(sinTheta, cosTheta);

  float quadMask = 1.0 - smoothstep(0.28, 0.37, theta);
  if (quadMask <= 0.0005) discard;

  float discRadius = 0.0070;
  float rNorm = clamp(theta / discRadius, 0.0, 1.0);
  float mu = sqrt(max(0.0, 1.0 - rNorm * rNorm));
  float limbDark = mix(0.66, 1.0, pow(mu, 0.40));
  float discMask = 1.0 - smoothstep(0.0067, 0.0078, theta);

  vec3 dayPhotosphere = mix(vec3(1.0, 0.86, 0.58), vec3(1.0, 0.99, 0.96), limbDark);
  vec3 limbPhotosphere = mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.72, 0.30), limbDark);
  vec3 discColor = mix(dayPhotosphere, limbPhotosphere, uLimbWarmth) * (1.42 * limbDark + 0.14) * discMask;

  vec2 plane = vec2(dot(rd, uSunRight), dot(rd, uSunUp));
  float angle = atan(plane.y, plane.x);
  float rayA = pow(abs(cos(angle * 2.0 + 0.35)), 22.0);
  float rayB = pow(abs(cos(angle * 3.0 - 0.52)), 34.0);
  float glareRays = (rayA * 0.45 + rayB * 0.28) * exp(-theta / 0.082) * smoothstep(0.004, 0.015, theta);

  float coronaInner = exp(-theta / 0.014) * 0.72;
  float coronaOuter = exp(-theta / 0.055) * 0.28 + (0.00011 / (theta * theta + 0.00014));
  float spaceBoost = mix(1.0, 0.52, uDaylight);
  vec3 coronaTint = mix(vec3(1.0, 0.92, 0.78), vec3(1.0, 0.52, 0.16), uLimbWarmth * 0.85);
  vec3 coronaColor = coronaTint
    * (coronaInner + coronaOuter * spaceBoost + glareRays * (1.0 - 0.50 * uDaylight))
    * uVisibility;

  vec3 bloom = vec3(0.0);
  if (uLimbFlash > 0.001) {
    vec2 limbAxis = vec2(dot(uEarthLimbDir, uSunRight), dot(uEarthLimbDir, uSunUp));
    float axisLen = length(limbAxis);
    vec2 radialDir = axisLen > 0.001 ? limbAxis / axisLen : vec2(0.0, 1.0);
    vec2 tangentDir = vec2(-radialDir.y, radialDir.x);
    float alongLimb = abs(dot(plane, tangentDir));
    float acrossLimb = abs(dot(plane, radialDir));
    float stretchedTheta = length(vec2(alongLimb * 0.56, acrossLimb * 1.15));
    float flashCore = exp(-stretchedTheta / 0.026) * 1.05;
    float flashHalo = exp(-stretchedTheta / 0.092) * 0.46;
    vec3 flashTint = mix(vec3(1.0, 0.34, 0.06), vec3(1.0, 0.72, 0.28), exp(-theta / 0.028));
    bloom = flashTint * (flashCore + flashHalo) * uLimbFlash;
  }

  vec3 glow = coronaColor + bloom;
  glow = glow / (vec3(1.0) + glow * 0.45);
  vec3 finalColor = (discColor + glow) * quadMask;
  if (dot(finalColor, vec3(1.0)) < 0.001) discard;

  gl_FragColor = vec4(finalColor, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
