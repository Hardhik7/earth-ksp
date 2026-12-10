import { Vector3 } from 'three';
import { EARTH_RADIUS, MOON_RADIUS, MOON_SOI } from '../physics/constants.js';
import { buildOrbitBasis } from './camera.js';

export const FREE_CAM_MIN_SPEED = 2;
export const FREE_CAM_MAX_SPEED = 50_000_000;
export const FREE_CAM_BOOST = 8;
export const FREE_CAM_MAX_PITCH = 88 * Math.PI / 180;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function formatFreeCamSpeed(speed) {
  if (speed >= 1_000_000) return `${(speed / 1000).toFixed(0)} km/s`;
  if (speed >= 1_000) return `${(speed / 1000).toFixed(1)} km/s`;
  if (speed >= 10) return `${speed.toFixed(0)} m/s`;
  return `${speed.toFixed(1)} m/s`;
}

export function localUpAt(pos, moonPos = null, out = new Vector3()) {
  const [px, py, pz] = pos;
  if (moonPos) {
    const mx = px - moonPos.x;
    const my = py - moonPos.y;
    const mz = pz - moonPos.z;
    const mDist = Math.hypot(mx, my, mz);
    if (mDist > 1e-6 && mDist < MOON_SOI) return out.set(mx / mDist, my / mDist, mz / mDist);
  }
  const eDist = Math.hypot(px, py, pz);
  if (eDist > 1e-6 && eDist < EARTH_RADIUS * 12) return out.set(px / eDist, py / eDist, pz / eDist);
  return out.set(0, 1, 0);
}

function movementScratch() {
  const look = new Vector3(), up = new Vector3();
  return { look, up, right: new Vector3(), forward: new Vector3(),
    strafeRight: new Vector3(), move: new Vector3(), result: { look, up } };
}

/**
 * Pure Float64 Free-Cam movement & basis calculation.
 * @param {{ position: number[], yaw: number, pitch: number, speed: number }} state
 * @param {{ forward?: number, strafe?: number, up?: number, boost?: boolean }} input
 * @param {number} dt
 * @param {{ x: number, y: number, z: number } | null} moonPos
 */
export function computeFreeCamStep(state, input, dt, moonPos = null, scratch = movementScratch()) {
  const safePitch = clamp(state.pitch, -FREE_CAM_MAX_PITCH, FREE_CAM_MAX_PITCH);
  state.pitch = safePitch;
  const { right, up, forward, look, strafeRight, move } = scratch;
  localUpAt(state.position, moonPos, up);
  buildOrbitBasis(up, right, forward, up);

  const cosP = Math.cos(safePitch);
  const sinP = Math.sin(safePitch);
  const cosY = Math.cos(state.yaw);
  const sinY = Math.sin(state.yaw);

  look.copy(right).multiplyScalar(cosP * cosY)
    .addScaledVector(forward, cosP * sinY)
    .addScaledVector(up, sinP)
    .normalize();
  strafeRight.crossVectors(look, up).normalize();

  move.set(0, 0, 0)
    .addScaledVector(look, input.forward ?? 0)
    .addScaledVector(strafeRight, input.strafe ?? 0)
    .addScaledVector(up, input.up ?? 0);

  const moveLen = move.length();
  if (moveLen > 1e-8 && dt > 0) {
    move.divideScalar(moveLen);
    const effectiveSpeed = state.speed * (input.boost ? FREE_CAM_BOOST : 1);
    const step = effectiveSpeed * dt;
    state.position[0] += move.x * step;
    state.position[1] += move.y * step;
    state.position[2] += move.z * step;
  }

  // Prevent clipping underground while allowing 2 m skims above Earth or Moon.
  const eDist = Math.hypot(state.position[0], state.position[1], state.position[2]);
  const eMin = EARTH_RADIUS + 0.5;
  if (eDist > 1e-6 && eDist < eMin) {
    const scale = eMin / eDist;
    state.position[0] *= scale;
    state.position[1] *= scale;
    state.position[2] *= scale;
  }
  if (moonPos) {
    const mx = state.position[0] - moonPos.x;
    const my = state.position[1] - moonPos.y;
    const mz = state.position[2] - moonPos.z;
    const mDist = Math.hypot(mx, my, mz);
    const mMin = MOON_RADIUS + 0.5;
    if (mDist > 1e-6 && mDist < mMin) {
      const scale = mMin / mDist;
      state.position[0] = moonPos.x + mx * scale;
      state.position[1] = moonPos.y + my * scale;
      state.position[2] = moonPos.z + mz * scale;
    }
  }

  return scratch.result;
}

const isTypingTarget = target => {
  const tag = target?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

export function createFreeCamera(canvas, isBlocked = () => false) {
  const state = {
    active: false,
    position: [EARTH_RADIUS + 100, 0, 0],
    yaw: 0,
    pitch: 0,
    speed: 50,
  };
  const scratch = movementScratch();
  const pressed = new Set();
  let drag = null;

  function enter(camWorldPos, lookDir, moonPos = null) {
    state.position = [camWorldPos.x, camWorldPos.y, camWorldPos.z];
    const upVec = localUpAt(state.position, moonPos);
    const { right, up, forward } = buildOrbitBasis(upVec);
    const dir = new Vector3(lookDir.x, lookDir.y, lookDir.z).normalize();
    state.pitch = clamp(Math.asin(clamp(dir.dot(up), -1, 1)), -FREE_CAM_MAX_PITCH, FREE_CAM_MAX_PITCH);
    const rx = dir.dot(right);
    const fy = dir.dot(forward);
    state.yaw = rx * rx + fy * fy > 1e-10 ? Math.atan2(fy, rx) : 0;
    state.active = true;
    pressed.clear();
    drag = null;
  }

  function exit() {
    state.active = false;
    pressed.clear();
    drag = null;
    canvas.classList?.remove('dragging');
  }

  const hijackedCodes = new Set([
    'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'Space',
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'BracketLeft', 'BracketRight',
  ]);

  window.addEventListener('keydown', event => {
    if (!state.active || isBlocked() || isTypingTarget(event.target)) return;
    if (!hijackedCodes.has(event.code)) return;
    event.preventDefault();
    pressed.add(event.code);
    if (event.code === 'BracketRight') state.speed = clamp(state.speed * 1.5, FREE_CAM_MIN_SPEED, FREE_CAM_MAX_SPEED);
    if (event.code === 'BracketLeft') state.speed = clamp(state.speed / 1.5, FREE_CAM_MIN_SPEED, FREE_CAM_MAX_SPEED);
  });
  window.addEventListener('keyup', event => pressed.delete(event.code));
  window.addEventListener('blur', () => { pressed.clear(); drag = null; });

  canvas.addEventListener('pointerdown', event => {
    if (!state.active || event.isPrimary === false || (event.button ?? 0) !== 0) return;
    canvas.setPointerCapture?.(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
    canvas.classList?.add('dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (!state.active || !drag || event.isPrimary === false) return;
    const dx = (event.clientX - drag.x) * 0.0045;
    const dy = (event.clientY - drag.y) * 0.0045;
    state.yaw -= dx;
    state.pitch = clamp(state.pitch - dy, -FREE_CAM_MAX_PITCH, FREE_CAM_MAX_PITCH);
    drag = { x: event.clientX, y: event.clientY };
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    canvas.classList?.remove('dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  canvas.addEventListener('wheel', event => {
    if (!state.active) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 500 : 1);
    const ratio = Math.exp(-pixels * 0.0025);
    state.speed = clamp(state.speed * ratio, FREE_CAM_MIN_SPEED, FREE_CAM_MAX_SPEED);
  }, { passive: false });

  function update(dt, camera, moonPos = null) {
    const axis = (pos, neg) => Number(pressed.has(pos)) - Number(pressed.has(neg));
    const input = {
      forward: axis('KeyW', 'KeyS'),
      strafe: axis('KeyD', 'KeyA'),
      up: Number(pressed.has('KeyE') || pressed.has('Space')) - Number(pressed.has('KeyQ') || pressed.has('ControlLeft') || pressed.has('ControlRight')),
      boost: pressed.has('ShiftLeft') || pressed.has('ShiftRight'),
    };
    const { look, up } = computeFreeCamStep(state, input, Math.min(Math.max(dt, 0), 0.1), moonPos, scratch);
    camera.position.set(0, 0, 0);
    camera.up.copy(up);
    camera.lookAt(look);
    camera.updateMatrixWorld();

    const camDist = Math.hypot(state.position[0], state.position[1], state.position[2]);
    const far = Math.max(5.1e9, 2 * (camDist + EARTH_RADIUS));
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return { x: state.position[0], y: state.position[1], z: state.position[2] };
  }

  return {
    enter,
    exit,
    update,
    isActive: () => state.active,
    getPosition: () => [...state.position],
    getSpeed: () => state.speed,
    getSpeedLabel: () => formatFreeCamSpeed(state.speed),
  };
}
