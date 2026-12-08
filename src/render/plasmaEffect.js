import {
  AdditiveBlending, Color, DoubleSide, FrontSide, Group, Mesh, PointLight, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { computeHeatingIntensity, dynamicPressure } from '../physics/atmosphere.js';
import { surfaceVelocity } from '../physics/earthFrame.js';
import { length, rotate, unit, vec } from '../physics/vectors.js';
import { createBowCapGeometry, createWakeGeometry, stageHeatingShell } from './plasmaGeometry.js';
import { createPlasmaSparks } from './plasmaSparks.js';
import { PLASMA_FRAGMENT_SHADER, PLASMA_VERTEX_SHADER } from './shaders/plasma.glsl.js';

const UP = new Vector3(0, 1, 0);
const LIGHT_COOL = new Color(0xff5214);
const LIGHT_HOT = new Color(0xffa458);
const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export { computeHeatingIntensity };

function makeMaterial(mode, side) {
  return new ShaderMaterial({
    uniforms: {
      uFlowDirWorld: { value: new Vector3(0, 1, 0) },
      uIntensity: { value: 0 },
      uOrbital: { value: 0 },
      uMode: { value: mode },
      uTime: { value: 0 },
    },
    vertexShader: PLASMA_VERTEX_SHADER,
    fragmentShader: PLASMA_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side,
  });
}

function readAblatorAmount(state) {
  if (typeof state.ablator === 'number') return state.ablator;
  if (typeof state.ablatorMass === 'number') return state.ablatorMass;
  if (typeof state.telemetry?.ablator === 'number') return state.telemetry.ablator;
  const stage = state.vehicle?.[state.activeStage];
  const shield = stage?.parts?.find(p => p.type === 'shield');
  return typeof shield?.ablator === 'number' ? shield.ablator : null;
}

export function createPlasmaEffect() {
  const group = new Group();
  const leadingMat = makeMaterial(0, FrontSide);
  const bowCapMat = makeMaterial(1, DoubleSide);
  const innerWakeMat = makeMaterial(2, DoubleSide);
  const outerWakeMat = makeMaterial(3, DoubleSide);
  const allMaterials = [leadingMat, bowCapMat, innerWakeMat, outerWakeMat];

  const bowCapGeometry = createBowCapGeometry();
  const wakeGeometry = createWakeGeometry();

  const outerWakeMesh = new Mesh(wakeGeometry, outerWakeMat);
  outerWakeMesh.renderOrder = 3.52;
  outerWakeMesh.frustumCulled = false;

  const innerWakeMesh = new Mesh(wakeGeometry, innerWakeMat);
  innerWakeMesh.renderOrder = 3.54;
  innerWakeMesh.frustumCulled = false;

  const bowCapMesh = new Mesh(bowCapGeometry, bowCapMat);
  bowCapMesh.renderOrder = 3.56;
  bowCapMesh.frustumCulled = false;

  const plasmaLight = new PointLight(0xff7728, 0, 35, 1.6);
  plasmaLight.visible = false;

  const sparks = createPlasmaSparks();
  group.add(outerWakeMesh, innerWakeMesh, bowCapMesh, plasmaLight, sparks.mesh);

  const flowVec = new Vector3();
  const orient = new Quaternion();
  let leadingViews = [];
  let currentVehicle = null;
  let prevTime = null;
  let prevAblator = null;

  function rebuild(vehicle) {
    for (const view of leadingViews) {
      view.traverse(item => item.geometry?.dispose());
      view.removeFromParent();
    }
    currentVehicle = vehicle;
    leadingViews = vehicle.map((stage, i) => stageHeatingShell(stage, vehicle[i + 1], leadingMat));
    group.add(...leadingViews);
    sparks.reset();
    prevAblator = null;
  }

  function computeAblationBoost(state, dt) {
    let boost = 0;
    if (state.burningUp || state.burnup || state.thermal?.burningUp || state.telemetry?.burningUp) boost += 1.45;
    const rate = state.ablationRate ?? state.telemetry?.ablationRate ?? state.thermal?.ablationRate ?? 0;
    if (rate > 0) boost += clamp01(rate / 8) * 1.1;
    const ablator = readAblatorAmount(state);
    if (dt > 0 && prevAblator !== null && ablator !== null && ablator < prevAblator) {
      boost += clamp01(((prevAblator - ablator) / dt) / 5) * 1.0;
    }
    prevAblator = ablator;
    const thermalLoad = state.thermalLoad ?? state.telemetry?.thermalLoad ?? 0;
    if (thermalLoad > 0.55) boost += smoothstep(0.55, 0.98, thermalLoad) * 0.95;
    return Math.min(2.4, boost);
  }

  function update(state) {
    if (currentVehicle !== state.vehicle) rebuild(state.vehicle);
    const time = state.time ?? 0;
    const dt = prevTime === null || time < prevTime ? 0 : time - prevTime;
    prevTime = time;

    const surfVel = surfaceVelocity(state);
    const speed = state.telemetry?.surfaceSpeed ?? length(surfVel);
    const q = state.telemetry?.dynamicPressure ?? dynamicPressure(state);
    const rawIntensity = state.crashed || state.landed ? 0 : computeHeatingIntensity(speed, q);
    const speedGate = smoothstep(1050, 1850, speed);
    const intensity = rawIntensity * speedGate;
    const orbital = smoothstep(3600, 6800, speed);
    const ablationBoost = computeAblationBoost(state, dt);

    const { x, y, z, w } = state.attitude;
    group.position.set(0, 0, 0);
    group.quaternion.set(x, y, z, w).normalize();
    sparks.mesh.quaternion.copy(group.quaternion).invert();

    let activeHeight = 0;
    for (let i = 0; i < state.vehicle.length; i++) {
      if (i >= state.activeStage) activeHeight += state.vehicle[i].height;
    }

    const airWorld = speed > 1e-4 ? unit(surfVel) : vec(0, 1, 0);
    const airLocal = rotate(airWorld, { x: -x, y: -y, z: -z, w });
    flowVec.set(airLocal.x, airLocal.y, airLocal.z);
    if (flowVec.lengthSq() > 1e-8) flowVec.normalize();
    else flowVec.set(0, 1, 0);

    const endBlend = smoothstep(-0.35, 0.35, flowVec.y);
    const activeStage = state.vehicle[state.activeStage];
    const topStage = state.vehicle.at(-1);
    const botRadius = activeStage.diameter * 0.5;
    const topRadius = Math.max(topStage.diameter * 0.5, botRadius * 0.55);
    const tipRadius = botRadius + (topRadius - botRadius) * endBlend;
    const tipY = activeHeight * endBlend;
    const lateralScale = 1 - Math.abs(flowVec.y);
    const lateralLen = Math.hypot(flowVec.x, flowVec.z) || 1;

    const rimLocal = {
      x: (flowVec.x / lateralLen) * tipRadius * lateralScale,
      y: tipY,
      z: (flowVec.z / lateralLen) * tipRadius * lateralScale,
    };
    const rimCenterWorld = rotate(rimLocal, { x, y, z, w });

    sparks.update(state, { airWorld, rimCenterWorld, tipRadius, intensity, orbital, ablationBoost, speed });

    const plasmaVisible = intensity > 0.004;
    bowCapMesh.visible = plasmaVisible;
    innerWakeMesh.visible = plasmaVisible;
    outerWakeMesh.visible = plasmaVisible;

    let stackY = 0;
    leadingViews.forEach((view, i) => {
      const active = i >= state.activeStage;
      view.visible = plasmaVisible && active;
      view.position.y = stackY;
      if (active) stackY += state.vehicle[i].height;
    });

    if (!plasmaVisible) {
      plasmaLight.visible = false;
      plasmaLight.intensity = 0;
      group.visible = sparks.getActiveCount() > 0;
      return;
    }

    group.visible = true;
    orient.setFromUnitVectors(UP, flowVec);

    const bowShift = -tipRadius * 0.22;
    const bx = rimLocal.x + flowVec.x * bowShift;
    const by = rimLocal.y + flowVec.y * bowShift;
    const bz = rimLocal.z + flowVec.z * bowShift;

    const capR = tipRadius * (1.36 + 0.14 * intensity);
    const capY = tipRadius * (1.28 + 0.12 * intensity);
    bowCapMesh.quaternion.copy(orient);
    bowCapMesh.position.set(bx, by, bz);
    bowCapMesh.scale.set(capR, capY, capR);

    const craftLen = Math.max(activeHeight, tipRadius * 2.5);
    const wakeMult = 3.0 + (14.0 + 8.0 * orbital) * Math.pow(intensity, 0.75);
    const wakeLength = Math.min(480, Math.max(12, craftLen * wakeMult));

    innerWakeMesh.quaternion.copy(orient);
    innerWakeMesh.position.set(bx, by, bz);
    innerWakeMesh.scale.set(tipRadius * 1.24, wakeLength * 0.78, tipRadius * 1.24);

    outerWakeMesh.quaternion.copy(orient);
    outerWakeMesh.position.set(bx, by, bz);
    outerWakeMesh.scale.set(tipRadius * 1.66, wakeLength, tipRadius * 1.66);

    const lightStandOff = tipRadius * 0.95 + 1.1;
    plasmaLight.visible = true;
    plasmaLight.position.set(
      rimLocal.x + flowVec.x * lightStandOff,
      rimLocal.y + flowVec.y * lightStandOff,
      rimLocal.z + flowVec.z * lightStandOff,
    );
    const flicker = 0.85 + 0.15 * (
      0.55 * Math.sin(time * 47.0) + 0.30 * Math.sin(time * 83.0 + 1.7) + 0.15 * Math.sin(time * 131.0 + 0.4)
    );
    plasmaLight.color.copy(LIGHT_COOL).lerp(LIGHT_HOT, clamp01(intensity * 0.75 + orbital * 0.25));
    plasmaLight.distance = Math.max(24, tipRadius * 14);
    plasmaLight.intensity = (2.5 + 14.5 * intensity * intensity) * (0.9 + 0.25 * orbital) * flicker;

    for (const mat of allMaterials) {
      mat.uniforms.uFlowDirWorld.value.set(airWorld.x, airWorld.y, airWorld.z);
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uOrbital.value = orbital;
      mat.uniforms.uTime.value = time;
    }
  }

  function dispose() {
    for (const view of leadingViews) {
      view.traverse(item => item.geometry?.dispose());
      view.removeFromParent();
    }
    bowCapGeometry.dispose();
    wakeGeometry.dispose();
    allMaterials.forEach(mat => mat.dispose());
    sparks.dispose();
    plasmaLight.removeFromParent();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
