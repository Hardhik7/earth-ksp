import { EARTH_RADIUS, KARMAN_ALTITUDE } from '../physics/constants.js';

export const ATMO_VISUAL_TOP = 180_000;          // m; visual scattering shell height
export const CLOUD_ALTITUDE = 13_500;            // m; drifting procedural cloud layer
export const ATMO_RADIUS = EARTH_RADIUS + ATMO_VISUAL_TOP;
export const CLOUD_RADIUS = EARTH_RADIUS + CLOUD_ALTITUDE;
export const ATMO_RADIUS_NORM = ATMO_RADIUS / EARTH_RADIUS;
export const CLOUD_RADIUS_NORM = CLOUD_RADIUS / EARTH_RADIUS;

export const DEFAULT_SUN_DIRECTION = (() => {
  const x = 1;
  const y = 0.68;
  const z = 0.32;
  const inv = 1 / Math.hypot(x, y, z);
  return { x: x * inv, y: y * inv, z: z * inv };
})();

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes cancellation-free 64-bit camera metrics relative to Earth's center
 * so GPU float32 ray-sphere intersections stay exact down to sea level.
 */
export function computeCameraMetrics(cameraPosition, out = { up: {} }) {
  const radius = Math.hypot(cameraPosition.x, cameraPosition.y, cameraPosition.z);
  const safeRadius = Math.max(radius, 1);
  const altitude = Math.max(0, radius - EARTH_RADIUS);
  const altNorm = altitude / EARTH_RADIUS;
  const rNorm = 1 + altNorm;
  out.radius = radius;
  out.altitude = altitude;
  out.altNorm = altNorm;
  out.up.x = cameraPosition.x / safeRadius;
  out.up.y = cameraPosition.y / safeRadius;
  out.up.z = cameraPosition.z / safeRadius;
  out.cEarth = altNorm * (2 + altNorm);
  out.cCloud = (rNorm - CLOUD_RADIUS_NORM) * (rNorm + CLOUD_RADIUS_NORM);
  out.cAtmo = (rNorm - ATMO_RADIUS_NORM) * (rNorm + ATMO_RADIUS_NORM);
  return out;
}

/**
 * Smooth altitude curve for launchpad blue sky -> 35 km dark indigo -> 100 km starry black.
 */
export function computeSkyTransition(altitude) {
  const h = Math.max(0, altitude);
  const densityFade = Math.exp(-h / 18_500);
  const karmanCutoff = 1 - smoothstep(65_000, KARMAN_ALTITUDE, h);
  const daylight = Math.max(0, Math.min(1, densityFade * karmanCutoff));
  const starDarkness = smoothstep(14_000, 88_000, h);
  const indigoFactor = smoothstep(8_000, 35_000, h) * (1 - smoothstep(45_000, 95_000, h));
  return { daylight, starDarkness, indigoFactor };
}
