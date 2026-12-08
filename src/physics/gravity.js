import { bodyGM } from './bodies.js';
import { length, scale } from './vectors.js';

export function gravity(position, body, multiplier = 1) {
  if (multiplier === 0) return { x: 0, y: 0, z: 0 };
  const radius = length(position);
  return scale(position, -bodyGM(body) * multiplier / radius ** 3);
}
