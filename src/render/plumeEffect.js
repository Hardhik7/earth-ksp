import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide,
  Group, Mesh, Quaternion, ShaderMaterial, Vector2, Vector3,
} from 'three';
import { densityAt } from '../physics/atmosphere.js';
import { EARTH_ROTATION_RATE, KARMAN_ALTITUDE, RAILS_WARP_THRESHOLD, SEA_LEVEL_DENSITY } from '../physics/constants.js';
import { altitudeOf } from '../physics/state.js';
import { PLUME_FRAGMENT_SHADER, PLUME_VERTEX_SHADER } from './shaders/plume.glsl.js';

const PALETTES = {
  kerolox: { core: [1.0, 0.90, 0.64], mid: [1.0, 0.18, 0.008], outer: [0.86, 0.04, 0.002] },
  methalox: { core: [0.82, 0.90, 1.0], mid: [0.22, 0.42, 1.0], outer: [0.46, 0.14, 0.92] },
  srb: { core: [1.0, 0.95, 0.78], mid: [1.0, 0.24, 0.012], outer: [0.90, 0.06, 0.003] },
};

const clamp01 = v => Math.max(0, Math.min(1, v));

export function computeVacuumBlend(altitude) {
  const pNorm = Math.max(0, densityAt(altitude) / SEA_LEVEL_DENSITY);
  const t = clamp01((altitude - 82_000) / (KARMAN_ALTITUDE + 6_000 - 82_000));
  const karmanFade = 1 - t * t * (3 - 2 * t);
  const confinement = Math.pow(pNorm, 0.34) * karmanFade;
  return clamp01(1 - confinement);
}

export function computePlumeParams(altitude, thrust, maxThrust, nozzleRadius) {
  const throttle = maxThrust > 0 ? clamp01(thrust / maxThrust) : 0;
  const vacuumBlend = computeVacuumBlend(altitude);
  return { throttle, vacuumBlend, length: plumeLength(throttle, vacuumBlend, maxThrust, nozzleRadius), nozzleRadius };
}

function plumeLength(throttle, vacuumBlend, maxThrust, nozzleRadius) {
  const baseLength = Math.max(6.5, nozzleRadius * 11.5 + Math.sqrt(Math.max(0, maxThrust) / 100_000) * 1.65);
  const throttleScale = throttle > 0 ? 0.16 + 0.84 * Math.pow(throttle, 0.68) : 0;
  return baseLength * throttleScale * (1 + 0.36 * vacuumBlend);
}

function createPlumeGeometry(radialSegments = 36, axialSegments = 26) {
  const rings = [
    { y: 0.05, r: 0, v: -1.0 },
    { y: 0.015, r: 0.72, v: -0.15 },
    ...Array.from({ length: axialSegments + 1 }, (_, j) => {
      const t = j / axialSegments;
      return { y: -t, r: 1, v: t };
    }),
  ];
  const cols = radialSegments + 1;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (const ring of rings) {
    for (let i = 0; i <= radialSegments; i++) {
      const u = i / radialSegments;
      const a = u * Math.PI * 2;
      positions.push(Math.cos(a) * ring.r, ring.y, Math.sin(a) * ring.r);
      uvs.push(u, ring.v);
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
  return geometry;
}

function makeLayerMaterials(uniforms) {
  return [2, 1, 0].map(layer => new ShaderMaterial({
    uniforms: { ...uniforms, uLayer: { value: layer } },
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: PLUME_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    forceSinglePass: true,
  }));
}

function createJet(geometry, shared) {
  const bend = new Vector2();
  const uniforms = {
    ...shared,
    uPlumeBend: { value: bend },
    uNozzleRadius: { value: 1 },
    uLength: { value: 10 },
    uThrottle: { value: 0 },
    uCoreColor: { value: new Color() },
    uMidColor: { value: new Color() },
    uOuterColor: { value: new Color() },
  };
  const materials = makeLayerMaterials(uniforms);
  const group = new Group();
  for (const mat of materials) {
    const mesh = new Mesh(geometry, mat);
    const layer = mat.uniforms.uLayer.value;
    mesh.renderOrder = layer === 2 ? 3.38 : layer === 1 ? 3.40 : 3.42;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { group, uniforms, materials, bend };
}

export function createPlumeEffect() {
  const group = new Group();
  const geometry = createPlumeGeometry();
  const shared = { uVacuumBlend: { value: 0 }, uTime: { value: 0 } };
  const jets = new Map();
  const airLocal = new Vector3();
  const inverse = new Quaternion();
  const target = new Vector2();
  let lastTime = NaN, vehicle;

  function update(state, warp = 1) {
    const q = state.attitude;
    group.quaternion.set(q.x, q.y, q.z, q.w);
    const reset = vehicle !== state.vehicle || state.time < lastTime;
    if (reset) {
      for (const jet of jets.values()) disposeJet(jet);
      jets.clear();
      vehicle = state.vehicle;
    }
    const dt = reset ? 1 / 60 : Math.min(0.12, state.time - lastTime);
    const damping = -Math.expm1(-10 * dt);
    lastTime = state.time;
    for (const jet of jets.values()) jet.group.visible = false;
    if (warp > RAILS_WARP_THRESHOLD || !state.engines?.length) {
      for (const jet of jets.values()) jet.bend.set(0, 0);
      return;
    }

    const pos = state.relative?.position ?? state.position;
    const altitude = state.dominantBody === 'moon' ? Infinity : altitudeOf(pos);
    const vacuumBlend = computeVacuumBlend(altitude);
    shared.uVacuumBlend.value = vacuumBlend;
    shared.uTime.value = state.time;
    airLocal.set(0, 0, 0);
    if (state.velocity && vacuumBlend < 1) {
      // The atmospheric model uses velocity relative to Earth's rotating surface.
      airLocal.set(state.velocity.x - EARTH_ROTATION_RATE * pos.z,
        state.velocity.y, state.velocity.z + EARTH_ROTATION_RATE * pos.x);
      airLocal.applyQuaternion(inverse.copy(group.quaternion).invert());
    }
    const slip = 0.003 * (1 - vacuumBlend);
    const turnX = -(state.angularVelocity?.z ?? 0);
    const turnZ = state.angularVelocity?.x ?? 0;
    const base = state.vehicle[state.activeStage].base + state.comY;
    for (const { part, thrust } of state.engines) {
      if (!(thrust > 0)) continue;
      const solid = part.type === 'srb';
      let jet = jets.get(part.key);
      if (!jet) {
        jet = createJet(geometry, shared);
        jets.set(part.key, jet);
        jet.group.name = part.key;
        group.add(jet.group);
        const tank = state.vehicle[part.section].nodes.find(p => p.type === 'tank' && p.branch === part.branch);
        const fuel = part.fuelType ?? tank?.fuelType ?? tank?.id.split('-')[0];
        const palette = solid ? PALETTES.srb : fuel === 'methalox' ? PALETTES.methalox : PALETTES.kerolox;
        const { uniforms } = jet;
        uniforms.uCoreColor.value.setRGB(...palette.core);
        uniforms.uMidColor.value.setRGB(...palette.mid);
        uniforms.uOuterColor.value.setRGB(...palette.outer);
      }
      const { uniforms, bend } = jet;

      // No gimbal angle is recorded in the snapshot. Approximate its visual response within the engine's travel.
      const gimbal = Math.tan(part.gimbal ?? 0);
      target.set(turnX, turnZ).multiplyScalar(2).clampLength(0, 1).multiplyScalar(gimbal);
      target.x += 0.38 * turnX - slip * airLocal.x;
      target.y += 0.38 * turnZ - slip * airLocal.z;
      bend.lerp(target.clampLength(0, 0.6), damping);
      if (target.lengthSq() === 0 && bend.lengthSq() < 1e-8) bend.set(0, 0);

      jet.group.visible = true;
      jet.group.position.set(part.x, part.y - part.height / 2 - base, part.z);
      const radius = part.diameter * 0.5 * (solid ? 0.85 : part.id === 'vacuum' ? 0.88 : 0.74);
      const throttle = part.thrust > 0 ? clamp01(thrust / part.thrust) : 0;
      uniforms.uNozzleRadius.value = radius;
      uniforms.uThrottle.value = throttle;
      uniforms.uLength.value = plumeLength(throttle, vacuumBlend, part.thrust, radius);
    }
    for (const jet of jets.values()) if (!jet.group.visible) jet.bend.set(0, 0);
  }

  function disposeJet(jet) {
    jet.group.removeFromParent();
    for (const material of jet.materials) material.dispose();
  }

  function dispose() {
    geometry.dispose();
    for (const jet of jets.values()) disposeJet(jet);
    jets.clear();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
