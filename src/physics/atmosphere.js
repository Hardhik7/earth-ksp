import {
  ATMOSPHERE_SCALE_HEIGHT, ATMOSPHERE_TOP, KARMAN_ALTITUDE, SEA_LEVEL_DENSITY,
} from './constants.js';
import { surfaceVelocity } from './earthFrame.js';
import { altitudeOf } from './state.js';
import { dot, length, scale } from './vectors.js';

export function densityAt(altitude) {
  if (altitude >= ATMOSPHERE_TOP) return 0;
  const h = Math.max(0, altitude);
  const t = Math.max(0, (h - KARMAN_ALTITUDE) / (ATMOSPHERE_TOP - KARMAN_ALTITUDE));
  return SEA_LEVEL_DENSITY * Math.exp(-h / ATMOSPHERE_SCALE_HEIGHT) * (1 - t * t * (3 - 2 * t));
}

export function dynamicPressure(state) {
  if (state.dominantBody === 'moon') return 0;
  const relative = surfaceVelocity(state);
  return 0.5 * densityAt(altitudeOf(state.position)) * dot(relative, relative);
}

export function dragAcceleration(state, diameter, mass, extraDragArea = 0) {
  if (state.dominantBody === 'moon') return { x: 0, y: 0, z: 0 };
  const relative = surfaceVelocity(state);
  const area = Math.PI * (diameter / 2) ** 2;
  return scale(relative, -0.5 * densityAt(altitudeOf(state.position)) * (0.25 * area + extraDragArea) * length(relative) / mass);
}

const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export function computeHeatingIntensity(speed, q) {
  if (!(speed > 900) || !(q > 80)) return 0;
  const speedGate = smoothstep(900, 1850, speed);
  const pressureGate = smoothstep(80, 2_800, q);
  const heatFlux = Math.sqrt(2 * q) * speed * speed;
  const fluxFactor = smoothstep(1.2e8, 6.2e9, heatFlux);
  return clamp01(speedGate * pressureGate * (0.22 + 0.78 * fluxFactor));
}
