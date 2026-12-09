import {
  AdditiveBlending, Color, DoubleSide, FrontSide, Group,
  PointLight, ShaderMaterial, Vector3,
} from 'three';
import { computeHeatingIntensity, dynamicPressure } from '../physics/atmosphere.js';
import { surfaceVelocity } from '../physics/earthFrame.js';
import { length, rotate, unit, vec } from '../physics/vectors.js';
import {
  computeVehicleExtent, createConformalMirror,
  stageHeatingShell, syncConformalMirror,
} from './plasmaGeometry.js';
import { createPlasmaSparks } from './plasmaSparks.js';
import { PLASMA_FRAGMENT_SHADER, PLASMA_VERTEX_SHADER } from './shaders/plasma.glsl.js';

const LIGHT_COOL = new Color(0xff5214);
const LIGHT_HOT = new Color(0xffb468);
const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export { computeHeatingIntensity };

function makeMaterial(mode, side, normalOffset = 0) {
  return new ShaderMaterial({
    uniforms: {
      uAirflowDir: { value: new Vector3(0, 1, 0) },
      uIntensity: { value: 0 },
      uOrbital: { value: 0 },
      uMode: { value: mode },
      uTime: { value: 0 },
      uNormalOffset: { value: normalOffset },
      uWakeLength: { value: 16 },
    },
    vertexShader: PLASMA_VERTEX_SHADER,
    fragmentShader: PLASMA_FRAGMENT_SHADER,
    transparent: true,
    premultipliedAlpha: false,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side,
  });
}

function readAblatorAmount(state) {
  if (Array.isArray(state.ablator)) return state.ablator[state.activeStage];
  if (typeof state.ablator === 'number') return state.ablator;
  if (typeof state.ablatorMass === 'number') return state.ablatorMass;
  if (typeof state.telemetry?.ablator === 'number') return state.telemetry.ablator;
  const stage = state.vehicle?.[state.activeStage];
  const shield = stage?.parts?.find(p => p.type === 'shield');
  return typeof shield?.ablator === 'number' ? shield.ablator : null;
}

export function createPlasmaEffect() {
  const group = new Group();
  const conformalMat = makeMaterial(0, FrontSide, 0.055);
  const sheathMat = makeMaterial(1, DoubleSide, 0.20);
  const innerWakeMat = makeMaterial(2, DoubleSide, 0.24);
  const outerWakeMat = makeMaterial(3, DoubleSide, 0.48);
  const allMaterials = [conformalMat, sheathMat, innerWakeMat, outerWakeMat];

  const plasmaLight = new PointLight(0xff7728, 0, 42, 1.5);
  plasmaLight.visible = false;

  const sparks = createPlasmaSparks();
  group.add(plasmaLight, sparks.mesh);

  const flowVec = new Vector3();
  let conformalContainer = null;
  let mirrorPairs = null;
  let fallbackViews = [];
  let currentVehicle = null;
  let currentRocketGroup = null;
  let prevTime = null;
  let prevAblator = null;

  function clearConformal() {
    if (conformalContainer) {
      conformalContainer.removeFromParent();
      conformalContainer = null;
    }
    mirrorPairs = null;
    for (const view of fallbackViews) {
      const seen = new Set();
      view.traverse(item => {
        if (item.geometry && !seen.has(item.geometry)) {
          seen.add(item.geometry);
          item.geometry.dispose();
        }
      });
      view.removeFromParent();
    }
    fallbackViews = [];
  }

  function rebuildConformal(vehicle, rocketGroup) {
    clearConformal();
    currentVehicle = vehicle;
    currentRocketGroup = rocketGroup;
    if (rocketGroup) {
      const mirror = createConformalMirror(rocketGroup, allMaterials);
      conformalContainer = mirror.group;
      mirrorPairs = mirror.pairs;
      group.add(conformalContainer);
    } else {
      fallbackViews = vehicle.map((stage, i) => stageHeatingShell(stage, vehicle[i + 1], allMaterials));
      group.add(...fallbackViews);
    }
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

  function update(state, rocketGroup = null) {
    if (currentVehicle !== state.vehicle || currentRocketGroup !== rocketGroup) {
      rebuildConformal(state.vehicle, rocketGroup);
    }
    const time = state.time ?? 0;
    const dt = prevTime === null || time < prevTime ? 0 : time - prevTime;
    prevTime = time;

    const surfVel = surfaceVelocity(state);
    const speed = state.telemetry?.surfaceSpeed ?? length(surfVel);
    const q = state.telemetry?.dynamicPressure ?? dynamicPressure(state);
    const rawIntensity = state.crashed || state.landed ? 0 : computeHeatingIntensity(speed, q);
    const speedGate = smoothstep(1050, 1850, speed);
    const intensity = rawIntensity * speedGate;
    const orbital = smoothstep(3500, 5600, speed);
    const ablationBoost = computeAblationBoost(state, dt);

    const { x, y, z, w } = state.attitude;
    const attitude = { x, y, z, w };
    group.position.set(0, 0, 0);
    group.quaternion.set(x, y, z, w).normalize();
    sparks.mesh.quaternion.copy(group.quaternion).invert();

    const airWorld = speed > 1e-4 ? unit(surfVel) : vec(0, 1, 0);
    const plasmaVisible = intensity > 0.004;

    if (!plasmaVisible) {
      if (conformalContainer) conformalContainer.visible = false;
      fallbackViews.forEach(view => { view.visible = false; });
      plasmaLight.visible = false;
      plasmaLight.intensity = 0;

      if (sparks.getActiveCount() > 0) {
        sparks.update(state, {
          airWorld, intensity: 0, orbital, ablationBoost: 0, speed,
        });
      }
      group.visible = sparks.getActiveCount() > 0;
      return;
    }

    const airLocal = rotate(airWorld, { x: -x, y: -y, z: -z, w });
    flowVec.set(airLocal.x, airLocal.y, airLocal.z);
    if (flowVec.lengthSq() > 1e-8) flowVec.normalize();
    else flowVec.set(0, 1, 0);

    if (conformalContainer) {
      conformalContainer.visible = true;
      syncConformalMirror(mirrorPairs);
    } else {
      let stackY = -(state.comY ?? 0);
      fallbackViews.forEach((view, i) => {
        const active = i >= state.activeStage;
        view.visible = active;
        view.position.y = stackY;
        if (active) stackY += state.vehicle[i].height;
      });
    }

    const { centerY, radius, height } = computeVehicleExtent(state.vehicle, state.activeStage);

    sparks.update(state, {
      airWorld,
      flowLocal: { x: flowVec.x, y: flowVec.y, z: flowVec.z },
      attitude,
      radius,
      height,
      intensity,
      orbital,
      ablationBoost,
      speed,
    });

    group.visible = true;
    plasmaLight.visible = true;
    plasmaLight.position.set(
      flowVec.x * (radius + 1.5),
      centerY - (state.comY ?? 0) + flowVec.y * (height * 0.42 + 1.2),
      flowVec.z * (radius + 1.5),
    );
    const flicker = 0.86 + 0.14 * (
      0.55 * Math.sin(time * 47.0) + 0.30 * Math.sin(time * 83.0 + 1.7) + 0.15 * Math.sin(time * 131.0 + 0.4)
    );
    plasmaLight.color.copy(LIGHT_COOL).lerp(LIGHT_HOT, clamp01(intensity * 0.75 + orbital * 0.25));
    plasmaLight.distance = Math.max(28, height * 1.8 + radius * 8);
    plasmaLight.intensity = (3.2 + 15.0 * intensity * intensity) * (0.9 + 0.25 * orbital) * flicker;

    const craftSpan = Math.max(height, radius * 3);
    const wakeLength = Math.min(260, Math.max(12, craftSpan * (1.2 + (4.5 + 3.0 * orbital) * Math.pow(intensity, 0.75))));

    conformalMat.uniforms.uNormalOffset.value = Math.min(0.07, Math.max(0.04, radius * 0.032));
    sheathMat.uniforms.uNormalOffset.value = Math.min(0.28, Math.max(0.14, radius * (0.09 + 0.04 * intensity)));
    innerWakeMat.uniforms.uNormalOffset.value = Math.max(0.16, radius * 0.14);
    outerWakeMat.uniforms.uNormalOffset.value = Math.max(0.32, radius * 0.30);

    for (const mat of allMaterials) {
      mat.uniforms.uAirflowDir.value.set(airWorld.x, airWorld.y, airWorld.z);
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uOrbital.value = orbital;
      mat.uniforms.uTime.value = time;
      mat.uniforms.uWakeLength.value = wakeLength;
    }
  }

  function dispose() {
    clearConformal();
    allMaterials.forEach(mat => mat.dispose());
    sparks.dispose();
    plasmaLight.removeFromParent();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
