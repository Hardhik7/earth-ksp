import { Vector3 } from 'three';

// DOM overlays use view depth directly, independent of GPU log-depth encoding.
export function createProjection(camera) {
  const local = new Vector3();
  const pin = { x: 0, y: 0 };
  return (point, origin) => {
    local.subVectors(point, origin).applyMatrix4(camera.matrixWorldInverse);
    if (-local.z < camera.near || -local.z > camera.far) return null;
    local.applyMatrix4(camera.projectionMatrix);
    if (Math.abs(local.x) > 1 || Math.abs(local.y) > 1) return null;
    pin.x = (local.x + 1) * 50;
    pin.y = (1 - local.y) * 50;
    return pin;
  };
}
