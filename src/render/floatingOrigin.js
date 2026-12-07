import { sub } from '../physics/vectors.js';

export function placeRelative(object, anchor, origin) {
  const { x, y, z } = sub(anchor, origin);
  object.position.set(x, y, z);
}
