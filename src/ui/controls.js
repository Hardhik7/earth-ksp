const translationKeys = ['KeyH', 'KeyN', 'KeyI', 'KeyK', 'KeyJ', 'KeyL'];
const capturedKeys = new Set([
  ...translationKeys, 'CapsLock',
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
  'KeyZ', 'KeyX', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'KeyT',
  'KeyP', 'KeyG', 'KeyV', 'Tab', 'KeyM', 'KeyR', 'Comma', 'Period', 'F2', 'F3', 'F8',
]);
const freeCamHijacked = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'Space',
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
]);
const vehicleKeys = new Set([...freeCamHijacked, 'KeyZ', 'KeyX', 'KeyT', 'KeyP']);

export function createControls(actions) {
  const pressed = new Set(), touch = new Set();
  let commands = {};
  let touchPitch = 0, touchYaw = 0;
  function requestStage() {
    if (!actions.isStageLocked?.()) commands.stage = true;
  }
  window.addEventListener('keydown', event => {
    const tag = event.target?.tagName;
    const flightSlider = event.target?.id === 'touch-throttle';
    const padPhotoMode = event.target?.id === 'flight-launch-site' && event.code === 'F2';
    const dockingArrow = (event.code === 'ArrowUp' || event.code === 'ArrowDown') && actions.isDockingMode?.();
    if (dockingArrow && !actions.inBuilder()) event.preventDefault();
    if (!flightSlider && !padPhotoMode && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
    if (event.altKey && event.code === 'KeyL') {
      event.preventDefault();
      if (!event.repeat) {
        delete commands.stage;
        actions.toggleStageLock?.();
      }
      return;
    }
    if (actions.inBuilder()) return;
    if (event.altKey && event.code === 'F12') {
      event.preventDefault();
      if (!event.repeat) actions.toggleGodMode?.();
      return;
    }
    if (event.altKey || event.metaKey) return;
    if (event.code === 'Escape') {
      if (actions.isHudHidden?.()) {
        event.preventDefault();
        if (!event.repeat) actions.setHudHidden?.(false);
      }
      return;
    }
    if (!dockingArrow && !capturedKeys.has(event.code)) return;
    if (event.code === 'F8') {
      event.preventDefault();
      if (!event.repeat) actions.toggleFreeCam?.();
      return;
    }
    if (actions.isFreeCam?.() && freeCamHijacked.has(event.code)) return;
    if (event.code === 'Tab' && (!actions.inMap() || event.shiftKey)) return;
    if (event.code === 'KeyV' && actions.inMap()) return;
    if (event.code === 'Space' && tag === 'BUTTON') return;
    if (!dockingArrow) event.preventDefault();
    if (actions.isVehicleLost?.() && vehicleKeys.has(event.code)) return;
    pressed.add(event.code);
    if (event.repeat) return;
    if (event.code === 'F2') {
      touchPitch = touchYaw = 0;
      actions.toggleHud?.();
    }
    if (event.code === 'F3') actions.togglePerf?.();
    if (event.code === 'KeyZ') commands.throttle = 1;
    if (event.code === 'KeyX') commands.throttle = 0;
    if (event.code === 'Space') requestStage();
    if (event.code === 'KeyT') commands.toggleSas = !commands.toggleSas;
    if (event.code === 'Tab') actions.cycleFocus();
    if (event.code === 'KeyG') actions.toggleGodMode?.();
    if (event.code === 'KeyP') commands.armChutes = true;
    if (event.code === 'KeyM') actions.toggleMap();
    if (event.code === 'KeyV') actions.cycleCameraMode?.();
    if (event.code === 'KeyR') {
      if (event.shiftKey) actions.reset();
      else commands.toggleRcs = !commands.toggleRcs;
    }
    if (event.code === 'CapsLock') commands.toggleFine = !commands.toggleFine;
    if (event.code === 'Comma') actions.changeWarp(-1);
    if (event.code === 'Period') actions.changeWarp(1);
  });
  window.addEventListener('keyup', event => pressed.delete(event.code));
  window.addEventListener('blur', () => { pressed.clear(); touch.clear(); });

  const down = key => pressed.has(key) || touch.has(key);
  const axis = (positive, negative) => Number(down(positive)) - Number(down(negative));
  function read() {
    if (actions.isVehicleLost?.()) {
      pressed.clear();
      touchPitch = touchYaw = 0;
      commands = {};
    }
    const docking = Boolean(actions.isDockingMode?.());
    const axes = {
      throttleAxis: Number(pressed.has('ShiftLeft') || pressed.has('ShiftRight'))
        - Number(pressed.has('ControlLeft') || pressed.has('ControlRight')),
      pitch: (docking ? 0 : axis('KeyW', 'KeyS')) || touchPitch,
      yaw: (docking ? 0 : axis('KeyA', 'KeyD')) || touchYaw,
      roll: axis('KeyQ', 'KeyE'),
    };
    const dockDown = key => docking && pressed.has(key);
    const translationAxis = (positive, negative, dockPositive, dockNegative) =>
      Number(down(positive) || dockDown(dockPositive)) - Number(down(negative) || dockDown(dockNegative));
    // Local +X is right, +Y is nose, and +Z is top. Exhaust fires opposite translation.
    const x = translationAxis('KeyL', 'KeyJ', 'KeyA', 'KeyD');
    const y = translationAxis('KeyH', 'KeyN', 'ArrowUp', 'ArrowDown');
    const z = translationAxis('KeyK', 'KeyI', 'KeyS', 'KeyW');
    if (x || y || z) axes.translation = { x, y, z };
    if (actions.isStageLocked?.()) delete commands.stage;
    const input = { axes, commands };
    commands = {};
    return input;
  }
  return {
    read,
    setTouchTranslation(key, held) { if (held) touch.add(key); else touch.delete(key); },
    reset() { touch.clear(); pressed.clear(); touchPitch = touchYaw = 0; commands = {}; },
    setTouchAxes(pitch, yaw) { touchPitch = pitch; touchYaw = yaw; },
    setThrottle(value) { if (Number.isFinite(value)) commands.throttle = Math.max(0, Math.min(1, value)); },
    requestStage,
    cancelStage() { delete commands.stage; },
    toggleSas() { commands.toggleSas = !commands.toggleSas; },
    setSas(mode) { commands.sasMode = mode; },
    setVelocityMode(mode) { commands.velocityMode = mode; },
  };
}

