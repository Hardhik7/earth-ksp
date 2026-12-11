import {
  AdditiveBlending, BackSide, CanvasTexture, LinearMipmapLinearFilter, Mesh,
  RepeatWrapping, ShaderMaterial, SphereGeometry, SRGBColorSpace, Texture, Vector3,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { createFallbackTexture } from './planetaryTextures.js';

const OUTER_SCALE = 1.028;

const SURFACE_VERT = `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewNormal;
varying vec3 vMvPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 mvPos = viewMatrix * worldPos;
  vMvPos = mvPos.xyz;
  vViewNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}
`;

const SURFACE_FRAG = `
uniform sampler2D albedo;
uniform vec3 sunlight;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewNormal;
varying vec3 vMvPos;
#include <common>
#include <logdepthbuf_pars_fragment>

float evalRingDensity(float r, float soft) {
  float cMask = smoothstep(1.24 - soft, 1.275 + soft, r)
    * (1.0 - smoothstep(1.520 - soft, 1.530 + soft, r));
  float cDens = cMask * mix(0.10, 0.23, clamp((r - 1.24) / 0.285, 0.0, 1.0));

  float bMask = smoothstep(1.520 - soft, 1.530 + soft, r)
    * (1.0 - smoothstep(1.950 - soft, 1.960 + soft, r));
  float bBand = 0.80 + 0.13 * sin((r - 1.525) * 42.0) + 0.06 * cos((r - 1.525) * 115.0);
  float bDens = bMask * clamp(bBand, 0.65, 0.95);

  float cassiniMask = smoothstep(1.950, 1.960, r) * (1.0 - smoothstep(2.025, 2.035, r));
  float cassiniDens = cassiniMask * 0.03;

  float aMask = smoothstep(2.025 - soft, 2.035 + soft, r)
    * (1.0 - smoothstep(2.308 - soft, 2.320 + soft, r));
  float encke = 1.0 - 0.92 * (smoothstep(2.219 - soft, 2.223 + soft, r)
    * (1.0 - smoothstep(2.237 - soft, 2.241 + soft, r)));
  float aBand = 0.56 + 0.06 * sin((r - 2.03) * 65.0);
  float aDens = aMask * aBand * encke;

  float fDens = exp(-pow((r - 2.340) / (0.004 + soft * 0.5), 2.0)) * 0.22;
  return clamp(cDens + bDens + cassiniDens + aDens + fDens, 0.0, 0.96);
}

float ringShadowFactor(vec3 unitP, vec3 L) {
  float ly = L.y;
  float inclFade = smoothstep(0.0005, 0.004, abs(ly));
  if (inclFade <= 0.0) return 0.0;
  float t = -unitP.y / ly;
  if (t <= 0.0) return 0.0;
  vec3 hit = unitP + t * L;
  float r = length(hit.xz);
  if (r < 1.23 || r > 2.36) return 0.0;
  float soft = 0.003 + 0.0012 * min(t, 4.0);
  float density = evalRingDensity(r, soft);
  float slant = mix(1.0, 1.30, 1.0 - smoothstep(0.03, 0.28, abs(ly)));
  return clamp(density * slant * inclFade, 0.0, 0.92);
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(sunlight);
  vec3 Nv = normalize(vViewNormal);
  vec3 Vv = normalize(-vMvPos);

  float NdotL = dot(N, L);
  float NdotV = clamp(dot(Nv, Vv), 0.0, 1.0);
  vec3 base = texture2D(albedo, vUv).rgb;

  // Real ring shadows cast on Saturn's cloud tops
  float ringShadow = NdotL > -0.10 ? ringShadowFactor(N, L) : 0.0;
  float directSun = 1.0 - ringShadow * 0.88;

  // Velvety gas-giant shading with gentle limb darkening & soft atmospheric terminator
  float posL = max(NdotL, 0.0);
  float diffuse = mix(posL, pow(posL, 0.78), 0.52);
  float limbDark = mix(0.64, 1.0, pow(NdotV, 0.34));
  float twilight = 0.038 * smoothstep(-0.16, 0.14, NdotL) * (1.0 - smoothstep(0.10, 0.45, NdotL));
  vec3 twilightTint = vec3(0.92, 0.72, 0.45);

  // Subtle warm butterscotch-gold atmospheric scatter along the sunlit limb
  float fresnel = pow(1.0 - NdotV, 3.2);
  float sunlitLimb = smoothstep(-0.18, 0.42, NdotL);
  vec3 limbGlow = vec3(0.95, 0.80, 0.54) * fresnel * sunlitLimb * (0.26 * mix(0.32, 1.0, directSun));

  // Subtle ambient floor + gentle ring-bounce fill inside shadowed bands
  float ambient = 0.009 + 0.016 * ringShadow * smoothstep(-0.05, 0.35, NdotL);
  vec3 color = base * (diffuse * limbDark * directSun + ambient)
    + base * twilightTint * twilight * mix(0.35, 1.0, directSun)
    + limbGlow;

  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

const ATMO_VERT = `
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const ATMO_FRAG = `
uniform vec3 uSunlight;
uniform vec3 uCameraRel;
uniform float uRadius;
uniform float uOuterScale;
varying vec3 vWorldPos;
#include <common>
#include <logdepthbuf_pars_fragment>

void main() {
  #include <logdepthbuf_fragment>
  vec3 o = uCameraRel / uRadius;
  vec3 d = normalize(vWorldPos - cameraPosition);
  vec3 L = normalize(uSunlight);

  float tClosest = -dot(o, d);
  vec3 pClosest = o + max(tClosest, 0.0) * d;
  float b = length(pClosest);
  float altNorm = clamp((b - 1.0) / (uOuterScale - 1.0), 0.0, 1.0);
  float radial = pow(1.0 - altNorm, 2.3);

  float tExit = length(vWorldPos - cameraPosition) / uRadius;
  float halfChord = sqrt(max(0.0, uOuterScale * uOuterScale - b * b));
  float tEnter = max(0.0, tClosest - halfChord);
  float pathLen = clamp((tExit - tEnter) / 0.42, 0.0, 1.35);

  vec3 nLimb = normalize(pClosest);
  float sunDot = dot(nLimb, L);
  float daySide = smoothstep(-0.20, 0.32, sunDot);
  float backScatter = pow(max(dot(d, L), 0.0), 4.0) * smoothstep(-0.34, 0.25, sunDot);

  vec3 tint = mix(vec3(0.96, 0.87, 0.68), vec3(1.0, 0.84, 0.56), clamp(backScatter * 1.4, 0.0, 1.0));
  float alpha = clamp(radial * pathLen * (0.46 * daySide + 0.40 * backScatter), 0.0, 0.68);
  gl_FragColor = vec4(tint * alpha, alpha);
  #include <colorspace_fragment>
}
`;

function createProceduralSaturnCanvas(width = 256) {
  const height = width >> 1;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let y = 0; y < height; y++) {
    const lat = (0.5 - (y + 0.5) / height) * Math.PI;
    const absLat = Math.abs(lat);
    const polar = Math.min(1, Math.max(0, (absLat - 1.12) / 0.42));
    const band = Math.sin(14 * lat) * 0.55 + Math.cos(29 * lat) * 0.28 + Math.sin(53 * lat) * 0.14;
    const eqBright = Math.exp(-lat * lat * 12) * 18;
    for (let x = 0; x < width; x++) {
      const lon = (x / width) * Math.PI * 2;
      const wisp = Math.sin(3 * lon + 11 * lat) * Math.cos(lat) * 4.5;
      const i = 4 * (y * width + x);
      const r = (218 + 16 * band + eqBright + wisp) * (1 - polar) + 156 * polar;
      const g = (196 + 15 * band + eqBright * 0.9 + wisp * 0.8) * (1 - polar) + 150 * polar;
      const b = (150 + 11 * band + eqBright * 0.7 + wisp * 0.6) * (1 - polar) + 132 * polar;
      d[i] = Math.min(255, Math.max(0, r));
      d[i + 1] = Math.min(255, Math.max(0, g));
      d[i + 2] = Math.min(255, Math.max(0, b));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function createSaturnVisual(radius, quality = presets.default) {
  const tier = getPlanetTier(quality);
  const aniso = Math.min(8, tier.anisotropy ?? 4);
  const hasDom = typeof document !== 'undefined';
  let albedoTex = hasDom
    ? Object.assign(new CanvasTexture(createProceduralSaturnCanvas(256)), {
        colorSpace: SRGBColorSpace, wrapS: RepeatWrapping, anisotropy: aniso,
      })
    : createFallbackTexture(219, 198, 152, 255, true);
  let disposed = false;
  let pendingImg = null;

  const material = new ShaderMaterial({
    uniforms: {
      albedo: { value: albedoTex },
      sunlight: { value: new Vector3(1, 0, 0) },
    },
    vertexShader: SURFACE_VERT,
    fragmentShader: SURFACE_FRAG,
  });

  const atmoGeo = new SphereGeometry(radius, 48, 32);
  const atmoMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: BackSide,
    blending: AdditiveBlending,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) },
      uCameraRel: { value: new Vector3(radius * 4, 0, 0) },
      uRadius: { value: radius },
      uOuterScale: { value: OUTER_SCALE },
    },
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
  });
  const atmosphere = new Mesh(atmoGeo, atmoMat);
  atmosphere.scale.setScalar(OUTER_SCALE);

  if (hasDom && typeof Image !== 'undefined') {
    const img = new Image();
    pendingImg = img;
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      pendingImg = null;
      if (disposed) return;
      const loaded = new Texture(img);
      loaded.colorSpace = SRGBColorSpace;
      loaded.wrapS = RepeatWrapping;
      loaded.minFilter = LinearMipmapLinearFilter;
      loaded.anisotropy = aniso;
      loaded.needsUpdate = true;
      const prev = albedoTex;
      albedoTex = loaded;
      material.uniforms.albedo.value = albedoTex;
      prev.dispose();
    };
    img.onerror = () => { pendingImg = null; };
    img.src = import.meta.env
      ? `${import.meta.env.BASE_URL}textures/planets/saturn_2k.jpg`
      : '/textures/planets/saturn_2k.jpg';
  }

  return {
    material,
    atmosphere,
    get albedo() { return albedoTex; },
    update(relativeCamera, sunlight, nextQuality = presets.default) {
      const nextTier = getPlanetTier(nextQuality);
      material.uniforms.sunlight.value.copy(sunlight);
      atmoMat.uniforms.uSunlight.value.copy(sunlight);
      atmoMat.uniforms.uCameraRel.value.set(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      atmosphere.visible = nextTier.atmosphereRim !== false;
    },
    dispose() {
      disposed = true;
      if (pendingImg) {
        pendingImg.onload = null;
        pendingImg.onerror = null;
        pendingImg = null;
      }
      albedoTex?.dispose();
      material.dispose();
      atmoMat.dispose();
      atmoGeo.dispose();
    },
  };
}
