import { bodyGM } from './bodies.js';
import { length, scale } from './vectors.js';

export function gravity(position, body) {
  const radius = length(position);
  return scale(position, -bodyGM(body) / radius ** 3);
}
