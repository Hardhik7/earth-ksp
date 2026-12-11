import { DataTexture, DoubleSide, LinearFilter, Mesh, MeshBasicMaterial, RingGeometry, ShaderMaterial, Vector3 } from 'three';

const inner = 1.24, outer = 2.35;

export function createMapRing(radius) {
  const ring = new Mesh(new RingGeometry(1.45, outer, 32),
    new MeshBasicMaterial({ color: 0xd5bd96, side: DoubleSide, transparent: true, opacity: 0.7, depthWrite: false }));
  ring.scale.setScalar(radius);
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

// A one-dimensional optical-density profile, sampled in units of the cloud radius.
export function createSaturnRings(radius) {
  const width = 512;
  const rgba = new Uint8Array(4 * width);
  for (let i = 0; i < width; i++) {
    const r = inner + (outer - inner) * (i + 0.5) / width;
    const ripple = 0.07 * Math.sin(170 * r) + 0.045 * Math.sin(490 * r);
    const density = r < 1.57 ? 0.3 : r < 2.02 ? 0.9 : r < 2.10 ? 0.045 : 0.68;
    const shade = 0.64 + 0.32 * density + ripple;
    rgba.set([245 * shade, 221 * shade, 181 * shade, 255 * density * (1 + ripple)], 4 * i);
  }
  const map = new DataTexture(rgba, width, 1);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  const geometry = new RingGeometry(inner, outer, 192);
  geometry.rotateX(-Math.PI / 2);
  const material = new ShaderMaterial({
    transparent: true, side: DoubleSide, depthWrite: false,
    uniforms: { bands: { value: map }, sunlight: { value: new Vector3() } },
    vertexShader: `varying vec3 p;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        p = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `varying vec3 p;
      uniform sampler2D bands;
      uniform vec3 sunlight;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec4 band = texture2D(bands, vec2((length(p) - 1.24) / 1.11, 0.5));
        float behind = max(0., -dot(p, sunlight));
        float shadow = smoothstep(.98, 1.03, length(p + behind * sunlight));
        gl_FragColor = vec4(band.rgb * mix(.22, .87, shadow), band.a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Saturn rings';
  mesh.scale.setScalar(radius);
  return { mesh, sunlight: material.uniforms.sunlight.value, dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    map.dispose();
  } };
}
