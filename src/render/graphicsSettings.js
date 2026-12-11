export const MOBILE_LAYOUT = '(max-width: 920px), (pointer: coarse), (max-height: 540px) and (pointer: none)';
export const GRAPHICS_KEY = 'earth-flight.graphics';
export const presets = Object.freeze({
  'very-low': {
    label: 'Very Low', pixelRatio: 0.75, shadows: false, clouds: false, scatter: 0,
    vapour: 0, ice: 0, plumeLayers: 1, atmosphereSteps: 4,
    antialias: false, planetSegments: [24, 16], earthTextureWidth: 512, planetTextureWidth: 128,
    atmosphereRim: false, simplePlanetMaterial: true, anisotropy: 1,
  },
  low: {
    label: 'Low', pixelRatio: 0.85, shadows: false, clouds: false, scatter: 0,
    vapour: 0.2, ice: 0, plumeLayers: 2, atmosphereSteps: 6,
    antialias: false, planetSegments: [36, 24], earthTextureWidth: 1024, planetTextureWidth: 256,
    atmosphereRim: true, simplePlanetMaterial: false, anisotropy: 2,
  },
  medium: {
    label: 'Medium', pixelRatio: 1.25, shadows: true, clouds: true, scatter: 0.5,
    vapour: 0.5, ice: 0.5, plumeLayers: 3, atmosphereSteps: 8,
    antialias: true, planetSegments: [40, 28], earthTextureWidth: 1024, planetTextureWidth: 512,
    atmosphereRim: true, simplePlanetMaterial: false, anisotropy: 4,
  },
  default: {
    label: 'Default', pixelRatio: 2, shadows: true, clouds: true, scatter: 1,
    vapour: 1, ice: 1, plumeLayers: 3, atmosphereSteps: 12,
    antialias: true, planetSegments: [48, 32], earthTextureWidth: 2048, planetTextureWidth: 512,
    atmosphereRim: true, simplePlanetMaterial: false, anisotropy: 8,
  },
});
Object.values(presets).forEach(Object.freeze);

export function getRendererOptions(quality = presets.default, env = globalThis.window) {
  const coarse = Boolean(env?.matchMedia?.('(pointer: coarse)')?.matches);
  return {
    antialias: quality?.antialias !== false && !coarse,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
  };
}

export function getPlanetTier(quality = presets.default) {
  return {
    segments: quality?.planetSegments ?? [48, 32],
    earthTextureWidth: quality?.earthTextureWidth ?? 2048,
    planetTextureWidth: quality?.planetTextureWidth ?? 512,
    atmosphereRim: quality?.atmosphereRim !== false,
    simplePlanetMaterial: Boolean(quality?.simplePlanetMaterial),
    anisotropy: quality?.anisotropy ?? 8,
  };
}

export function createGraphicsSettings(env = globalThis.window) {
  let id = env?.matchMedia?.(MOBILE_LAYOUT).matches || env?.innerWidth <= 920 ? 'low' : 'default';
  try {
    const saved = env?.localStorage?.getItem(GRAPHICS_KEY);
    if (Object.hasOwn(presets, saved)) id = saved;
    else env?.localStorage?.setItem(GRAPHICS_KEY, id);
  } catch { /* Private browsing can deny access to storage itself. */ }
  const capKey = GRAPHICS_KEY + '.fpsCap';
  const caps = ['Auto', '60', '30'];
  let fpsCap = 'Auto';
  try {
    const saved = env?.localStorage?.getItem(capKey);
    if (caps.includes(saved)) fpsCap = saved;
  } catch { /* Use the session default. */ }
  const listeners = new Set();
  return {
    get fpsCap() { return fpsCap; },
    setFpsCap(value) {
      if (!caps.includes(value)) return;
      fpsCap = value;
      try { env?.localStorage?.setItem(capKey, value); } catch { /* Keep the session choice. */ }
    },
    get id() { return id; },
    get quality() { return presets[id]; },
    get pixelRatio() { return Math.min(env?.devicePixelRatio || 1, presets[id].pixelRatio); },
    select(next) {
      if (!Object.hasOwn(presets, next)) return;
      try { env?.localStorage?.setItem(GRAPHICS_KEY, next); } catch { /* Keep the session choice. */ }
      if (id === next) return;
      id = next;
      for (const listener of listeners) listener(presets[id]);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const graphics = createGraphicsSettings();
