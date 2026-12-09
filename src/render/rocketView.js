import { Group } from 'three';
import { partMeshes } from './partMeshes.js';
import { createCanopy } from './canopy.js';
import { placeRelative } from './floatingOrigin.js';
import { createPlasmaEffect } from './plasmaEffect.js';
import { createPlumeEffect } from './plumeEffect.js';
import { createSmokeEffect } from './smokeEffect.js';

export function createStackView(vehicle) {
  const group = new Group();
  const views = vehicle.map(stage => partMeshes(stage.nodes, { x: 0, y: stage.base, z: 0 }));
  group.add(...views);
  function stack(activeStage = 0, deployed = false, comY = 0) {
    views.forEach((view, i) => {
      view.visible = i >= activeStage;
      view.position.y = vehicle[i].base - vehicle[activeStage].base - comY;
      for (const hinge of view.userData.legs) hinge.rotation.z = deployed ? Math.acos(0.8) : 2.95;
    });
  }
  stack();
  return { group, stack };
}

export function disposeRocket(group) {
  group.traverse(item => item.geometry?.dispose());
  group.removeFromParent();
}

export function createRocketView(scene) {
  const canopy = createCanopy();
  const plume = createPlumeEffect();
  const smoke = createSmokeEffect();
  const plasma = createPlasmaEffect();
  const root = new Group();
  scene.add(root, smoke.mesh, plume.group, plasma.group, canopy.group);
  let vehicle;
  let rocket;
  let detached = [];
  const attitude = (view, q) => view.quaternion.set(q.x, q.y, q.z, q.w);

  const update = (state, sunDirection, cameraPosition, origin = state.position) => {
    if (vehicle !== state.vehicle) {
      if (rocket) disposeRocket(rocket.group);
      vehicle = state.vehicle;
      rocket = createStackView(vehicle);
      root.add(rocket.group);
    }
    placeRelative(rocket.group, state.position, origin);
    attitude(rocket.group, state.attitude);
    rocket.stack(state.activeStage, state.legsDeployed, state.comY);
    canopy.update(state);
    plume.update(state, vehicle[state.activeStage]);
    smoke.update(state, sunDirection, cameraPosition);
    plasma.update(state, rocket.group);
    for (const fx of [plume.group, plasma.group, smoke.mesh]) placeRelative(fx, state.position, origin);
    if (canopy.group.visible) canopy.group.position.add(rocket.group.position);
    while (detached.length > state.debris.length) disposeRocket(detached.pop());
    for (const [i, piece] of state.debris.entries()) {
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

  update.dispose = () => {
    if (rocket) disposeRocket(rocket.group);
    detached.forEach(disposeRocket);
    root.removeFromParent();
    canopy.dispose();
    plume.dispose();
    smoke.dispose();
    plasma.dispose();
  };

  return update;
}
