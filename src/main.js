import { createMissionsHud } from './ui/missionsHud.js';
import { createFlagStore } from './physics/flagSites.js';
import { createEvaHud } from './ui/evaHud.js';
import { bindStation } from './ui/stationButton.js';
import { createMultiplayer } from './net/multiplayer.js';
import { createMultiplayerUi } from './ui/multiplayerUi.js';
import { compileCraft } from './rocket/assembly.js';
import { compileStack, presets } from './rocket/builder.js';
import { createRecoveryHud } from './ui/recoveryHud.js';
import './ui/recovery.css';
import { stackHeight } from './rocket/vehicle.js';
import { PHYSICS_STEP } from './physics/constants.js';
import { isOrbitPreset } from './physics/orbitPresets.js';
import { createSimulation } from './physics/simulation.js';
import { createRenderer } from './render/renderer.js';
import { createHangar } from './render/hangar.js';
import { createBuilder } from './ui/builder.js';
import { createStagingStack } from './ui/stagingStack.js';
import { mapFrame } from './render/trajectory.js';
import { createDockingUi } from './ui/dockingUi.js';
import { createControls } from './ui/controls.js';
import { createHud, setFlightHudHidden } from './ui/hud.js';
import { createPerfHud } from './ui/perfHud.js';
import { bindLaunchSiteSelectors } from './ui/launchSiteSelector.js';
import { createManeuverEditor } from './ui/maneuverEditor.js';
import { createNavball } from './ui/navball.js';
import { createOrbitMap } from './ui/orbitMap.js';
import { createEngineAudio } from './audio/engineAudio.js';
import { applyTeleport, DEFAULT_CHEATS } from './dev/godMode.js';
import { bindGodUi } from './dev/flightGodUi.js';
import { alignFlight, changeWarp, flyFrame, relocateOnPad } from './flightStep.js';
import { createWarpVoteUi, avoidOccupiedPad } from './ui/warpVoteUi.js';
import { startFlightLoop } from './flightLoop.js';
import { MOBILE_LAYOUT } from './render/graphicsSettings.js';
import { createMobileLauncher } from './ui/mobileLauncher.js';
import { createMobileControls } from './ui/mobileControls.js';
import { createRightDrawers } from './ui/rightDrawers.js';
import { createMobileFlightHud } from './ui/mobileFlightHud.js';
import './ui/flight.css';
function start() {
  const viewport = document.getElementById('viewport');
  const flight = document.getElementById('flight-interface');
  const vab = document.getElementById('vab');
  const missions = createMissionsHud(flight);
  let renderer, builder, simulation, stageLocked = false;
  let vehicle = compileCraft(presets[1].craft);
  const view = new URLSearchParams(location.search).get('view');
  let orbitStart = isOrbitPreset(view) ? (view === 'orbit' ? true : view) : false;
  const focuses = ['Rocket', 'Earth', 'Moon', 'Sun', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  let focusIndex = 0;
  const multiplayer = createMultiplayer();
  const media = window.matchMedia(MOBILE_LAYOUT);
  const drawers = createRightDrawers(media, open => flight.classList.toggle('drawer-open', open));
  createMobileLauncher(media, drawers);
  const multiplayerUi = createMultiplayerUi(multiplayer, () => simulation, drawers);
  let mapView = false, hudHidden = false, previous = null, backlog = 0, warp = 1, achieved = 1;
  const cheats = { ...DEFAULT_CHEATS };
  const audio = createEngineAudio();
  const stageRoot = document.getElementById('staging-stack');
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
  function onPad(callback) {
    const pad = launchSites.value;
    if (multiplayer.room) multiplayer.room.spawn(pad, () => { launchSites.selectPad(pad); callback(); });
    else callback();
  }
  function setStart(nextOrbit) {
    if (!nextOrbit) return onPad(() => startVehicle(false));
    startVehicle(nextOrbit);
  }
  function startVehicle(nextOrbit) {
    staging.clearHover();
    if (!multiplayer.room) multiplayer.idle();
    else if (multiplayer.room.warpRate > 1 || multiplayer.room.activeVote) multiplayer.room.stop();
    missions.beginFlight(!nextOrbit);
    orbitStart = nextOrbit;
    phoneHud.reset();
    const stack = nextOrbit === 'lunar-orbit' ? compileStack([presets.at(-1).stack.at(-1)], { legacyThrottleStaging: false }) : vehicle;
    simulation = createSimulation(orbitStart, nextOrbit === 'rendezvous' && !multiplayer.targetId ? undefined : stack, launchSites.value);
    simulation.targets.trackPeers(multiplayer.sampleTarget);
    simulation.mutateState(state => {
      state.cheats = { ...cheats };
      state.stageLocked = stageLocked;
      state.manualStaging = true;
    });
    if (multiplayer.room) alignFlight(simulation, multiplayer.room.clockTime);
    if (nextOrbit === 'rendezvous') {
      const peer = multiplayer.targetId ? multiplayer.sampleTarget(simulation.time, {}) : null;
      simulation.setupRendezvous(peer && !peer.landed ? peer : null);
    }
    focusIndex = 0; mapView = false; warp = achieved = 1; backlog = 0; previous = null;
    controls.reset(); audio.reset();
    const snap = simulation.snapshot();
    const height = stackHeight(snap.vehicle);
    renderer.resetCamera(orbitStart, nextOrbit === 'lunar-orbit' ? Math.max(16, height) : height,
      snap.targetRelative ? { radial: snap.relative.position, target: snap.targetRelative.position } : null);
    hud.hideCameraToast();
  }
  const actions = {
    toggleStageLock,
    isStageLocked: () => stageLocked,
    isVehicleLost: () => simulation?.crashed,
    isDockingMode: () => simulation?.dockingMode,
    inMap: () => mapView,
    isHudHidden: () => hudHidden,
    toggleHud: () => setHudHidden(!hudHidden),
    togglePerf: () => perfHud.toggle(),
    setHudHidden,
    toggleGodMode: () => godUi.toggle(),
    toggleFreeCam: () => {
      if (simulation?.onEva) return;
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
      if (simulation?.onEva) return;
      mapView = !mapView;
      if (mapView) hud.hideCameraToast();
    },
    toggleMute: () => audio.setMuted(!audio.isMuted()),
    changeWarp: direction => { warp = changeWarp(simulation, multiplayer, warp, direction); },
  };
  const controls = createControls(actions);
  let storage;
  try { storage = window.localStorage; } catch { /* Storage may be unavailable in private windows. */ }
  const flagStore = createFlagStore(storage);
  const evaHud = createEvaHud(flight, () => simulation, flagStore, () => {
    controls.reset(); mapView = false; renderer?.exitFreeCam(); warp = 1;
  }, missions.flag);
  const perfHud = createPerfHud(() => renderer?.getPerfInfo?.());
  const dockingHud = createDockingUi(controls, command, actions, media);
  const mobileHud = createMobileControls(media, controls, actions);
  const phoneHud = createMobileFlightHud(flight, controls, drawers, { ...actions, online: () => !!multiplayer.room });
  const hud = createHud({ setStart, ...actions, toggleSas: controls.toggleSas, setSas: controls.setSas, setVelocityMode: controls.setVelocityMode });
  const stationHud = bindStation(multiplayer, () => simulation);
  const navball = createNavball(document.getElementById('attitude-ball'));
  const mapHud = createOrbitMap((point, origin) => renderer.project(point, origin), name => { focusIndex = focuses.indexOf(name); });
  function doTeleport(patch, resetCam = true) {
    if (!simulation) return;
    if (multiplayer.room) multiplayer.room.stop();
    missions.beginFlight(false);
    simulation.mutateState(state => applyTeleport(state, patch));
    warp = achieved = 1; backlog = 0; previous = null; mapView = false;
    controls.reset();
    if (resetCam && renderer) {
      const height = stackHeight(simulation.snapshot().vehicle);
      renderer.resetCamera(patch.dominantBody === 'moon' ? 'lunar-orbit' : !patch.landed, height);
    }
  }
  const rail = flight.querySelector('.flight-rail');
  const godUi = bindGodUi(rail, () => simulation, doTeleport, cheats, actions, () => renderer, drawers, multiplayer);
  function command(input) {
    const armed = simulation.burnWarpArmed;
    if (input.throttle > 0 && (multiplayer.room?.warpRate > 1 || multiplayer.room?.activeVote)) multiplayer.room.stop();
    simulation.applyCommands(input);
    if (armed && !simulation.burnWarpArmed) {
      multiplayer.room?.stop();
      warp = 1;
    }
  }
  const maneuverHud = createManeuverEditor(command, () => {
    if (simulation.burnWarpArmed) {
      simulation.cancelBurnWarp();
      multiplayer.room?.stop();
      warp = 1;
    } else if (simulation.armBurnWarp()) {
      if (multiplayer.room) multiplayer.room.propose(simulation.maxRailsRate);
      else warp = simulation.maxRailsRate;
    }
  });
  function openFlight(nextOrbit) {
    staging.clearHover();
    builder.active(false);
    vab.hidden = true;
    rail.append(stageRoot);
    viewport.hidden = flight.hidden = false;
    setHudHidden(false);
    renderer ??= createRenderer(viewport, epoch => {
      if (mapView) command({ nodeEpoch: epoch });
    }, actions.inBuilder, flagStore, { ...phoneHud.navSphere, aim: navTarget => command({ navTarget }) });
    if (nextOrbit !== undefined) startVehicle(nextOrbit);
    previous = null;
    flight.focus({ preventScroll: true });
  }
  builder = createBuilder(vab, createHangar, built => {
    onPad(() => { vehicle = built; openFlight(false); });
  }, staging.update, () => simulation ? openFlight() : onPad(() => openFlight(false)));
  const launchSites = bindLaunchSiteSelectors(document.getElementById('flight-launch-site'), vab.querySelector('.launch-site-select'));
  vab.append(stageRoot);
  staging.revealNext();
  function openVab() {
    staging.clearHover();
    phoneHud.reset();
    renderer?.clearPeers();
    multiplayer.idle();
    setHudHidden(false);
    viewport.hidden = flight.hidden = true;
    vab.hidden = false;
    builder.active(true);
    vab.append(stageRoot);
    builder.refreshStages();
    staging.revealNext();
    controls.reset();
    audio.silence();
    vab.querySelector('.phone-vab .mv-edge [data-mobile="parts"], .mobile-vab:not(.phone-vab) .mv-tools button, .vab:not(.mobile-vab) .vab-go:not(:disabled)')?.focus({ preventScroll: true });
  }
  document.getElementById('open-vab').addEventListener('click', openVab);
  const recoveryHud = createRecoveryHud(() => command({ armChutes: true }), actions.reset, openVab);
  const voteUi = createWarpVoteUi(multiplayer, launchSites, vab);
  let previousRoom, previousGeneration;
  if (orbitStart) openFlight(orbitStart);
  function tick(now) {
    const room = multiplayer.room;
    room?.tick();
    voteUi();
    if (!vab.hidden) { room?.idle(); return; }
    const elapsed = previous !== null ? (now - previous) / 1000 : 0;
    const paused = phoneHud.isPaused();
    if (!paused) backlog += elapsed;
    previous = now;
    const { axes, commands } = controls.read();
    phoneHud.applyAxes(axes);
    if (simulation.onEva) axes.evaInput = evaHud.input();
    const cameraBasis = mapView ? null : renderer?.getCameraBasis?.();
    if (cameraBasis) axes.cameraBasis = cameraBasis;
    command(commands);
    const frame = paused ? { warp, backlog, simulated: 0 } : flyFrame(simulation, axes, warp, backlog, room, elapsed, room && (previousRoom !== room || previousGeneration !== room.syncGeneration));
    if (room && warp > 1 && room.warpRate === 1) simulation.cancelBurnWarp();
    previousRoom = room;
    previousGeneration = room?.syncGeneration;
    ({warp, backlog} = frame);
    if (elapsed > 0) achieved += (frame.simulated / elapsed - achieved) * (1 - Math.exp(-3 * elapsed));
    const snapshot = simulation.snapshot();
    missions.update(snapshot, now);
    multiplayer.update(snapshot, warp, now, Math.min(simulation.warpLimit(), simulation.maxRailsRate));
    if (room?.localPad) avoidOccupiedPad(room, snapshot, id => { launchSites.selectPad(id); relocateOnPad(simulation, id); }, openVab);
    if (document.hidden) return;
    const peers = multiplayer.roster(snapshot.time);
    multiplayerUi(peers, now);
    if (snapshot.station) peers.push(snapshot.station);
    stationHud(snapshot); evaHud.update(snapshot);
    mobileHud(snapshot, now);
    dockingHud(snapshot, cameraBasis);
    const map = mapFrame(snapshot, mapView, focuses[focusIndex]);
    if (paused) audio.silence();
    else audio.update(snapshot, { warp, inBuilder: !vab.hidden });
    const rendered = renderer.draw(snapshot, map, Math.min(elapsed || PHYSICS_STEP, 0.1), { warp, paused, peers, hudHidden, now });
    if (rendered) perfHud.frame(now);
    mapHud(map, snapshot);
    maneuverHud(snapshot, map, simulation.warpLimit() === Infinity, simulation.burnWarpArmed);
    recoveryHud(snapshot);
    navball(snapshot);
    if (!hudHidden) staging.update(snapshot, true);
    hud(snapshot, { orbitStart, mapView, warp, achieved: backlog > 0.12 ? achieved : null, muted: audio.isMuted() });
    phoneHud(snapshot, now);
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
