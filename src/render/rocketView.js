import { createCryoEffect } from './cryoEffect.js';
import { createRcsEffect } from './rcsEffect.js';
import { Group } from 'three';
import { RAILS_WARP_THRESHOLD, SURFACE_GRAVITY } from '../physics/constants.js';
import { partMeshes } from './partMeshes.js';
import { createCanopy } from './canopy.js';
import { placeRelative } from './floatingOrigin.js';
import { createPlasmaEffect } from './plasmaEffect.js';
import { computeVehicleExtent } from './plasmaGeometry.js';
import { createPlumeEffect } from './plumeEffect.js';
import { createSmokeEffect } from './smokeEffect.js';

export function highlightStack(group, keys) {
  const highlights = group.userData.highlightMaterials ??= new Map();
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    const original = mesh.userData.originalMaterial ??= mesh.material;
    if (!keys.has(mesh.userData.partKey)) { mesh.material = original; return; }
    if (!highlights.has(original)) {
      const bright = original.clone();
      bright.emissive.setHex(0x39e9a0);
      highlights.set(original, bright);
    }
    mesh.material = highlights.get(original);
  });
}

export function createStackView(vehicle) {
  const group = new Group();
  const views = vehicle.map(stage => partMeshes(stage.nodes, { x: 0, y: stage.base, z: 0 }));
  group.add(...views);
  group.traverse(item => { if (item.isMesh) item.castShadow = true; });
  function stack(activeStage = 0, deployed = false, comY = 0) {
    for (let i = 0; i < views.length; i++) {
      const view = views[i];
      view.visible = i >= activeStage;
      view.position.y = vehicle[i].base - vehicle[activeStage].base - comY;
      for (const hinge of view.userData.legs) hinge.rotation.z = deployed ? Math.acos(0.8) : 2.95;
    }
  }
  stack();
  return { group, stack };
}

export function disposeRocket(group) {
  // Part finishes and their canvas maps are shared across VAB, flight and peers.
  // Geometry and highlight clones belong to this view.
  const highlights = group.userData.highlightMaterials;
  if (highlights) {
    for (const material of highlights.values()) material.dispose();
    highlights.clear();
  }
  group.traverse(item => item.geometry?.dispose());
  group.removeFromParent();
}

function updateVibration(group, attitude, state, { paused, warp = 1 }) {
  const solidThrust = state.solidThrust ?? 0;
  const thrust = (state.liquidThrust ?? 0) + solidThrust;
  if (paused || warp > RAILS_WARP_THRESHOLD || state.crashed || thrust <= 0) {
    group.position.set(0, 0, 0);
    return;
  }

  const twr = thrust / (state.wetMass * SURFACE_GRAVITY);
  const { radius } = computeVehicleExtent(state.vehicle, state.activeStage);
  const radiusScale = Math.max(0.85, Math.min(1.2, 0.9 + 0.05 * radius));
  const solidScale = 1 + 0.2 * solidThrust / thrust;
  const amplitude = Math.min(0.035, (0.008 + 0.019 * Math.min(1, twr / 2)) * radiusScale * solidScale);
  const t = state.time;
  group.position.set(
    amplitude * (0.45 * Math.sin(t * 91) + 0.25 * Math.cos(t * 143 + 0.7)),
    amplitude * (0.22 * Math.sin(t * 103 + 1.5) + 0.13 * Math.cos(t * 159)),
    amplitude * (0.38 * Math.cos(t * 83 + 0.4) + 0.24 * Math.sin(t * 127 + 1.2)),
  ).applyQuaternion(attitude);
}

export function createRocketView(scene) {
  const cryo = createCryoEffect();
  const canopy = createCanopy();
  const plume = createPlumeEffect();
  const smoke = createSmokeEffect();
  const plasma = createPlasmaEffect();
  const root = new Group();
  const visual = new Group();
  root.add(visual);
  visual.add(plume.group, plasma.group, canopy.group);
  scene.add(root, smoke.mesh, cryo.group);
  let keys = new Set();
  let vehicle;
  let rocket, rcs;
  let detached = [];
  const attitude = (view, q) => view.quaternion.set(q.x, q.y, q.z, q.w);

  const update = (state, sunDirection, cameraPosition, origin = state.position, options = {}, mapActive = false) => {
    if (vehicle !== state.vehicle) {
      if (rocket) disposeRocket(rocket.group);
      rcs?.dispose();
      vehicle = state.vehicle;
      rcs = createRcsEffect(vehicle);
      visual.add(rcs.group);
      rocket = createStackView(vehicle);
      visual.add(rocket.group);
      highlightStack(rocket.group, keys);
    }
    placeRelative(root, state.position, origin);
    attitude(rocket.group, state.attitude);
    rcs.update(state, mapActive);
    updateVibration(visual, rocket.group.quaternion, state, options);
    rocket.stack(state.activeStage, state.legsDeployed, state.comY);
    rocket.group.visible = !state.crashed;
    cryo.update(state, origin, cameraPosition, mapActive, options.warp, sunDirection);
    canopy.update(state);
    plume.update(state, options.warp);
    smoke.update(state, sunDirection, cameraPosition, origin, visual.position);
    plasma.update(state, rocket.group);
    while (detached.length > state.debris.length) disposeRocket(detached.pop());
    for (let i = 0; i < state.debris.length; i++) {
      const piece = state.debris[i];
      let view = detached[i];
      if (view?.userData.nodes !== piece.nodes) {
        if (view) disposeRocket(view);
        view = detached[i] = partMeshes(piece.nodes, piece.pivot);
        view.userData.nodes = piece.nodes;
        for (const hinge of view.userData.legs) hinge.rotation.z = piece.legsDeployed ? Math.acos(0.8) : 2.95;
        scene.add(view);
      }
      attitude(view, piece.attitude);
      placeRelative(view, piece.position, origin);
    }
  };

  update.setQuality = quality => { cryo.setQuality(quality); plume.setLayers(quality.plumeLayers); };
  update.highlight = next => { keys = next; if (rocket) highlightStack(rocket.group, keys); };
  update.dispose = () => {
    if (rocket) disposeRocket(rocket.group);
    rcs?.dispose();
    detached.forEach(disposeRocket);
    root.removeFromParent();
    cryo.dispose();
    canopy.dispose();
    plume.dispose();
    smoke.dispose();
    plasma.dispose();
  };

  return update;
}
