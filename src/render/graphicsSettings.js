export const MOBILE_LAYOUT = '(max-width: 920px), (pointer: coarse), (max-height: 540px) and (pointer: none)';
export const GRAPHICS_KEY = 'earth-flight.graphics';
export const presets = Object.freeze({
  'very-low': { label: 'Very Low', pixelRatio: 0.75, shadows: false, clouds: false, scatter: 0,
    vapour: 0, ice: 0, plumeLayers: 1, atmosphereSteps: 4 },
  low: { label: 'Low', pixelRatio: 1, shadows: false, clouds: false, scatter: 0,
    vapour: 0.2, ice: 0, plumeLayers: 2, atmosphereSteps: 6 },
  medium: { label: 'Medium', pixelRatio: 1.25, shadows: true, clouds: true, scatter: 0.5,
    vapour: 0.5, ice: 0.5, plumeLayers: 3, atmosphereSteps: 8 },
  default: { label: 'Default', pixelRatio: 2, shadows: true, clouds: true, scatter: 1,
    vapour: 1, ice: 1, plumeLayers: 3, atmosphereSteps: 12 },
});
Object.values(presets).forEach(Object.freeze);

export function createGraphicsSettings(env = globalThis.window) {
  let id = env?.matchMedia?.(MOBILE_LAYOUT).matches || env?.innerWidth <= 920 ? 'low' : 'default';
  try {
    const saved = env?.localStorage?.getItem(GRAPHICS_KEY);
    if (Object.hasOwn(presets, saved)) id = saved;
    else env?.localStorage?.setItem(GRAPHICS_KEY, id);
  } catch { /* Private browsing can deny access to storage itself. */ }
  const listeners = new Set();
  return {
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
