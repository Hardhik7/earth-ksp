import {
  BufferAttribute, BufferGeometry, CylinderGeometry,
  DoubleSide, FrontSide, Group, Mesh, NormalBlending,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { computeHeatingIntensity, dynamicPressure } from '../physics/atmosphere.js';
import { surfaceVelocity } from '../physics/earthFrame.js';
import { length, rotate, unit } from '../physics/vectors.js';
import { PLASMA_FRAGMENT_SHADER, PLASMA_VERTEX_SHADER } from './shaders/plasma.glsl.js';

const UP = new Vector3(0, 1, 0);
const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export { computeHeatingIntensity };

function createBowShockGeometry(radialSegments = 36, axialSegments = 24) {
  const rings = [
    { y: 0.05, r: 0, t: 0 },
    ...Array.from({ length: axialSegments + 1 }, (_, j) => {
      const t = j / axialSegments;
      return { y: -t, r: 0.28 + 0.72 * Math.pow(t, 0.42), t };
    }),
  ];
  const positions = [];
  const uvs = [];
  const indices = [];
  const cols = radialSegments + 1;
  for (const ring of rings) {
    for (let i = 0; i <= radialSegments; i++) {
      const u = i / radialSegments;
      const a = u * Math.PI * 2;
      positions.push(Math.cos(a) * ring.r, ring.y, Math.sin(a) * ring.r);
      uvs.push(u, ring.t);
    }
  }
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < radialSegments; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function layoutParts(stage) {
  if (stage.parts) return stage.parts;
  const upper = !stage.decoupler;
  return [
    { id: upper ? 'vacuum' : 'sea-level', type: 'engine', height: 2.6 },
    { id: 'kerolox-large', type: 'tank', height: stage.height - (upper ? 9.6 : 3.15) },
    upper ? { type: 'pod', height: 7 } : { type: 'decoupler', height: 0.55 },
  ].map(part => ({ ...part, diameter: stage.diameter }));
}

function addShell(group, top, bottom, height, y, material, x = 0) {
  const mesh = new Mesh(new CylinderGeometry(top, bottom, height, 28, 1, true), material);
  mesh.position.set(x, y, 0);
  mesh.renderOrder = 3.5;
  group.add(mesh);
}

function stageHeatingShell(stage, stageAbove, material) {
  const group = new Group();
  const parts = layoutParts(stage);
  let y = 0;
  for (const type of ['engine', 'tank', 'shield', 'pod', 'chutes', 'nose', 'decoupler']) {
    for (const part of parts.filter(item => item.type === type)) {
      const pad = 0.04;
      const r = (type === 'decoupler'
        ? Math.min(stage.diameter, stageAbove?.diameter ?? stage.diameter)
        : type === 'nose'
          ? Math.min(stage.diameter, parts.find(item => item.type === 'pod')?.diameter ?? stage.diameter) * 0.45
          : part.diameter) / 2;
      if (type === 'nose') addShell(group, 0.08, r * 1.03 + pad, part.height * 1.02, y + part.height * 0.5, material);
      else if (type === 'pod') {
        addShell(group, r * 0.51 + pad, r * 1.03 + pad, part.height * 0.80, y + part.height * 0.44, material);
        addShell(group, r * 0.38 + pad, r * 0.51 + pad, part.height * 0.20, y + part.height * 0.91, material);
      } else if (['tank', 'decoupler', 'shield', 'chutes'].includes(type)) {
        addShell(group, r * 1.025 + pad, r * 1.025 + pad, part.height, y + part.height * 0.5, material);
      } else if (type === 'engine') {
        addShell(group, r * 0.78 + pad, r * 0.88 + pad, part.height * 0.68, y + part.height * 0.35, material);
      }
      y += part.height;
    }
  }
  if (stage.booster) {
    const { height: h, diameter } = stage.booster;
    const r = diameter / 2;
    const offset = stage.diameter / 2 + diameter * 0.43;
    for (const x of [-offset, offset]) {
      addShell(group, 0.06, r * 1.04 + 0.03, h * 0.16, h * 0.92, material, x);
      addShell(group, r * 1.03 + 0.03, r * 1.03 + 0.03, h * 0.76, h * 0.48, material, x);
    }
  }
  return group;
}

function makeMaterial(mode, side) {
  return new ShaderMaterial({
    uniforms: {
      uFlowDirWorld: { value: new Vector3(0, 1, 0) },
      uIntensity: { value: 0 },
      uMode: { value: mode },
      uTime: { value: 0 },
    },
    vertexShader: PLASMA_VERTEX_SHADER,
    fragmentShader: PLASMA_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: NormalBlending,
    side,
  });
}

export function createPlasmaEffect() {
  const group = new Group();
  const leadingMat = makeMaterial(0, FrontSide);
  const bowMat = makeMaterial(1, DoubleSide);
  const bowGeometry = createBowShockGeometry();
  const bowMesh = new Mesh(bowGeometry, bowMat);
  bowMesh.renderOrder = 3.52;
  bowMesh.frustumCulled = false;

  const flowVec = new Vector3();
  const orient = new Quaternion();
  let leadingViews = [];
  let currentVehicle = null;

  function rebuild(vehicle) {
    for (const view of leadingViews) {
      view.traverse(item => item.geometry?.dispose());
      view.removeFromParent();
    }
    currentVehicle = vehicle;
    leadingViews = vehicle.map((stage, i) => stageHeatingShell(stage, vehicle[i + 1], leadingMat));
    group.add(...leadingViews, bowMesh);
  }

  function update(state) {
    if (currentVehicle !== state.vehicle) rebuild(state.vehicle);
    const speed = state.telemetry?.surfaceSpeed ?? length(surfaceVelocity(state));
    const q = state.telemetry?.dynamicPressure ?? dynamicPressure(state);
    const intensity = state.crashed || state.landed ? 0 : computeHeatingIntensity(speed, q);

    group.visible = intensity > 0.004;
    if (!group.visible) return;

    const { x, y, z, w } = state.attitude;
    group.position.set(0, 0, 0);
    group.quaternion.set(x, y, z, w);

    let activeHeight = 0;
    leadingViews.forEach((view, i) => {
      view.visible = i >= state.activeStage;
      view.position.y = activeHeight;
      if (view.visible) activeHeight += state.vehicle[i].height;
    });

    const airWorld = unit(surfaceVelocity(state));
    const airLocal = rotate(airWorld, { x: -x, y: -y, z: -z, w });
    flowVec.set(airLocal.x, airLocal.y, airLocal.z).normalize();
    orient.setFromUnitVectors(UP, flowVec);
    bowMesh.quaternion.copy(orient);

    const endBlend = smoothstep(-0.35, 0.35, flowVec.y);
    const activeStage = state.vehicle[state.activeStage];
    const topStage = state.vehicle.at(-1);
    const topRadius = topStage.diameter * 0.5;
    const botRadius = activeStage.diameter * 0.5;
    const tipRadius = botRadius + (topRadius - botRadius) * endBlend;
    const tipY = activeHeight * endBlend;
    const lateralScale = 1 - Math.abs(flowVec.y);
    const lateralLen = Math.hypot(flowVec.x, flowVec.z) || 1;
    bowMesh.position.set(
      (flowVec.x / lateralLen) * tipRadius * lateralScale + flowVec.x * 0.72,
      tipY + flowVec.y * 0.75,
      (flowVec.z / lateralLen) * tipRadius * lateralScale + flowVec.z * 0.72,
    );
    const wakeLength = Math.max(7.0, tipRadius * 4.4);
    bowMesh.scale.set(tipRadius * 1.42, wakeLength, tipRadius * 1.42);

    const time = state.time ?? 0;
    for (const mat of [leadingMat, bowMat]) {
      mat.uniforms.uFlowDirWorld.value.set(airWorld.x, airWorld.y, airWorld.z);
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uTime.value = time;
    }
  }

  function dispose() {
    for (const view of leadingViews) {
      view.traverse(item => item.geometry?.dispose());
      view.removeFromParent();
    }
    bowGeometry.dispose();
    leadingMat.dispose();
    bowMat.dispose();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
