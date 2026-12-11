import {
  DataTexture, DoubleSide, LinearFilter, Mesh, MeshBasicMaterial,
  RGBAFormat, RingGeometry, ShaderMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';

const INNER_R = 1.24;
const OUTER_R = 2.35;
const SPAN = OUTER_R - INNER_R;

const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function createMapRing(radius) {
  const ring = new Mesh(
    new RingGeometry(1.45, OUTER_R, 32),
    new MeshBasicMaterial({
      color: 0xd5bd96, side: DoubleSide, transparent: true, opacity: 0.7, depthWrite: false,
    }),
  );
  ring.scale.setScalar(radius);
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

function createRingProfileTexture(width = 1024) {
  const rgba = new Uint8Array(4 * width);
  for (let i = 0; i < width; i++) {
    const r = INNER_R + SPAN * (i + 0.5) / width;
    const fine = 0.055 * Math.sin(175 * r) + 0.035 * Math.cos(390 * r + 0.7) + 0.02 * Math.sin(760 * r);

    // Zone masks aligned with saturnVisual.js ring-shadow profile
    const cMask = smoothstep(1.24, 1.275, r) * (1 - smoothstep(1.520, 1.530, r));
    const bMask = smoothstep(1.520, 1.530, r) * (1 - smoothstep(1.950, 1.960, r));
    const casMask = smoothstep(1.950, 1.960, r) * (1 - smoothstep(2.025, 2.035, r));
    const aMask = smoothstep(2.025, 2.035, r) * (1 - smoothstep(2.308, 2.320, r));
    const encke = 1 - 0.94 * (smoothstep(2.219, 2.223, r) * (1 - smoothstep(2.237, 2.241, r)));
    const keeler = 1 - 0.65 * Math.exp(-Math.pow((r - 2.302) / 0.0025, 2));
    const huygens = Math.exp(-Math.pow((r - 1.965) / 0.0045, 2)) * 0.16;
    const fMask = Math.exp(-Math.pow((r - 2.340) / 0.004, 2));

    const cDens = cMask * (0.10 + 0.13 * Math.min(1, Math.max(0, (r - 1.24) / 0.285)) + 0.03 * Math.sin(240 * r));
    const bDens = bMask * Math.min(0.96, Math.max(0.62, 0.80 + 0.13 * Math.sin((r - 1.525) * 42) + 0.06 * Math.cos((r - 1.525) * 115) + fine));
    const casDens = casMask * (0.028 + huygens);
    const aDens = aMask * Math.min(0.68, Math.max(0.42, 0.55 + 0.06 * Math.sin((r - 2.03) * 65) + fine * 0.7)) * encke * keeler;
    const fDens = fMask * 0.24;
    const density = Math.min(0.96, Math.max(0, cDens + bDens + casDens + aDens + fDens));

    // Warm icy cream / ivory / ochre / smoky-taupe color variation per zone
    const warmth = 0.5 + 0.5 * Math.sin((r - 1.5) * 28);
    const cr = 148 * cMask + (236 + 10 * warmth) * bMask + 150 * casMask + (214 + 8 * warmth) * aMask + 230 * fMask;
    const cg = 138 * cMask + (220 + 6 * warmth) * bMask + 142 * casMask + (201 + 5 * warmth) * aMask + 216 * fMask;
    const cb = 126 * cMask + (188 - 6 * warmth) * bMask + 128 * casMask + (179 - 4 * warmth) * aMask + 190 * fMask;
    const shade = 0.86 + 0.14 * density + fine * 0.6;

    const o = 4 * i;
    rgba[o] = Math.min(255, Math.max(0, Math.round(cr * shade)));
    rgba[o + 1] = Math.min(255, Math.max(0, Math.round(cg * shade)));
    rgba[o + 2] = Math.min(255, Math.max(0, Math.round(cb * shade)));
    rgba[o + 3] = Math.min(255, Math.max(0, Math.round(255 * density)));
  }
  const map = new DataTexture(rgba, width, 1, RGBAFormat);
  map.colorSpace = SRGBColorSpace;
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

const RING_VERT = `
varying vec3 vRingPos;
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vRingPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const RING_FRAG = `
uniform sampler2D bands;
uniform vec3 sunlight;
uniform float uCamDistR;
uniform float uDetailLevel;
varying vec3 vRingPos;
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_fragment>

void main() {
  #include <logdepthbuf_fragment>
  vec3 p = vRingPos;
  float r = length(p.xz);
  float u = clamp((r - 1.24) / 1.11, 0.0, 1.0);
  vec4 band = texture2D(bands, vec2(u, 0.5));
  float alpha = band.a;
  vec3 albedo = band.rgb;

  // Fine concentric analytic ringlets (medium/default, anti-aliased with distance)
  if (uDetailLevel > 0.25) {
    float nearFade = smoothstep(14.0, 1.8, uCamDistR) * uDetailLevel;
    float ringlets = 0.055 * sin(r * 620.0) + 0.035 * cos(r * 1380.0 + 1.3);
    float zoneWeight = smoothstep(1.27, 1.55, r) * (1.0 - smoothstep(2.31, 2.33, r));
    albedo *= 1.0 + ringlets * nearFade * (0.4 + 0.6 * zoneWeight);
    alpha = clamp(alpha * (1.0 + ringlets * 0.75 * nearFade * zoneWeight), 0.0, 0.97);
  }

  vec3 L = normalize(sunlight);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Real planet-cast cylindrical umbra + curved penumbra across [0.992 R, 1.008 R]
  float proj = dot(p, L);
  float shadow = 1.0;
  if (proj < 0.0) {
    float dPerp = length(p - proj * L);
    shadow = smoothstep(0.992, 1.008, dPerp);
  }

  // Forward/backlit Mie scattering + subtle Seeliger opposition surge
  float backlit = 0.0;
  float oppSurge = 0.0;
  if (uDetailLevel > 0.25) {
    float cosFwd = max(dot(V, -L), 0.0);
    float mie = pow(cosFwd, 5.0) * 0.36 + pow(cosFwd, 16.0) * 0.30;
    backlit = mie * mix(1.0, 0.42, alpha) * uDetailLevel;
    oppSurge = pow(max(dot(V, L), 0.0), 6.0) * 0.11 * uDetailLevel;
  }

  // Gentle unlit-face transmission shading when Sun is appreciably out of ring plane
  float sameSide = smoothstep(-0.08, 0.08, V.y * L.y);
  float sideFactor = mix(1.0, mix(0.72, 1.0, sameSide), smoothstep(0.02, 0.15, abs(L.y)));

  // Faint warm planetshine bounce so shadowed rings remain subtly visible close up
  float planetshine = 0.038 + 0.058 / max(r * r, 1.0);
  vec3 shadowedColor = albedo * vec3(0.88, 0.79, 0.64) * planetshine;
  vec3 litColor = albedo * (0.94 + oppSurge + backlit) * sideFactor;
  vec3 penumbraGlow = vec3(0.28, 0.15, 0.05) * shadow * (1.0 - shadow) * uDetailLevel;

  vec3 finalColor = mix(shadowedColor, litColor, shadow) + penumbraGlow;
  gl_FragColor = vec4(finalColor, alpha);
  #include <colorspace_fragment>
}
`;

export function createSaturnRings(radius, quality = presets.default) {
  const tier = getPlanetTier(quality);
  const map = createRingProfileTexture(1024);
  const geometry = new RingGeometry(INNER_R, OUTER_R, 192);
  geometry.rotateX(-Math.PI / 2);

  const detailFor = t => (t.atmosphereRim === false ? 0.0 : t.simplePlanetMaterial ? 0.5 : 1.0);
  const material = new ShaderMaterial({
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
    uniforms: {
      bands: { value: map },
      sunlight: { value: new Vector3(1, 0, 0) },
      uCamDistR: { value: 6.0 },
      uDetailLevel: { value: detailFor(tier) },
    },
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'Saturn rings';
  mesh.scale.setScalar(radius);

  return {
    mesh,
    sunlight: material.uniforms.sunlight.value,
    update(relativeCamera, sunlight, nextQuality = presets.default) {
      const nextTier = getPlanetTier(nextQuality);
      material.uniforms.sunlight.value.copy(sunlight);
      material.uniforms.uCamDistR.value = Math.hypot(
        relativeCamera.x, relativeCamera.y, relativeCamera.z,
      ) / radius;
      material.uniforms.uDetailLevel.value = detailFor(nextTier);
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
