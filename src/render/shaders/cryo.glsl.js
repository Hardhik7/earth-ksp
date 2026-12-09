export const CRYO_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float particleOpacity;
uniform vec3 uSunDirection;
uniform vec3 uRocketUp;
uniform vec3 uNozzlePosition;
uniform float uThrottle;

varying float vOpacity;
varying vec2 vUv;
varying vec3 vFrost;

void main() {
  vOpacity = particleOpacity;
  vUv = uv;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 fromNozzle = world.xyz - uNozzlePosition;
  float hAboveNozzle = dot(fromNozzle, uRocketUp);
  float radial = length(fromNozzle - hAboveNozzle * uRocketUp);
  float glow = uThrottle * (1.0 - smoothstep(2.0, 12.0, hAboveNozzle))
    * smoothstep(-17.0, -4.0, hAboveNozzle) * (1.0 - smoothstep(3.5, 18.0, radial));

  #ifdef CRYO_MIST
    float sunlight = max(0.0, dot(uRocketUp, uSunDirection));
    vFrost = vec3(0.68, 0.79, 0.91) + sunlight * vec3(0.27, 0.25, 0.19);
  #else
    vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    float sunlight = abs(dot(n, uSunDirection));
    vec3 viewDir = normalize(cameraPosition - world.xyz);
    float glint = pow(abs(dot(reflect(-uSunDirection, n), viewDir)), 24.0);
    vFrost = mix(vec3(0.52, 0.72, 0.92), vec3(1.0), sunlight) + glint * 0.8;
  #endif
  vFrost += glow * vec3(1.3, 0.49, 0.06);
  gl_Position = projectionMatrix * viewMatrix * world;

  #include <logdepthbuf_vertex>
}
`;

export const CRYO_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

varying float vOpacity;
varying vec2 vUv;
varying vec3 vFrost;

float lobe(vec2 p) {
  return pow(max(0.0, 1.0 - dot(p, p)), 2.0);
}

void main() {
  float alpha = vOpacity;
  #ifdef CRYO_MIST
    vec2 p = vUv * 2.0 - 1.0;
    float cloud = 0.67 * lobe(p * 1.24)
      + 0.43 * lobe((p - vec2(0.28, -0.17)) * 1.65)
      + 0.40 * lobe((p + vec2(0.25, -0.31)) * 1.65);
    alpha *= cloud * (1.0 - smoothstep(0.68, 1.0, length(p)));
  #endif
  gl_FragColor = vec4(vFrost, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
