import {
  AdditiveBlending, BackSide, CanvasTexture, DoubleSide, LinearMipmapLinearFilter, Mesh,
  RepeatWrapping, RingGeometry, ShaderMaterial, SphereGeometry, SRGBColorSpace, Texture,
  Vector3, Vector4,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { createFallbackTexture } from './planetaryTextures.js';
import {
  ATMO_FRAG, ATMO_VERT, CLOUDY_PLANETS, RING_FRAG, RING_VERT, SURFACE_FRAG, SURFACE_VERT,
} from './shaders/cloudyPlanetShaders.js';

export { CLOUDY_PLANETS };

function createProceduralCanvas(cfg, width = 256) {
  const height = width >> 1;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let y = 0; y < height; y++) {
    const lat = (0.5 - (y + 0.5) / height) * Math.PI;
    const polar = Math.min(1, Math.max(0, (Math.abs(lat) - 1.1) / 0.45));
    const stripe = Math.sin(cfg.freq * lat) * 0.6 + Math.cos(cfg.freq * 2.1 * lat) * 0.3;
    for (let x = 0; x < width; x++) {
      const lon = (x / width) * Math.PI * 2;
      const wisp = Math.sin(3 * lon + 9 * lat) * Math.cos(lat) * 0.22;
      const i = 4 * (y * width + x);
      for (let k = 0; k < 3; k++) {
        const v = (cfg.base[k] + cfg.band[k] * (stripe + wisp)) * (1 - polar) + cfg.polar[k] * polar;
        d[i + k] = Math.min(255, Math.max(0, v));
      }
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function createCloudyPlanetVisual(id, radius, quality = presets.default) {
  const cfg = CLOUDY_PLANETS[id];
  if (!cfg) throw new Error(`Unknown cloudy planet: ${id}`);
  const tier = getPlanetTier(quality);
  const aniso = Math.min(8, tier.anisotropy ?? 4);
  const hasDom = typeof document !== 'undefined';
  let albedoTex = hasDom
    ? Object.assign(new CanvasTexture(createProceduralCanvas(cfg, 256)), {
        colorSpace: SRGBColorSpace, wrapS: RepeatWrapping, anisotropy: aniso,
      })
    : createFallbackTexture(cfg.base[0], cfg.base[1], cfg.base[2], 255, true);
  let disposed = false;
  let pendingImg = null;

  const material = new ShaderMaterial({
    uniforms: {
      albedo: { value: albedoTex },
      sunlight: { value: new Vector3(1, 0, 0) },
      uLimbTint: { value: new Vector3(...cfg.limbTint) },
      uTwilightTint: { value: new Vector3(...cfg.twilightTint) },
      uHazeTint: { value: new Vector3(...cfg.atmoTint) },
      uShade: { value: new Vector4(...cfg.shade) },
      uFx: { value: new Vector4(...cfg.fx) },
      uCirrus: { value: cfg.cirrus },
      uLowHaze: { value: 0 },
    },
    vertexShader: SURFACE_VERT,
    fragmentShader: SURFACE_FRAG,
  });

  const atmoGeo = new SphereGeometry(radius, 48, 32);
  const atmoMat = new ShaderMaterial({
    transparent: true, depthWrite: false, side: BackSide, blending: AdditiveBlending,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) },
      uCameraRel: { value: new Vector3(radius * 4, 0, 0) },
      uAtmoTint: { value: new Vector3(...cfg.atmoTint) },
      uBackTint: { value: new Vector3(...cfg.backTint) },
      uAtmoParams: { value: new Vector4(radius, cfg.outerScale, cfg.radialPow, cfg.pathScale) },
      uAtmoGain: { value: new Vector4(cfg.atmoDay, cfg.atmoBack, cfg.alphaCap, 0) },
    },
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
  });
  const atmosphere = new Mesh(atmoGeo, atmoMat);
  atmosphere.scale.setScalar(cfg.outerScale);
  atmosphere.visible = tier.atmosphereRim !== false;

  let ringGeo = null, ringMat = null, extraMesh = null;
  if (cfg.hasRings) {
    ringGeo = new RingGeometry(radius * 1.52, radius * 2.02, 96, 1);
    ringGeo.rotateX(-Math.PI / 2);
    ringMat = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { uSunlight: { value: new Vector3(1, 0, 0) }, uRadius: { value: radius } },
      vertexShader: RING_VERT, fragmentShader: RING_FRAG,
    });
    extraMesh = new Mesh(ringGeo, ringMat);
    extraMesh.visible = tier.atmosphereRim !== false;
  }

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
      ? `${import.meta.env.BASE_URL}textures/planets/${id}_2k.jpg`
      : `/textures/planets/${id}_2k.jpg`;
  }

  return {
    material,
    atmosphere,
    extraMesh,
    get albedo() { return albedoTex; },
    update(relativeCamera, sunlight, nextQuality = presets.default) {
      const showExtras = getPlanetTier(nextQuality).atmosphereRim !== false;
      material.uniforms.sunlight.value.copy(sunlight);
      atmoMat.uniforms.uSunlight.value.copy(sunlight);
      atmoMat.uniforms.uCameraRel.value.set(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      if (cfg.hazeAlt > 0) {
        const dist = Math.hypot(relativeCamera.x, relativeCamera.y, relativeCamera.z);
        const haze = Math.pow(Math.max(0, 1 - Math.max(0, (dist - radius) / radius) / cfg.hazeAlt), 1.6);
        material.uniforms.uLowHaze.value = haze;
        atmoMat.uniforms.uAtmoGain.value.w = haze;
      }
      atmosphere.visible = showExtras;
      if (extraMesh) {
        ringMat.uniforms.uSunlight.value.copy(sunlight);
        extraMesh.visible = showExtras;
      }
    },
    dispose() {
      disposed = true;
      if (pendingImg) { pendingImg.onload = null; pendingImg.onerror = null; pendingImg = null; }
      albedoTex?.dispose();
      material.dispose();
      atmoMat.dispose();
      atmoGeo.dispose();
      ringMat?.dispose();
      ringGeo?.dispose();
    },
  };
}
