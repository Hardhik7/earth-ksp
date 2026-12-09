import { CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { createCanopy } from './canopy.js';
import { placeRelative } from './floatingOrigin.js';
import { createPlasmaEffect } from './plasmaEffect.js';
import { createPlumeEffect } from './plumeEffect.js';
import { createSmokeEffect } from './smokeEffect.js';

const paint = (color, metalness = 0.15) => new MeshStandardMaterial({ color, metalness, roughness: 0.48 });
const ivory = paint(0xe3ece8);
const graphite = paint(0x20303c);
const steel = paint(0x889da7, 0.55);
const amber = paint(0xe88a3b);
const teal = paint(0x358d87);
const windowPaint = paint(0x315a75, 0.6);

function cylinder(group, top, bottom, height, y, material, x = 0) {
  const mesh = new Mesh(new CylinderGeometry(top, bottom, height, 32), material);
  mesh.position.set(x, y, 0);
  group.add(mesh);
  return mesh;
}

function partView(group, part, base, radius) {
  const { height: h, type } = part;
  const y = f => base + h * f;
  const body = (a, b, size, center, material) =>
    cylinder(group, radius * a, radius * b, h * size, y(center), material);
  if (type === 'engine') {
    body(0.92, 0.92, 0.34, 0.83, graphite);
    body(0.38, part.id === 'vacuum' ? 0.9 : 0.71, 0.68, 0.35, steel);
    body(0.73, 0.76, 0.085, 0.06, graphite);
  } else if (type === 'tank') {
    body(1, 1, 1, 0.5, ivory);
    body(1.013, 1.013, 0.07, 0.91, part.id.startsWith('methalox') ? teal : amber);
    for (const band of [0.07, 0.23, 0.76, 0.97]) body(1.007, 1.007, 0.012, band, steel);
  } else if (type === 'shield') {
    body(1, 0.89, 1, 0.5, graphite);
  } else if (type === 'chutes') {
    body(0.81, 1, 1, 0.5, amber);
  } else if (type === 'pod') {
    body(0.49, 1, 0.78, 0.44, ivory);
    body(0.36, 0.49, 0.18, 0.91, graphite);
    body(1.009, 1.009, 0.06, 0.03, graphite);
    body(0.59, 0.67, 0.105, 0.62, windowPaint);
  } else if (type === 'decoupler') {
    body(1, 1, 1, 0.5, graphite);
    body(1.025, 1.025, 0.35, 0.5, amber);
  } else if (type === 'nose') {
    body(0.05, 1, 1, 0.5, ivory);
    body(0.96, 1.01, 0.06, 0.03, steel);
  }
}

function layout(stage) {
  if (stage.parts) return stage.parts;
  const upper = !stage.decoupler;
  return [
    { id: upper ? 'vacuum' : 'sea-level', type: 'engine', height: 2.6 },
    { id: 'kerolox-large', type: 'tank', height: stage.height - (upper ? 9.6 : 3.15) },
    upper ? { type: 'pod', height: 7 } : { type: 'decoupler', height: 0.55 },
  ].map(part => ({ ...part, diameter: stage.diameter }));
}

const boosterOffset = stage => stage.diameter / 2 + stage.booster.diameter * 0.43;

function stageView(stage, stageAbove) {
  const group = new Group();
  const parts = layout(stage);
  const types = ['engine', 'tank', 'shield', 'pod', 'chutes', 'nose', 'decoupler'];
  let height = 0;
  for (const type of types) {
    for (const part of parts.filter(item => item.type === type)) {
      const radius = (type === 'decoupler' ? Math.min(stage.diameter, stageAbove?.diameter ?? stage.diameter)
        : type === 'nose' ? Math.min(stage.diameter, parts.find(item => item.type === 'pod')?.diameter ?? stage.diameter) * 0.45
          : part.diameter) / 2;
      partView(group, part, height, radius);
      height += part.height;
    }
  }
  if (stage.legs) {
    group.userData.legs = Array.from({ length: 4 }, (_, i) => {
      const mount = new Group();
      mount.rotation.y = i * Math.PI / 2 + Math.PI / 4;
      group.add(mount);
      const hinge = new Group();
      const reach = Math.max(2, stage.diameter * 0.67);
      hinge.position.set(stage.legs.diameter / 2, reach * 0.8 + 0.1, 0);
      mount.add(hinge);
      cylinder(hinge, 0.085, 0.07, reach, -reach / 2, steel);
      cylinder(hinge, 0.23, 0.33, 0.16, -reach, graphite);
      hinge.rotation.z = 2.95;
      return hinge;
    });
  }
  if (stage.booster) {
    const { height: h, diameter } = stage.booster;
    const r = diameter / 2;
    const offset = boosterOffset(stage);
    for (const x of [-offset, offset]) {
      cylinder(group, r, r, h * 0.77, h * 0.48, ivory, x);
      cylinder(group, 0.035, r, h * 0.13, h * 0.93, amber, x);
      cylinder(group, r * 0.68, r * 0.87, h * 0.10, h * 0.05, graphite, x);
      cylinder(group, r * 1.03, r * 1.03, h * 0.07, h * 0.24, graphite, x);
    }
  }
  return group;
}

export function createStackView(vehicle) {
  const group = new Group();
  const views = vehicle.map((stage, i) => stageView(stage, vehicle[i + 1]));
  group.add(...views);
  function stack(activeStage = 0, deployed = false) {
    let height = 0;
    views.forEach((view, i) => {
      view.visible = i >= activeStage;
      for (const hinge of view.userData.legs ?? []) hinge.rotation.z = deployed ? Math.acos(0.8) : 2.95;
      view.position.y = height;
      if (view.visible) height += vehicle[i].height;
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
  let vehicle;
  let rocket;
  let detached = [];
  const attitude = (view, q) => view.quaternion.set(q.x, q.y, q.z, q.w);

  const update = (state, sunDirection, cameraPosition, origin = state.position) => {
    if (vehicle !== state.vehicle) {
      if (rocket) disposeRocket(rocket.group);
      detached.forEach(disposeRocket);
      smoke.mesh.removeFromParent();
      plume.group.removeFromParent();
      plasma.group.removeFromParent();
      vehicle = state.vehicle;
      rocket = createStackView(vehicle);
      detached = vehicle.slice(0, -1).map((stage, i) => stageView(stage, vehicle[i + 1]));
      scene.add(rocket.group, ...detached, smoke.mesh, plume.group, plasma.group, canopy.group);
    }
    placeRelative(rocket.group, state.position, origin);
    attitude(rocket.group, state.attitude);
    rocket.stack(state.activeStage, state.legsDeployed);
    canopy.update(state);
    plume.update(state, vehicle[state.activeStage]);
    smoke.update(state, sunDirection, cameraPosition);
    plasma.update(state, rocket.group);
    for (const fx of [canopy.group, plume.group, plasma.group, smoke.mesh]) placeRelative(fx, state.position, origin);
    detached.forEach(view => { view.visible = false; });
    for (const piece of state.debris) {
      const view = detached[piece.stage];
      view.visible = true;
      attitude(view, piece.attitude);
      placeRelative(view, piece.position, origin);
    }
  };

  update.dispose = () => {
    if (rocket) disposeRocket(rocket.group);
    detached.forEach(disposeRocket);
    canopy.dispose();
    plume.dispose();
    smoke.dispose();
    plasma.dispose();
  };

  return update;
}
