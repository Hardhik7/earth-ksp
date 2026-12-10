import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  TextureLoader,
} from 'three';

const loader = typeof document !== 'undefined' && typeof Image !== 'undefined' ? new TextureLoader() : null;

export function createFallbackTexture(r = 0, g = 0, b = 0, a = 255, srgb = false) {
  const texture = new DataTexture(new Uint8Array([r, g, b, a]), 1, 1, RGBAFormat);
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function textureUrl(filename) {
  const base = typeof import.meta.env === 'undefined' ? './' : import.meta.env.BASE_URL;
  const rel = base + 'assets/textures/' + filename;
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(rel, document.baseURI).href;
  }
  return rel;
}

export function loadPlanetaryTexture(filename, { srgb = false, anisotropy = 4, fallback, onLoad } = {}) {
  const initial = fallback ?? createFallbackTexture(0, 0, 0, 255, srgb);
  if (!loader) return { texture: initial, cancel: () => {} };

  let cancelled = false;
  loader.load(
    textureUrl(filename),
    loaded => {
      if (cancelled) {
        loaded.dispose();
        return;
      }
      loaded.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      loaded.wrapS = RepeatWrapping;
      loaded.wrapT = ClampToEdgeWrapping;
      loaded.minFilter = LinearMipmapLinearFilter;
      loaded.magFilter = LinearFilter;
      loaded.generateMipmaps = true;
      loaded.anisotropy = anisotropy;
      loaded.needsUpdate = true;
      onLoad?.(loaded);
    },
    undefined,
    error => {
      console.warn(`Failed to load local planetary texture ${filename}:`, error);
    },
  );

  return {
    texture: initial,
    cancel: () => {
      cancelled = true;
    },
  };
}
