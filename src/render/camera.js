import { PerspectiveCamera, Vector3 } from 'three';
import { orbitGestures } from './orbitGestures.js';
import { computeHeatingIntensity } from '../physics/atmosphere.js';
import { bodyRadius } from '../physics/bodies.js';
import { framesIlluminatedGlobe } from '../physics/orbitPresets.js';
import { AU, bodies } from '../physics/solarSystem.js';
import { EARTH_RADIUS, RAILS_WARP_THRESHOLD } from '../physics/constants.js';
import { NORTH_AXIS } from '../physics/earthFrame.js';
import { dot, unit } from '../physics/vectors.js';
import { smoothstep } from './atmosphereMath.js';

export const CAMERA_MAX_ELEVATION = 85 * Math.PI / 180;
export const CAMERA_MODES = ['horizon', 'orbital'];
const DEFAULT_MAP_AZIMUTH = Math.PI - 0.65;
const DEFAULT_MAP_ELEVATION = 22 * Math.PI / 180;
const NORTH_VEC = new Vector3(NORTH_AXIS.x, NORTH_AXIS.y, NORTH_AXIS.z);
const FALLBACK_REF = new Vector3(0, 0, 1);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function computeCameraShake(snapshot) {
  if (!snapshot || snapshot.dominantBody === 'moon' || snapshot.crashed || snapshot.mission?.result) {
    return { intensity: 0, liftoff: 0, heating: 0 };
  }
  const totalThrust = (snapshot.liquidThrust ?? 0) + (snapshot.solidThrust ?? 0);
  const stage = snapshot.vehicle?.[snapshot.activeStage];
  const maxThrust = (stage?.engine?.thrust ?? 0) + (stage?.booster?.thrust ?? 0);
  const thrustRatio = maxThrust > 0 ? clamp(totalThrust / maxThrust, 0, 1) : (totalThrust > 0 ? 1 : 0);
  const thrustScale = totalThrust > 0
    ? clamp(Math.pow(thrustRatio, 0.75) * (0.60 + 0.40 * clamp(totalThrust / 3_000_000, 0, 1.15)), 0, 1.15)
    : 0;
  const { altitude = Infinity, dynamicPressure = 0, surfaceSpeed = 0 } = snapshot.telemetry ?? {};
  const { position, velocity } = snapshot.relative ?? snapshot;
  const radialSpeed = position && velocity ? dot(unit(position), velocity) : 0;
  // Pad clearance can round slightly below zero at rest.
  const nearPad = altitude >= -1e-6 && (snapshot.landed || radialSpeed >= 0);
  const liftoff = clamp(thrustScale * (nearPad ? 1 - smoothstep(30, 220, altitude) : 0), 0, 1);
  const heating = !snapshot.landed && altitude < (bodies[snapshot.dominantBody ?? 'earth'].atmosphere?.top ?? 0) && radialSpeed < -40
    ? smoothstep(0.25, 0.75, computeHeatingIntensity(surfaceSpeed, dynamicPressure)) * smoothstep(40, 80, -radialSpeed)
    : 0;
  const intensity = clamp(liftoff * 0.72 + heating * 0.85, 0, 1);
  return { intensity, liftoff, heating };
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

  const evaTarget = new Vector3();
  let evaZoom = 8, evaBlend = 0, evaActive = false;
  let mapActive = false, hasFlightDir = false, flightModeChanged = false;
  let shakeLevel = 0, shakeHighFreq = 0, shakePhase = 0;

  function reset(orbit, height = 71, aim = null) {
    evaZoom = 8; evaBlend = 0; evaActive = false; evaTarget.set(0, 0, 0);
    flight.mode = 'horizon';
    flight.azimuth = orbit ? DEFAULT_MAP_AZIMUTH : 0.95 - Math.PI;
    flight.elevation = orbit ? DEFAULT_MAP_ELEVATION : 0.14;
    flight.distance = Math.max(16, height * (orbit ? 1.77 : 1.94));
    if (framesIlluminatedGlobe(orbit)) flight.elevation = CAMERA_MAX_ELEVATION;
    if (orbit === 'rendezvous') {
      flight.azimuth = Math.PI - 0.18;
      flight.elevation = 0.12;
      flight.distance = Math.max(16, Math.min(36, height * 1.45));
      if (aim?.radial && aim?.target) {
        radial.set(aim.radial.x, aim.radial.y, aim.radial.z).normalize();
        buildOrbitBasis(radial, basisRight, basisForward, basisUp);
        const rx = -aim.target.x, ry = -aim.target.y, rz = -aim.target.z;
        const rDot = rx * basisRight.x + ry * basisRight.y + rz * basisRight.z;
        const fDot = rx * basisForward.x + ry * basisForward.y + rz * basisForward.z;
        if (rDot * rDot + fDot * fDot > 1e-12) flight.azimuth = Math.atan2(fDot, rDot) - 0.18;
      }
    }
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

  orbitGestures(canvas, isBlocked, (dx, dy) => {
    const orbit = mapActive ? mapState : flight;
    orbit.azimuth -= dx;
    orbit.elevation = clamp(orbit.elevation + dy, -CAMERA_MAX_ELEVATION, CAMERA_MAX_ELEVATION);
  }, ratio => {
    if (mapActive) {
      const current = mapState.zoomByFocus[mapState.focus] ?? 1;
      mapState.zoomByFocus[mapState.focus] = clamp(current * ratio, 1e-6, 1e6);
    } else {
      if (evaActive) evaZoom = clamp(evaZoom * ratio, 4, 25);
      else flight.distance = clamp(flight.distance * ratio, 9, 27_000_000);
    }
  });

  let primaryCenter, primaryRadius;
  function clampBodies(moonPos) {
    cameraWorld.copy(absolute).add(camera.position);
    if (cameraWorld.length() < EARTH_RADIUS + 3) {
      cameraWorld.setLength(EARTH_RADIUS + 3);
      camera.position.copy(cameraWorld).sub(absolute);
    }
    if (primaryCenter) {
      lunarOffset.subVectors(cameraWorld, primaryCenter);
      if (lunarOffset.length() < primaryRadius + 3) {
        cameraWorld.copy(lunarOffset.setLength(primaryRadius + 3)).add(primaryCenter);
        camera.position.copy(cameraWorld).sub(absolute);
      }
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

    const far = Math.max(mapActive || primaryRadius > 1e8 ? 1e12 : 5.1e9, 2 * (cameraWorld.length() + mapExtent));
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return orbitDirection;
  }

  function update(position, targetHeight, map = {}, delta = 1 / 60, flightState = null, worldOut = new Vector3()) {
    absolute.set(position.x, position.y, position.z);
    const relPos = map.relative?.position ?? (map.center
      ? { x: position.x - map.center.x, y: position.y - map.center.y, z: position.z - map.center.z }
      : position);
    primaryCenter = map.center;
    primaryRadius = bodyRadius(map.relative?.dominantBody);
    const moonPos = map.moon?.position;
    const mapExtent = map.extent ?? EARTH_RADIUS;
    mapActive = Boolean(map.active);
    const fov = !mapActive && map.relative?.dominantBody === 'saturn' ? 66 : 47;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }

    if (mapActive) {
      shakeLevel = 0;
      shakeHighFreq = 0;
      const focusName = map.focus ?? 'Rocket';
      const focusPos = map.focusPosition ?? position;
      mapState.focus = focusName;
      const zoom = mapState.zoomByFocus[focusName] ?? 1;
      const halfFov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect || 1));
      const mapDistance = clamp(mapExtent * 1.22 * zoom / Math.sin(halfFov), 1000, 40 * AU * 1.22 / Math.sin(halfFov));

      target.set(focusPos.x - absolute.x, focusPos.y - absolute.y, focusPos.z - absolute.z);
      applyOrbitPose(target, NORTH_VEC, mapState.azimuth, mapState.elevation, mapDistance, moonPos, mapExtent);
      return worldOut.copy(cameraWorld);
    }

    const snap = flightState?.snapshot ?? null;
    const warp = flightState?.warp ?? 1;
    const paused = Boolean(flightState?.paused);
    const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
    if (paused || warp > RAILS_WARP_THRESHOLD || dt <= 0) {
      shakeLevel = 0;
      shakeHighFreq = 0;
    } else {
      const { intensity, heating } = computeCameraShake(snap);
      shakeLevel = intensity;
      shakeHighFreq = heating;
      shakePhase += dt;
    }

    radial.set(relPos.x, relPos.y, relPos.z);
    if (radial.lengthSq() < 1e-12) radial.set(1, 0, 0);
    else radial.normalize();

    evaActive = Boolean(snap?.eva);
    const blend = 1 - Math.exp(-8 * dt);
    evaBlend += ((evaActive ? 1 : 0) - evaBlend) * blend;
    if (evaBlend < 1e-7) evaBlend = 0;
    if (evaActive) {
      radial.copy(snap.eva.up);
      evaTarget.copy(snap.eva.position).sub(relPos).addScaledVector(radial, 1.1);
    }
    const activeUp = !evaActive && flight.mode === 'orbital' ? NORTH_VEC : radial;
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

    target.copy(radial).multiplyScalar(targetHeight).lerp(evaTarget, evaBlend);
    lastFlightDir.copy(
      applyOrbitPose(target, activeUp, flight.azimuth, evaActive ? Math.max(0.12, flight.elevation) : flight.elevation,
        flight.distance * (1 - evaBlend) + evaZoom * evaBlend, moonPos, mapExtent, true),
    );
    hasFlightDir = true;
    return worldOut.copy(cameraWorld);
  }

  return {
    camera, reset, update, cycleMode, setMode,
    getMode: () => flight.mode,
    getShakeLevel: () => shakeLevel,
    getState: () => ({ flight: { ...flight }, map: { ...mapState, zoomByFocus: { ...mapState.zoomByFocus } } }),
  };
}
