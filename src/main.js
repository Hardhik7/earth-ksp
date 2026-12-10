import { createMultiplayer } from './net/multiplayer.js';
import { createMultiplayerUi } from './ui/multiplayerUi.js';
import { compileCraft } from './rocket/assembly.js';
import { compileStack, presets } from './rocket/builder.js';
import { createRecoveryHud } from './ui/recoveryHud.js';
import './ui/recovery.css';
import { stackHeight } from './rocket/vehicle.js';
import { PHYSICS_STEP, RAILS_WARP_THRESHOLD } from './physics/constants.js';
import { createSimulation } from './physics/simulation.js';
import { createRenderer } from './render/renderer.js';
import { createHangar } from './render/hangar.js';
import { createBuilder } from './ui/builder.js';
import { createStagingStack } from './ui/stagingStack.js';
import { mapFrame } from './render/trajectory.js';
import { createControls } from './ui/controls.js';
import { createHud, setFlightHudHidden } from './ui/hud.js';
import { bindLaunchSiteSelectors } from './ui/launchSiteSelector.js';
import { createManeuverEditor } from './ui/maneuverEditor.js';
import { createNavball } from './ui/navball.js';
import { createOrbitMap } from './ui/orbitMap.js';
import { createEngineAudio } from './audio/engineAudio.js';
import {
  advanceSimTime, applyTeleport, buildCameraTeleport, buildCustomTeleport, buildPresetState, DEFAULT_CHEATS,
} from './dev/godMode.js';
import { createGodModeUi } from './dev/godModeUi.js';
import { startFlightLoop } from './flightLoop.js';
import { MOBILE_LAYOUT } from './render/graphicsSettings.js';
import { createMobileLauncher } from './ui/mobileLauncher.js';
import { createMobileControls } from './ui/mobileControls.js';
import { createRightDrawers } from './ui/rightDrawers.js';
import './ui/flight.css';

const warpRates = [1, 2, 4, 10, 50, 100, 1000, 10000, 100000];

function start() {
  const viewport = document.getElementById('viewport');
  const flight = document.getElementById('flight-interface');
  const vab = document.getElementById('vab');
  let renderer;
  let vehicle = compileCraft(presets[1].craft);
  const view = new URLSearchParams(location.search).get('view');
  let orbitStart = view === 'lunar-orbit' ? view : view === 'orbit';
  const focuses = ['Rocket', 'Earth', 'Moon'];
  let focusIndex = 0;
  let simulation;
  const multiplayer = createMultiplayer();
  const media = window.matchMedia(MOBILE_LAYOUT);
  const drawers = createRightDrawers(media, open => flight.classList.toggle('drawer-open', open));
  createMobileLauncher(media, drawers);
  const multiplayerUi = createMultiplayerUi(multiplayer, () => simulation, drawers);

  let mapView = false;
  let hudHidden = false;
  let previous = null;
  let backlog = 0;
  let warp = 1;
  let achieved = 1;
  const cheats = { ...DEFAULT_CHEATS };
  const audio = createEngineAudio();
  let stageLocked = false;
  const stageRoot = document.getElementById('staging-stack');
  let builder;
  const staging = createStagingStack(stageRoot, edit => {
    if (!vab.hidden) builder.editStages(edit);
    else {
      command({ editStage: edit });
      staging.update(simulation.snapshot(), true);
    }
  }, toggleStageLock, keys => {
    if (vab.hidden) renderer?.highlight(keys);
    else builder?.highlight(keys);
  });
  function toggleStageLock() {
    controls.cancelStage();
    stageLocked = !stageLocked;
    staging.setLocked(stageLocked);
    if (vab.hidden) command({ stageLocked });
  }

  function setHudHidden(next) {
    hudHidden = Boolean(next);
    if (hudHidden) staging.clearHover();
    setFlightHudHidden(flight, hudHidden);
  }

  function setStart(nextOrbit) {
    staging.clearHover();
    multiplayer.idle();
    orbitStart = nextOrbit;
    // The shortcut loads the equipped lander on its own, ready for a descent burn.
    const stack = nextOrbit === 'lunar-orbit' ? compileStack([presets.at(-1).stack.at(-1)], { legacyThrottleStaging: false }) : vehicle;
    simulation = createSimulation(orbitStart, stack, launchSites.value);
    simulation.mutateState(state => {
      state.cheats = { ...cheats };
      state.stageLocked = stageLocked;
      state.manualStaging = true;
    });
    focusIndex = 0;
    mapView = false;
    warp = achieved = 1;
    backlog = 0;
    previous = null;
    controls.reset();
    audio.reset();
    const height = stackHeight(simulation.snapshot().vehicle);
    renderer.resetCamera(orbitStart, nextOrbit === 'lunar-orbit' ? Math.max(16, height) : height);
    hud.hideCameraToast();
  }

  const actions = {
    toggleStageLock,
    isStageLocked: () => stageLocked,
    isVehicleLost: () => simulation?.crashed,
    inMap: () => mapView,
    isHudHidden: () => hudHidden,
    toggleHud: () => setHudHidden(!hudHidden),
    setHudHidden,
    toggleGodMode: () => godUi.toggle(),
    toggleFreeCam: () => {
      controls.reset();
      renderer?.toggleFreeCam?.();
    },
    isFreeCam: () => Boolean(renderer?.isFreeCamActive?.()),
    cycleFocus: () => { focusIndex = (focusIndex + 1) % focuses.length; },
    cycleCameraMode: () => {
      const mode = renderer?.cycleCameraMode?.();
      if (mode) hud.showCameraMode(mode);
    },
    toggleLegs: () => command({ toggleLegs: true }),
    inBuilder: () => !vab.hidden,
    reset: () => setStart(false),
    toggleMap: () => {
      mapView = !mapView;
      if (mapView) hud.hideCameraToast();
    },
    toggleMute: () => audio.setMuted(!audio.isMuted()),
    changeWarp: direction => {
      simulation.cancelBurnWarp();
      const index = Math.max(0, Math.min(warpRates.length - 1, warpRates.indexOf(warp) + direction));
      warp = Math.min(warpRates[index], simulation.warpLimit());
    },
  };
  const controls = createControls(actions);
  const mobileHud = createMobileControls(media, controls, actions);
  const { toggleSas, setSas, setVelocityMode } = controls;
  const hud = createHud({ setStart, ...actions, toggleSas, setSas, setVelocityMode });
  const navball = createNavball(document.getElementById('attitude-ball'));
  const mapHud = createOrbitMap((point, origin) => renderer.project(point, origin));
  function doTeleport(patch, resetCam = true) {
    if (!simulation) return;
    simulation.mutateState(state => applyTeleport(state, patch));
    warp = achieved = 1;
    backlog = 0;
    previous = null;
    mapView = false;
    controls.reset();
    if (resetCam && renderer) {
      const height = stackHeight(simulation.snapshot().vehicle);
      renderer.resetCamera(patch.dominantBody === 'moon' ? 'lunar-orbit' : !patch.landed, height);
    }
  }
  const rail = flight.querySelector('.flight-rail');
  const godUi = createGodModeUi(rail, {
    onPreset: id => {
      const snapshot = simulation.snapshot();
      doTeleport(buildPresetState(id, snapshot.time, undefined, snapshot.selectedLaunchSiteId));
    },
    onCustomTeleport: opts => doTeleport(buildCustomTeleport(opts, simulation.snapshot().time)),
    onCheatChange: (key, value) => {
      cheats[key] = value;
      simulation?.mutateState(state => {
        state.cheats = { ...cheats };
        if (key === 'infiniteFuel' && value) {
          const i = state.activeStage;
          if (state.vehicle[i]?.tank?.capacity > 0 && state.fuel[i] <= 0) state.fuel[i] = state.vehicle[i].tank.capacity;
        }
      });
    },
    onAdvanceTime: dt => simulation?.mutateState(state => advanceSimTime(state, dt)),
    onToggleFreeCam: () => actions.toggleFreeCam(),
    onTeleportToCamera: () => {
      if (!renderer?.isFreeCamActive?.()) return;
      doTeleport(buildCameraTeleport(renderer.getFreeCamPosition(), simulation.snapshot().time), false);
    },
  }, drawers);
  function command(input) {
    const armed = simulation.burnWarpArmed;
    simulation.applyCommands(input);
    if (armed && !simulation.burnWarpArmed) warp = 1;
  }
  const maneuverHud = createManeuverEditor(command, () => {
    if (simulation.burnWarpArmed) {
      simulation.cancelBurnWarp();
      warp = 1;
    } else if (simulation.armBurnWarp()) warp = warpRates.at(-1);
  });
  function openFlight(nextOrbit) {
    staging.clearHover();
    vab.hidden = true;
    rail.append(stageRoot);
    viewport.hidden = flight.hidden = false;
    setHudHidden(false);
    renderer ??= createRenderer(viewport, epoch => {
      if (mapView) command({ nodeEpoch: epoch });
    }, actions.inBuilder);
    setStart(nextOrbit);
    flight.focus({ preventScroll: true });
  }
  builder = createBuilder(vab, createHangar, built => {
    vehicle = built;
    openFlight(false);
  }, staging.update);
  const launchSites = bindLaunchSiteSelectors(document.getElementById('flight-launch-site'), vab.querySelector('.launch-site-select'));
  vab.append(stageRoot);
  staging.revealNext();
  function openVab() {
    staging.clearHover();
    renderer?.clearPeers();
    multiplayer.idle();
    setHudHidden(false);
    viewport.hidden = flight.hidden = true;
    vab.hidden = false;
    vab.append(stageRoot);
    builder.refreshStages();
    staging.revealNext();
    controls.reset();
    audio.silence();
    document.querySelector('.vab-go:not(:disabled)')?.focus({ preventScroll: true });
  }
  document.getElementById('open-vab').addEventListener('click', openVab);
  const recoveryHud = createRecoveryHud(() => command({ armChutes: true }), actions.reset, openVab);
  if (orbitStart) openFlight(orbitStart);
  function tick(now) {
    if (!vab.hidden) return;
    const elapsed = previous !== null ? (now - previous) / 1000 : 0;
    backlog += elapsed;
    previous = now;
    const { axes, commands } = controls.read();
    command(commands);
    if (simulation.burnWarpArmed && simulation.warpLimit(axes) !== Infinity) {
      simulation.cancelBurnWarp();
      warp = 1;
    }
    warp = Math.min(warp, simulation.warpLimit(axes));
    if (warp > 1 && warp <= RAILS_WARP_THRESHOLD && simulation.approachingEvent()) warp = 1;
    const deadline = performance.now() + 7;
    let simulated = 0;
    while (performance.now() < deadline) {
      if (warp > RAILS_WARP_THRESHOLD) {
        if (backlog < PHYSICS_STEP) break;
        const armed = simulation.burnWarpArmed;
        const duration = simulation.advanceRails(PHYSICS_STEP * warp, axes);
        simulated += duration;
        backlog -= duration / warp;
        if (simulation.warpInterrupted || (armed && !simulation.burnWarpArmed)) warp = 1;
        else if (duration < PHYSICS_STEP * warp - 1e-8) warp = RAILS_WARP_THRESHOLD;
        warp = Math.min(warp, simulation.warpLimit(axes));
      } else {
        const cost = PHYSICS_STEP / warp;
        if (backlog < cost) break;
        simulation.step(axes);
        simulated += PHYSICS_STEP;
        backlog -= cost;
      }
    }
    if (elapsed > 0) achieved += (simulated / elapsed - achieved) * (1 - Math.exp(-3 * elapsed));
    const snapshot = simulation.snapshot();
    multiplayer.update(snapshot, warp, now);
    if (document.hidden) return;
    const peers = multiplayer.roster(snapshot.time);
    multiplayerUi(peers, now);
    mobileHud(snapshot, now);
    const map = mapFrame(snapshot, mapView, focuses[focusIndex]);
    const paused = document.hidden || !vab.hidden;
    audio.update(snapshot, { warp, inBuilder: !vab.hidden });
    renderer.draw(snapshot, map, Math.min(elapsed || PHYSICS_STEP, 0.1), { warp, paused, peers, hudHidden });
    mapHud(map, snapshot);
    maneuverHud(snapshot, map, simulation.warpLimit() === Infinity, simulation.burnWarpArmed);
    recoveryHud(snapshot);
    navball(snapshot, peers.find(p => p.peerId === multiplayer.targetId));
    if (!hudHidden) staging.update(snapshot, true);
    hud(snapshot, { orbitStart, mapView, warp, achieved: backlog > 0.12 ? achieved : null, muted: audio.isMuted() });
    godUi.sync(snapshot.cheats ?? cheats, snapshot.time, Boolean(renderer?.isFreeCamActive?.()), renderer?.getFreeCamSpeedLabel?.() ?? '50 m/s');
  }
  startFlightLoop(tick, () => {
    previous = null;
    if (document.hidden) audio.silence();
  }, multiplayer);
}

try {
  start();
} catch (error) {
  const notice = document.getElementById('error');
  notice.hidden = false;
  notice.textContent = 'The 3D view could not start. Check that WebGL 2 is available in your browser.';
  console.error(error);
}
