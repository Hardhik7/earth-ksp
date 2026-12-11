import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Normalize attributes and index presence across geometries, merge them into
 * a single BufferGeometry, and dispose all source geometries immediately.
 */
export function mergeNormalized(geometries) {
  if (!geometries || geometries.length === 0) return null;
  const firstKeys = Object.keys(geometries[0].attributes);
  const commonKeys = new Set(
    firstKeys.filter(key => geometries.every(geo => geo.getAttribute(key) !== undefined)),
  );
  let hasIndexed = false;
  let hasNonIndexed = false;
  for (const geo of geometries) {
    if (geo.index) hasIndexed = true;
    else hasNonIndexed = true;
    for (const key of Object.keys(geo.attributes)) {
      if (!commonKeys.has(key)) geo.deleteAttribute(key);
    }
  }
  const mixedIndexing = hasIndexed && hasNonIndexed;
  const prepared = mixedIndexing
    ? geometries.map(geo => (geo.index ? geo.toNonIndexed() : geo))
    : geometries;
  const merged = mergeGeometries(prepared, false);
  if (mixedIndexing) {
    for (let i = 0; i < prepared.length; i++) {
      if (prepared[i] !== geometries[i]) prepared[i].dispose();
    }
  }
  for (const geo of geometries) geo.dispose();
  return merged;
}
