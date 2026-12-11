import { ShaderMaterial, Vector3 } from 'three';

// View-space normals include the surface patch rotation. Supply each planet's
// own solar direction so a craft in eclipse cannot darken the other planets.
export function planetDiffuse() {
  return new ShaderMaterial({
    uniforms: { albedo: { value: null }, sunlight: { value: new Vector3() } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 texCoord;
      varying vec3 viewNormal;
      void main() {
        texCoord = uv;
        viewNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D albedo;
      uniform vec3 sunlight;
      varying vec2 texCoord;
      varying vec3 viewNormal;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 lightDir = mat3(viewMatrix) * sunlight;
        float diffuse = max(0., dot(normalize(viewNormal), lightDir));
        gl_FragColor = vec4(texture2D(albedo, texCoord).rgb * (.07 + 1.15 * diffuse), 1.);
        #include <colorspace_fragment>
      }`,
  });
}
