import { PerspectiveCamera, Vector3 } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';

export function createCamera(canvas) {
  const camera = new PerspectiveCamera(47, 1, 0.15, 150_000_000);
  const radial = new Vector3();
  const east = new Vector3();
  const north = new Vector3();
  const target = new Vector3();
  const absolute = new Vector3();
  const flightDirection = new Vector3();
  const mapDirection = new Vector3();
  const mapBase = new Vector3();
  const mapRight = new Vector3();
  const mapUp = new Vector3();
  const direction = new Vector3();
  let mapYaw = 0;
  let mapTilt = 0;
  let mapZoom = 1;
  let mapExtent;
  let mapBlend = 0;
  let mapActive = false;
  let azimuth;
  let elevation;
  let distance;
  let drag = null;

  function reset(orbit, height = 71) {
    azimuth = 0.95;
    elevation = orbit ? 0.62 : 0.14;
    distance = Math.max(16, height * (orbit ? 1.77 : 1.94));
    mapActive = false;
    mapBlend = 0;
  }
  reset(false);

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || !event.isPrimary) return;
    const dx = (event.clientX - drag.x) * 0.006;
    const dy = (event.clientY - drag.y) * 0.006;
    if (mapActive) {
      mapYaw -= dx;
      mapTilt = Math.max(-1.48, Math.min(1.48, mapTilt + dy));
    } else {
      azimuth -= dx;
      elevation = Math.max(-1.48, Math.min(1.48, elevation + dy));
    }
    drag = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = null;
    canvas.classList.remove('dragging');
  });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 500 : 1);
    const ratio = Math.exp(pixels * 0.004);
    if (mapActive) mapZoom = Math.max(0.45, Math.min(6, mapZoom * ratio));
    else distance = Math.max(9, Math.min(27_000_000, distance * ratio));
  }, { passive: false });

  function update(position, targetHeight, map, delta) {
    absolute.set(position.x, position.y, position.z);
    radial.copy(absolute).normalize();
    east.set(0, 1, 0).cross(radial).negate();
    if (east.lengthSq() < 1e-12) east.set(0, 0, 1);
    east.normalize();
    north.copy(radial).cross(east).normalize();
    const horizontal = Math.cos(elevation);
    flightDirection.copy(east).multiplyScalar(horizontal * Math.cos(azimuth))
      .addScaledVector(north, horizontal * Math.sin(azimuth)).addScaledVector(radial, Math.sin(elevation));
    if (map.active && !mapActive) {
      const normal = map.orbit?.normal ?? { x: 0, y: 1, z: 0 };
      mapBase.set(normal.x, normal.y, normal.z);
      if (mapBase.dot(flightDirection) < 0) mapBase.negate();
      mapBase.addScaledVector(radial, 0.52).normalize();
      mapUp.set(0, 1, 0);
      if (Math.abs(mapUp.dot(mapBase)) > 0.84) mapUp.set(0, 0, -1);
      mapUp.addScaledVector(mapBase, -mapUp.dot(mapBase)).normalize();
      mapRight.crossVectors(mapUp, mapBase).normalize();
      mapYaw = mapTilt = 0;
      mapZoom = 1;
    }
    mapActive = map.active;
    if (mapActive) mapExtent = map.extent;
    const goal = Number(mapActive);
    mapBlend += (goal - mapBlend) * (1 - Math.exp(-8 * delta));
    if (Math.abs(goal - mapBlend) < 0.001) mapBlend = goal;
    target.copy(radial).multiplyScalar(targetHeight * (1 - mapBlend));
    direction.copy(flightDirection);
    let zoom = distance;
    if (mapBlend > 0) {
      const halfFov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
      const mapDistance = mapExtent * 1.22 * mapZoom / Math.sin(halfFov);
      zoom *= (mapDistance / distance) ** mapBlend;
      target.addScaledVector(absolute, -mapBlend * Math.min(zoom / mapDistance, 1));
      mapDirection.copy(mapBase).multiplyScalar(Math.cos(mapTilt) * Math.cos(mapYaw))
        .addScaledVector(mapRight, Math.cos(mapTilt) * Math.sin(mapYaw)).addScaledVector(mapUp, Math.sin(mapTilt));
      direction.lerp(mapDirection, mapBlend).normalize();
    }
    camera.position.copy(target).addScaledVector(direction, zoom);
    const cameraWorld = absolute.clone().add(camera.position);
    if (cameraWorld.length() < EARTH_RADIUS + 3) {
      cameraWorld.setLength(EARTH_RADIUS + 3);
      camera.position.copy(cameraWorld).sub(absolute);
    }
    camera.up.copy(radial).lerp(mapUp, mapBlend).normalize();
    camera.lookAt(target);
    const far = Math.max(150_000_000, 2 * (cameraWorld.length() + (mapBlend > 0 ? mapExtent : map.extent)));
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return cameraWorld;
  }

  return { camera, reset, update };
}

