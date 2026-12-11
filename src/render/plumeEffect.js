import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide,
  Group, Mesh, NormalBlending, Quaternion, ShaderMaterial, Vector2, Vector3,
} from 'three';
import { densityAt } from '../physics/atmosphere.js';
import { KARMAN_ALTITUDE, PHYSICS_STEP, RAILS_WARP_THRESHOLD, SEA_LEVEL_DENSITY } from '../physics/constants.js';
import { surfaceVelocity } from '../physics/earthFrame.js';
import { altitudeOf } from '../physics/state.js';
import { PLUME_FRAGMENT_SHADER, PLUME_VERTEX_SHADER } from './shaders/plume.glsl.js';

const PALETTES = {
  kerolox: { core: [1.0, 0.90, 0.64], mid: [1.0, 0.18, 0.008], outer: [0.86, 0.04, 0.002] },
  methalox: { core: [0.82, 0.90, 1.0], mid: [0.22, 0.42, 1.0], outer: [0.46, 0.14, 0.92] },
  srb: { core: [1.0, 0.95, 0.78], mid: [1.0, 0.24, 0.012], outer: [0.90, 0.06, 0.003] },
};

const clamp01 = v => Math.max(0, Math.min(1, v));
const finite = v => Number.isFinite(v) ? v : 0;

export function computeVacuumBlend(altitude, body) {
  const pNorm = Math.max(0, densityAt(altitude, body) / SEA_LEVEL_DENSITY);
  const t = clamp01((altitude - 82_000) / (KARMAN_ALTITUDE + 6_000 - 82_000));
  const karmanFade = 1 - t * t * (3 - 2 * t);
  const confinement = Math.pow(pNorm, 0.34) * karmanFade;
  return clamp01(1 - confinement);
}

export function computePlumeParams(altitude, thrust, maxThrust, nozzleRadius, out = {}, body) {
  const throttle = maxThrust > 0 ? clamp01(thrust / maxThrust) : 0;
  const vacuumBlend = computeVacuumBlend(altitude, body);
  const baseLength = Math.max(6.5, nozzleRadius * 11.5 + Math.sqrt(Math.max(0, maxThrust) / 100_000) * 1.65);
  const throttleScale = throttle > 0 ? 0.16 + 0.84 * Math.pow(throttle, 0.68) : 0;
  const length = baseLength * throttleScale * (1 + 0.36 * vacuumBlend);
  out.throttle = throttle;
  out.vacuumBlend = vacuumBlend;
  out.length = length;
  out.nozzleRadius = nozzleRadius;
  return out;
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

function makeLayerMaterials(palette, bend) {
  return [2, 1, 0].map(layer => new ShaderMaterial({
    uniforms: {
      uNozzleRadius: { value: 1 },
      uLength: { value: 10 },
      uVacuumBlend: { value: 0 },
      uLayer: { value: layer },
      uThrottle: { value: 0 },
      uTime: { value: 0 },
      uPlumeBend: { value: bend },
      uCoreColor: { value: new Color(...palette.core) },
      uMidColor: { value: new Color(...palette.mid) },
      uOuterColor: { value: new Color(...palette.outer) },
    },
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: PLUME_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: layer === 0 ? AdditiveBlending : NormalBlending,
    side: DoubleSide,
  }));
}

function updateMaterials(materials, params, time, palette) {
  for (const mat of materials) {
    mat.uniforms.uNozzleRadius.value = params.nozzleRadius;
    mat.uniforms.uLength.value = params.length;
    mat.uniforms.uVacuumBlend.value = params.vacuumBlend;
    mat.uniforms.uThrottle.value = params.throttle;
    mat.uniforms.uTime.value = time;
    mat.uniforms.uCoreColor.value.setRGB(...palette.core);
    mat.uniforms.uMidColor.value.setRGB(...palette.mid);
    mat.uniforms.uOuterColor.value.setRGB(...palette.outer);
  }
}

function createJet(geometry, materials) {
  const group = new Group();
  for (const mat of materials) {
    const mesh = new Mesh(geometry, mat);
    const layer = mat.uniforms.uLayer.value;
    mesh.renderOrder = layer === 2 ? 3.38 : layer === 1 ? 3.40 : 3.42;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

export function createPlumeEffect() {
  const group = new Group();
  const geometry = createPlumeGeometry();
  const jets = [], noEngines = [];
  let layers = 3;
  function applyLayers(jet) {
    for (const mesh of jet.children) mesh.visible = mesh.material.uniforms.uLayer.value < layers;
  }
  const params = {};
  const airLocal = new Vector3();
  const inverseAttitude = new Quaternion();
  const targetBend = new Vector2();
  let lastTime, lastVehicle;

  function update(state, warp = 1) {
    const q = state.attitude;
    const time = finite(state.time);
    group.quaternion.set(q.x, q.y, q.z, q.w);
    const altitude = state.dominantBody === 'moon' ? Infinity : altitudeOf(state.relative?.position ?? state.position, state.dominantBody);
    const engines = state.engines ?? noEngines;
    const bendEnabled = engines.length > 0 && !state.landed && !state.crashed && warp <= RAILS_WARP_THRESHOLD;
    const fresh = lastTime === undefined || lastVehicle !== state.vehicle || time < lastTime;
    const dt = fresh ? PHYSICS_STEP : Math.min(0.1, time - lastTime);
    const follow = -Math.expm1(-12 * dt);
    lastVehicle = state.vehicle;
    lastTime = time;

    const rate = state.angularVelocity;
    // The plume lags the direction of travel of the local -Y exhaust axis.
    const turnX = Math.tanh(-2 * finite(rate?.z));
    const turnZ = Math.tanh(2 * finite(rate?.x));
    airLocal.set(0, 0, 0);
    const airFrame = state.relative ?? state;
    const airWeight = Math.sqrt(Math.max(0, finite(densityAt(altitude, state.dominantBody))) / SEA_LEVEL_DENSITY);
    if (bendEnabled && airWeight > 0 && airFrame.velocity) {
      inverseAttitude.copy(group.quaternion).invert();
      airLocal.copy(surfaceVelocity(airFrame)).applyQuaternion(inverseAttitude);
    }
    const slipX = 0.24 * airWeight * Math.tanh(finite(airLocal.x) / 85);
    const slipZ = 0.24 * airWeight * Math.tanh(finite(airLocal.z) / 85);

    for (let index = engines.length; index < jets.length; index++) {
      jets[index].group.visible = false;
      jets[index].bend.set(0, 0);
    }
    for (let index = 0; index < engines.length; index++) {
      const { part, thrust } = engines[index];
      const stage = state.vehicle[part.section];
      const tank = stage.nodes.find(p => p.type === 'tank' && p.branch === part.branch);
      const solid = part.type === 'srb';
      const palette = solid ? PALETTES.srb : tank?.id.startsWith('methalox') ? PALETTES.methalox : PALETTES.kerolox;
      if (!jets[index]) {
        const bend = new Vector2();
        const materials = makeLayerMaterials(palette, bend);
        const jet = createJet(geometry, materials);
        applyLayers(jet);
        group.add(jet);
        jets[index] = { materials, bend, group: jet };
      }
      const jet = jets[index];
      if (fresh || jet.group.name !== part.key || !bendEnabled || !(thrust > 0)) jet.bend.set(0, 0);
      jet.group.visible = true;
      jet.group.name = part.key;
      const base = state.vehicle[state.activeStage].base + state.comY;
      jet.group.position.set(part.x, part.y - part.height / 2 - base, part.z);
      const radius = part.diameter * 0.5 * (solid ? 0.85 : part.id === 'vacuum' ? 0.88 : 0.74);
      if (bendEnabled && thrust > 0) {
        // Infer a visual nozzle deflection from the steering rate and this engine's gimbal range.
        const leverSign = part.y < base ? 1 : -1;
        const gimbal = clamp01(finite(part.gimbal)) * 1.3 * leverSign;
        const steering = 0.27 + gimbal;
        targetBend.set(steering * turnX - slipX, steering * turnZ - slipZ).clampLength(0, 0.45);
        jet.bend.lerp(targetBend, follow);
      }
      updateMaterials(jet.materials, computePlumeParams(altitude, thrust, part.thrust, radius, params, state.dominantBody), time, palette);
    }
  }

  function dispose() {
    geometry.dispose();
    for (const jet of jets) jet.materials.forEach(mat => mat.dispose());
    group.removeFromParent();
  }

  function setLayers(count) {
    layers = count;
    for (const jet of jets) applyLayers(jet.group);
  }
  return { group, update, dispose, setLayers };
}
