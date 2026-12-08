import { PerspectiveCamera, Vector3 } from 'three';
import { bodyRadius } from '../physics/bodies.js';
import { EARTH_RADIUS } from '../physics/constants.js';
import { NORTH_AXIS } from '../physics/earthFrame.js';

export const CAMERA_MAX_ELEVATION = 85 * Math.PI / 180;
export const CAMERA_MODES = ['horizon', 'orbital'];
const DEFAULT_MAP_AZIMUTH = Math.PI - 0.65;
const DEFAULT_MAP_ELEVATION = 22 * Math.PI / 180;
const NORTH_VEC = new Vector3(NORTH_AXIS.x, NORTH_AXIS.y, NORTH_AXIS.z);
const FALLBACK_REF = new Vector3(0, 0, 1);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function buildOrbitBasis(upAxis, rightOut = new Vector3(), forwardOut = new Vector3(), upOut = new Vector3()) {
  if (upOut !== upAxis) upOut.copy(upAxis);
  const len = upOut.length();
  if (len < 1e-12) upOut.set(1, 0, 0);
  else upOut.divideScalar(len);

  const ref = Math.abs(upOut.dot(NORTH_VEC)) > 0.99 ? FALLBACK_REF : NORTH_VEC;
  rightOut.crossVectors(ref, upOut).normalize();
  forwardOut.crossVectors(upOut, rightOut).normalize();
  return { right: rightOut, up: upOut, forward: forwardOut };
}

export function createCamera(canvas) {
  const camera = new PerspectiveCamera(47, 1, 0.15, 150_000_000);
  const radial = new Vector3();
  const basisRight = new Vector3();
  const basisForward = new Vector3();
  const basisUp = new Vector3();
  const target = new Vector3();
  const absolute = new Vector3();
  const orbitDirection = new Vector3();
  const lastFlightDir = new Vector3();
  const cameraWorld = new Vector3();
  const lunarOffset = new Vector3();

  const flight = {
    azimuth: 0.95 - Math.PI,
    elevation: 0.14,
    distance: 138,
    mode: 'horizon',
  };
  const mapState = {
    azimuth: DEFAULT_MAP_AZIMUTH,
    elevation: DEFAULT_MAP_ELEVATION,
    zoomByFocus: { Rocket: 1, Earth: 1, Moon: 1 },
    focus: 'Rocket',
  };

  let mapActive = false;
  let hasFlightDir = false;
  let flightModeChanged = false;
  let drag = null;

  function reset(orbit, height = 71) {
    flight.mode = 'horizon';
    flight.azimuth = orbit ? DEFAULT_MAP_AZIMUTH : 0.95 - Math.PI;
    flight.elevation = orbit ? DEFAULT_MAP_ELEVATION : 0.14;
    flight.distance = Math.max(16, height * (orbit ? 1.77 : 1.94));
    mapState.azimuth = DEFAULT_MAP_AZIMUTH;
    mapState.elevation = DEFAULT_MAP_ELEVATION;
    mapState.zoomByFocus = { Rocket: 1, Earth: 1, Moon: 1 };
    mapState.focus = 'Rocket';
    mapActive = false;
    hasFlightDir = false;
    flightModeChanged = false;
  }
  reset(false);

  function setMode(mode) {
    if (!CAMERA_MODES.includes(mode) || flight.mode === mode) return flight.mode;
    flight.mode = mode;
    flightModeChanged = true;
    return flight.mode;
  }

  function cycleMode() {
    const next = CAMERA_MODES[(CAMERA_MODES.indexOf(flight.mode) + 1) % CAMERA_MODES.length];
    return setMode(next);
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.isPrimary === false || (event.button ?? 0) !== 0) return;
    canvas.setPointerCapture?.(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
    canvas.classList?.add('dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || event.isPrimary === false) return;
    const dx = (event.clientX - drag.x) * 0.006;
    const dy = (event.clientY - drag.y) * 0.006;
    if (mapActive) {
      mapState.azimuth -= dx;
      mapState.elevation = clamp(mapState.elevation + dy, -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
    } else {
      flight.azimuth -= dx;
      flight.elevation = clamp(flight.elevation + dy, -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
    }
    drag = { x: event.clientX, y: event.clientY };
  });
  const endDrag = () => {
    drag = null;
    canvas.classList?.remove('dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener('wheel', event => {
    event.preventDefault?.();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 500 : 1);
    const ratio = Math.exp(pixels * 0.004);
    if (mapActive) {
      const current = mapState.zoomByFocus[mapState.focus] ?? 1;
      mapState.zoomByFocus[mapState.focus] = clamp(current * ratio, 0.003, 300);
    } else {
      flight.distance = clamp(flight.distance * ratio, 9, 27_000_000);
    }
  }, { passive: false });

  function clampBodies(moonPos) {
    cameraWorld.copy(absolute).add(camera.position);
    if (cameraWorld.length() < EARTH_RADIUS + 3) {
      cameraWorld.setLength(EARTH_RADIUS + 3);
      camera.position.copy(cameraWorld).sub(absolute);
    }
    if (moonPos) {
      lunarOffset.copy(cameraWorld).sub(moonPos);
      if (lunarOffset.length() < bodyRadius('moon') + 3) {
        cameraWorld.copy(lunarOffset.setLength(bodyRadius('moon') + 3)).add(moonPos);
        camera.position.copy(cameraWorld).sub(absolute);
      }
    }
  }

  function applyOrbitPose(targetVec, upAxis, azimuth, elevation, distance, moonPos, mapExtent) {
    const safeElevation = clamp(elevation, -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
    buildOrbitBasis(upAxis, basisRight, basisForward, basisUp);
    const cosEl = Math.cos(safeElevation);
    orbitDirection
      .copy(basisRight).multiplyScalar(cosEl * Math.cos(azimuth))
      .addScaledVector(basisForward, cosEl * Math.sin(azimuth))
      .addScaledVector(basisUp, Math.sin(safeElevation))
      .normalize();
    camera.position.copy(targetVec).addScaledVector(orbitDirection, distance);
    clampBodies(moonPos);
    camera.up.copy(basisUp);
    camera.lookAt(targetVec);
    camera.updateMatrixWorld();

    const far = Math.max(5.1e9, 2 * (cameraWorld.length() + mapExtent));
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return orbitDirection;
  }

  function update(position, targetHeight, map = {}) {
    absolute.set(position.x, position.y, position.z);
    const relPos = map.relative?.position ?? (map.center
      ? { x: position.x - map.center.x, y: position.y - map.center.y, z: position.z - map.center.z }
      : position);
    const moonPos = map.moon?.position;
    const mapExtent = map.extent ?? EARTH_RADIUS;
    mapActive = Boolean(map.active);

    if (mapActive) {
      const focusName = map.focus ?? 'Rocket';
      const focusPos = map.focusPosition ?? position;
      mapState.focus = focusName;
      const zoom = mapState.zoomByFocus[focusName] ?? 1;
      const halfFov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect || 1));
      const mapDistance = clamp(mapExtent * 1.22 * zoom / Math.sin(halfFov), 1000, 3e9);

      target.set(focusPos.x - absolute.x, focusPos.y - absolute.y, focusPos.z - absolute.z);
      applyOrbitPose(target, NORTH_VEC, mapState.azimuth, mapState.elevation, mapDistance, moonPos, mapExtent);
      return cameraWorld.clone();
    }

    radial.set(relPos.x, relPos.y, relPos.z);
    if (radial.lengthSq() < 1e-12) radial.set(1, 0, 0);
    else radial.normalize();

    const activeUp = flight.mode === 'orbital' ? NORTH_VEC : radial;
    if (flightModeChanged && hasFlightDir) {
      buildOrbitBasis(activeUp, basisRight, basisForward, basisUp);
      const upDot = clamp(lastFlightDir.dot(basisUp), -1, 1);
      flight.elevation = clamp(Math.asin(upDot), -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
      const rightDot = lastFlightDir.dot(basisRight);
      const forwardDot = lastFlightDir.dot(basisForward);
      if (rightDot * rightDot + forwardDot * forwardDot > 1e-12) {
        flight.azimuth = Math.atan2(forwardDot, rightDot);
      }
    }
    flightModeChanged = false;

    target.copy(radial).multiplyScalar(targetHeight);
    lastFlightDir.copy(
      applyOrbitPose(target, activeUp, flight.azimuth, flight.elevation, flight.distance, moonPos, mapExtent),
    );
    hasFlightDir = true;
    return cameraWorld.clone();
  }

  return {
    camera,
    reset,
    update,
    cycleMode,
    setMode,
    getMode: () => flight.mode,
    getState: () => ({
      flight: { ...flight },
      map: { ...mapState, zoomByFocus: { ...mapState.zoomByFocus } },
    }),
  };
}
