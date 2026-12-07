import { EARTH_GM } from './constants.js';
import { length, scale } from './vectors.js';

export function gravity(position) {
  const radius = length(position);
  return scale(position, -EARTH_GM / radius ** 3);
}
