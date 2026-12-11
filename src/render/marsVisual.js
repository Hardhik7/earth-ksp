import {
  BackSide, CanvasTexture, DataTexture, LinearMipmapLinearFilter, LinearFilter,
  Mesh, NormalBlending, RepeatWrapping, RGBAFormat, ShaderMaterial,
  SphereGeometry, SRGBColorSpace, Texture, Vector3,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { createFallbackTexture } from './planetaryTextures.js';
import { ATMO_FRAG, ATMO_VERT, SURFACE_FRAG, SURFACE_VERT } from './shaders/marsShaders.js';

const OUTER_SCALE = 1.035;

function createProceduralMarsCanvas(width = 256) {
  const height = width >> 1;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let y = 0; y < height; y++) {
    const lat = (0.5 - y / height) * Math.PI;
    for (let x = 0; x < width; x++) {
      const lon = (x / width) * Math.PI * 2;
      const folds = Math.sin(3 * lon + 4 * lat) + 0.45 * Math.cos(11 * lon - 9 * lat);
      const grain = Math.sin(23 * lon + folds * 6) * Math.sin(27 * lat + folds);
      const basin = Math.sin(7 * lat + folds * 2);
      const cap = Math.min(1, Math.max(0, (Math.abs(lat) - 1.28 + folds * 0.03) * 12));
      const i = 4 * (y * width + x);
      d[i] = Math.min(255, Math.max(0, (172 + 24 * basin + 10 * grain) * (1 - cap) + 232 * cap));
      d[i + 1] = Math.min(255, Math.max(0, (92 + 16 * basin + 7 * grain) * (1 - cap) + 225 * cap));
      d[i + 2] = Math.min(255, Math.max(0, (56 + 10 * basin + 5 * grain) * (1 - cap) + 220 * cap));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function synthesizeNormalRoughness(source, width = 512) {
  if (typeof document === 'undefined' || !source) {
    const tex = new DataTexture(new Uint8Array([128, 128, 255, 224]), 1, 1, RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const height = width >> 1;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);
  const src = ctx.getImageData(0, 0, width, height).data;
  const lumMap = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    lumMap[i] = (0.52 * src[p] + 0.34 * src[p + 1] + 0.14 * src[p + 2]) / 255;
  }
  const blurH = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) sum += lumMap[row + ((x + k + width) % width)];
      blurH[row + x] = sum * 0.2;
    }
  }
  const hMap = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const lat = (0.5 - (y + 0.5) / height) * Math.PI;
    for (let x = 0; x < width; x++) {
      let blurLum = 0;
      for (let k = -2; k <= 2; k++) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        blurLum += blurH[sy * width + x];
      }
      blurLum *= 0.2;
      const idx = y * width + x;
      const lon = (x / width) * Math.PI * 2;
      const micro = 0.025 * Math.sin(37 * lon + 19 * lat) * Math.cos(43 * lat - 29 * lon);
      hMap[idx] = (lumMap[idx] - blurLum) + micro;
    }
  }
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    const cosLat = Math.max(0.18, Math.sin(Math.PI * (y + 0.5) / height));
    const absLatDeg = Math.abs(90 - (180 * (y + 0.5)) / height);
    const t = Math.min(1, Math.max(0, (72 - absLatDeg) / 12));
    const poleFade = t * t * (3 - 2 * t);
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const dx = ((hMap[y * width + xp] - hMap[y * width + xm]) / cosLat) * 1.15 * poleFade;
      const dy = (hMap[ym * width + x] - hMap[yp * width + x]) * 1.15 * poleFade;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = y * width + x;
      const o = idx * 4;
      out[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      out[o + 3] = Math.round(Math.min(1, Math.max(0.2, 0.55 + 0.45 * (0.4 * lumMap[idx] + hMap[idx]))) * 255);
    }
  }
  const tex = new DataTexture(out, width, height, RGBAFormat);
  tex.wrapS = RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createMarsVisual(radius, quality = presets.default) {
  const tier = getPlanetTier(quality);
  const aniso = Math.min(8, tier.anisotropy ?? 4);
  const hasDom = typeof document !== 'undefined';
  const fallbackCanvas = hasDom ? createProceduralMarsCanvas(256) : null;
  let albedoTex = hasDom
    ? Object.assign(new CanvasTexture(fallbackCanvas), { colorSpace: SRGBColorSpace, wrapS: RepeatWrapping, anisotropy: aniso })
    : createFallbackTexture(172, 92, 56, 255, true);
  let normalTex = synthesizeNormalRoughness(fallbackCanvas, 256);
  let disposed = false;
  let pendingImg = null;

  const material = new ShaderMaterial({
    uniforms: {
      albedo: { value: albedoTex },
      uNormalRough: { value: normalTex },
      sunlight: { value: new Vector3(1, 0, 0) },
      uCameraRel: { value: new Vector3(radius * 3, 0, 0) },
      uRadius: { value: radius },
      uCamAltitude: { value: radius * 2 },
      uBumpStrength: { value: 1.0 },
    },
    vertexShader: SURFACE_VERT,
    fragmentShader: SURFACE_FRAG,
  });

  const atmoGeo = new SphereGeometry(radius, 48, 32);
  const atmoMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: BackSide,
    blending: NormalBlending,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) },
      uCameraRel: { value: new Vector3(radius * 3, 0, 0) },
      uRadius: { value: radius },
      uOuterScale: { value: OUTER_SCALE },
      uCamAltitude: { value: radius * 2 },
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
      loaded.anisotropy = Math.min(8, tier.anisotropy ?? 4);
      loaded.needsUpdate = true;
      const nextNormal = synthesizeNormalRoughness(img, 512);
      const prevAlbedo = albedoTex;
      const prevNormal = normalTex;
      albedoTex = loaded;
      normalTex = nextNormal;
      material.uniforms.albedo.value = albedoTex;
      material.uniforms.uNormalRough.value = normalTex;
      prevAlbedo.dispose();
      prevNormal.dispose();
    };
    img.onerror = () => { pendingImg = null; };
    img.src = import.meta.env
      ? `${import.meta.env.BASE_URL}textures/planets/mars_2k.jpg`
      : '/textures/planets/mars_2k.jpg';
  }

  return {
    material,
    atmosphere,
    get albedo() { return albedoTex; },
    update(relativeCamera, sunlight, nextQuality = presets.default) {
      const nextTier = getPlanetTier(nextQuality);
      const camDist = Math.hypot(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      const alt = Math.max(0, camDist - radius);
      material.uniforms.sunlight.value.copy(sunlight);
      material.uniforms.uCameraRel.value.set(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      material.uniforms.uCamAltitude.value = alt;
      material.uniforms.uBumpStrength.value = nextTier.simplePlanetMaterial ? 0.0 : (nextTier.planetTextureWidth <= 512 ? 0.78 : 1.0);
      atmoMat.uniforms.uSunlight.value.copy(sunlight);
      atmoMat.uniforms.uCameraRel.value.set(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      atmoMat.uniforms.uCamAltitude.value = alt;
      atmosphere.visible = nextTier.atmosphereRim !== false && !nextTier.simplePlanetMaterial;
    },
    dispose() {
      disposed = true;
      if (pendingImg) {
        pendingImg.onload = null;
        pendingImg.onerror = null;
        pendingImg = null;
      }
      albedoTex?.dispose();
      normalTex?.dispose();
      material.dispose();
      atmoMat.dispose();
      atmoGeo.dispose();
    },
  };
}
