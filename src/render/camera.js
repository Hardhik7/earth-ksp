import { PerspectiveCamera, Vector3 } from 'three';
import { computeHeatingIntensity } from '../physics/atmosphere.js';
import { bodyRadius } from '../physics/bodies.js';
import { EARTH_RADIUS, RAILS_WARP_THRESHOLD } from '../physics/constants.js';
import { NORTH_AXIS } from '../physics/earthFrame.js';
import { smoothstep } from './atmosphereMath.js';

export const CAMERA_MAX_ELEVATION = 85 * Math.PI / 180;
export const CAMERA_MODES = ['horizon', 'orbital'];
const DEFAULT_MAP_AZIMUTH = Math.PI - 0.65;
const DEFAULT_MAP_ELEVATION = 22 * Math.PI / 180;
const NORTH_VEC = new Vector3(NORTH_AXIS.x, NORTH_AXIS.y, NORTH_AXIS.z);
const FALLBACK_REF = new Vector3(0, 0, 1);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function computeCameraShake(snapshot) {
  if (!snapshot || snapshot.crashed || snapshot.mission?.result) {
    return { intensity: 0, liftoff: 0, aero: 0, heating: 0 };
  }
  const totalThrust = (snapshot.liquidThrust ?? 0) + (snapshot.solidThrust ?? 0);
  const stage = snapshot.vehicle?.[snapshot.activeStage];
  const maxThrust = (stage?.engine?.thrust ?? 0) + (stage?.booster?.thrust ?? 0);
  const thrustRatio = maxThrust > 0 ? clamp(totalThrust / maxThrust, 0, 1) : (totalThrust > 0 ? 1 : 0);
  const thrustScale = totalThrust > 0
    ? clamp(Math.pow(thrustRatio, 0.75) * (0.60 + 0.40 * clamp(totalThrust / 3_000_000, 0, 1.15)), 0, 1.15)
    : 0;
  const altitude = Math.max(0, snapshot.telemetry?.altitude ?? 0);
  const padEnvelope = snapshot.dominantBody === 'moon' || altitude >= 200 ? 0 : (1 - smoothstep(30, 200, altitude));
  const liftoff = clamp(thrustScale * padEnvelope, 0, 1);

  const q = Math.max(0, snapshot.telemetry?.dynamicPressure ?? 0);
  const aero = snapshot.dominantBody === 'moon' || q <= 15_000 ? 0 : smoothstep(15_000, 42_000, q);

  const speed = Math.max(0, snapshot.telemetry?.surfaceSpeed ?? 0);
  const heating = snapshot.dominantBody === 'moon' || snapshot.landed ? 0 : computeHeatingIntensity(speed, q);

  const intensity = clamp(liftoff * 0.72 + aero * 0.62 + heating * 0.85, 0, 1);
  return { intensity, liftoff, aero, heating };
}

function sampleShakeOffset(phase, highMix) {
  const lowX = Math.sin(phase * 38.3) * 0.62 + Math.cos(phase * 59.1 + 1.1) * 0.38;
  const lowY = Math.cos(phase * 42.7 + 0.7) * 0.60 + Math.sin(phase * 64.9 + 2.3) * 0.40;
  const highX = Math.sin(phase * 86.4 + 0.4) * 0.56 + Math.cos(phase * 113.2 + 1.9) * 0.44;
  const highY = Math.cos(phase * 92.1 + 1.5) * 0.56 + Math.sin(phase * 119.7 + 0.8) * 0.44;
  return {
    sx: lowX + (highX - lowX) * highMix,
    sy: lowY + (highY - lowY) * highMix,
    tx: lowY * 0.5 + highX * 0.5,
    ty: lowX * 0.5 + highY * 0.5,
  };
}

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

export function createCamera(canvas, isBlocked = () => false) {
  const camera = new PerspectiveCamera(47, 1, 0.15, 150_000_000);
  const radial = new Vector3(), basisRight = new Vector3(), basisForward = new Vector3();
  const basisUp = new Vector3(), target = new Vector3(), absolute = new Vector3();
  const orbitDirection = new Vector3(), lastFlightDir = new Vector3(), cameraWorld = new Vector3();
  const lunarOffset = new Vector3(), camRight = new Vector3(), camUp = new Vector3(), lookTarget = new Vector3();

  const flight = { azimuth: 0.95 - Math.PI, elevation: 0.14, distance: 138, mode: 'horizon' };
  const mapState = {
    azimuth: DEFAULT_MAP_AZIMUTH, elevation: DEFAULT_MAP_ELEVATION,
    zoomByFocus: { Rocket: 1, Earth: 1, Moon: 1 }, focus: 'Rocket',
  };

  let mapActive = false, hasFlightDir = false, flightModeChanged = false, drag = null;
  let shakeLevel = 0, shakeHighFreq = 0, shakePhase = 0;

  function reset(orbit, height = 71) {
    flight.mode = 'horizon';
    flight.azimuth = orbit ? DEFAULT_MAP_AZIMUTH : 0.95 - Math.PI;
    flight.elevation = orbit ? DEFAULT_MAP_ELEVATION : 0.14;
    flight.distance = Math.max(16, height * (orbit ? 1.77 : 1.94));
    mapState.azimuth = DEFAULT_MAP_AZIMUTH;
    mapState.elevation = DEFAULT_MAP_ELEVATION;
    mapState.zoomByFocus = { Rocket: 1, Earth: 1, Moon: 1 };
    mapState.focus = 'Rocket';
    mapActive = hasFlightDir = flightModeChanged = false;
    shakeLevel = shakeHighFreq = shakePhase = 0;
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
    if (isBlocked() || event.isPrimary === false || (event.button ?? 0) !== 0) return;
    canvas.setPointerCapture?.(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
    canvas.classList?.add('dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (isBlocked() || !drag || event.isPrimary === false) return;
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
    if (isBlocked()) return;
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

  function applyOrbitPose(targetVec, upAxis, azimuth, elevation, distance, moonPos, mapExtent, useShake = false) {
    const safeElevation = clamp(elevation, -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
    buildOrbitBasis(upAxis, basisRight, basisForward, basisUp);
    const cosEl = Math.cos(safeElevation);
    orbitDirection
      .copy(basisRight).multiplyScalar(cosEl * Math.cos(azimuth))
      .addScaledVector(basisForward, cosEl * Math.sin(azimuth))
      .addScaledVector(basisUp, Math.sin(safeElevation))
      .normalize();
    camera.position.copy(targetVec).addScaledVector(orbitDirection, distance);
    lookTarget.copy(targetVec);
    if (useShake && shakeLevel > 1e-4) {
      camRight.crossVectors(basisUp, orbitDirection).normalize();
      camUp.crossVectors(orbitDirection, camRight).normalize();
      const { sx, sy, tx, ty } = sampleShakeOffset(shakePhase, shakeHighFreq);
      const posAmp = clamp(distance * 0.005, 0.025, 0.55) * shakeLevel;
      const angAmp = 0.0024 * shakeLevel;
      camera.position.addScaledVector(camRight, sx * posAmp).addScaledVector(camUp, sy * posAmp);
      lookTarget
        .addScaledVector(camRight, sx * posAmp * 0.70 + tx * distance * angAmp)
        .addScaledVector(camUp, sy * posAmp * 0.70 + ty * distance * angAmp);
    }
    clampBodies(moonPos);
    camera.up.copy(basisUp);
    camera.lookAt(lookTarget);
    camera.updateMatrixWorld();

    const far = Math.max(5.1e9, 2 * (cameraWorld.length() + mapExtent));
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return orbitDirection;
  }

  function update(position, targetHeight, map = {}, delta = 1 / 60, flightState = null) {
    absolute.set(position.x, position.y, position.z);
    const relPos = map.relative?.position ?? (map.center
      ? { x: position.x - map.center.x, y: position.y - map.center.y, z: position.z - map.center.z }
      : position);
    const moonPos = map.moon?.position;
    const mapExtent = map.extent ?? EARTH_RADIUS;
    mapActive = Boolean(map.active);

    if (mapActive) {
      shakeLevel = 0;
      shakeHighFreq = 0;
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

    const snap = flightState?.snapshot ?? null;
    const warp = flightState?.warp ?? 1;
    const paused = Boolean(flightState?.paused);
    const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
    const shakeOff = !snap || paused || warp >= 10 || warp > RAILS_WARP_THRESHOLD || snap.crashed || Boolean(snap.mission?.result);
    if (shakeOff || dt <= 0) {
      shakeLevel = 0;
      shakeHighFreq = 0;
    } else {
      const { intensity, aero, heating } = computeCameraShake(snap);
      const blend = 1 - Math.exp(-8 * dt);
      shakeLevel += (intensity - shakeLevel) * blend;
      const targetHigh = intensity > 0 ? clamp((aero * 0.7 + heating) / Math.max(0.25, intensity), 0, 1) : 0;
      shakeHighFreq += (targetHigh - shakeHighFreq) * blend;
      if (shakeLevel < 1e-4 && intensity === 0) shakeLevel = 0;
      shakePhase += dt;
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
      applyOrbitPose(target, activeUp, flight.azimuth, flight.elevation, flight.distance, moonPos, mapExtent, true),
    );
    hasFlightDir = true;
    return cameraWorld.clone();
  }

  return {
    camera, reset, update, cycleMode, setMode,
    getMode: () => flight.mode,
    getShakeLevel: () => shakeLevel,
    getState: () => ({ flight: { ...flight }, map: { ...mapState, zoomByFocus: { ...mapState.zoomByFocus } } }),
  };
}
