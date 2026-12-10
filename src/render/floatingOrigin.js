export function placeRelative(object, anchor, origin) {
  object.position.set(anchor.x - origin.x, anchor.y - origin.y, anchor.z - origin.z);
}
