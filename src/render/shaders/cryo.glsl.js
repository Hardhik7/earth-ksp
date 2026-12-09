export const CRYO_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float particleOpacity;
varying float vOpacity;

#ifdef CRYO_MIST
  varying vec2 vUv;
#else
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
#endif

void main() {
  mat4 instanceWorld = modelMatrix * instanceMatrix;
  vec4 worldPosition = instanceWorld * vec4(position, 1.0);
  vOpacity = particleOpacity;
  #ifdef CRYO_MIST
    vUv = uv;
  #else
    vNormal = mat3(instanceWorld) * normal;
    vWorldPosition = worldPosition.xyz;
  #endif
  gl_Position = projectionMatrix * viewMatrix * worldPosition;

  #include <logdepthbuf_vertex>
}
`;

export const CRYO_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

varying float vOpacity;

#ifdef CRYO_MIST
  uniform sampler2D uMistMap;
  varying vec2 vUv;
#else
  uniform vec3 uSunDirection;
  uniform vec3 uRocketUp;
  uniform vec3 uNozzlePosition;
  uniform float uThrottle;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;

  vec3 safeUnit(vec3 v) {
    return v * inversesqrt(max(0.00000001, dot(v, v)));
  }
#endif

void main() {
  #ifdef CRYO_MIST
    float alpha = texture2D(uMistMap, vUv).a * vOpacity;
    vec3 frost = mix(vec3(0.64, 0.75, 0.81), vec3(0.96, 0.98, 1.0), vUv.y);
  #else
    vec3 face = safeUnit(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 light = safeUnit(uSunDirection);
    vec3 eye = safeUnit(cameraPosition - vWorldPosition);
    float diffuse = smoothstep(-0.30, 0.83, dot(face, light));
    float glint = pow(max(0.0001, dot(face, safeUnit(light + eye))), 24.0);
    vec3 frost = mix(vec3(0.32, 0.48, 0.61), vec3(1.0, 1.0, 0.96), diffuse) + 0.45 * glint;

    vec3 fromNozzle = vWorldPosition - uNozzlePosition;
    float hAboveNozzle = dot(fromNozzle, uRocketUp);
    float radius = length(fromNozzle - uRocketUp * hAboveNozzle);
    float underglow = smoothstep(-4.0, -0.4, hAboveNozzle)
      * (1.0 - smoothstep(1.0, 12.0, hAboveNozzle))
      * (1.0 - smoothstep(3.0, 13.0, radius)) * uThrottle;
    float facingGlow = 0.48 + 0.52 * max(0.0, dot(face, safeUnit(-fromNozzle)));
    frost = mix(frost, vec3(1.0, 0.36, 0.045), underglow * facingGlow * 0.65);
    frost += vec3(1.0, 0.54, 0.13) * underglow * facingGlow * 0.55;
    float alpha = vOpacity;
  #endif

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(frost, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <logdepthbuf_fragment>
}
`;
