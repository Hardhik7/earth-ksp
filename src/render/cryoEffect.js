import {
  BufferGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group,
  InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { RAILS_WARP_THRESHOLD, SURFACE_GRAVITY } from '../physics/constants.js';
import { CRYO_FRAGMENT_SHADER, CRYO_VERTEX_SHADER } from './shaders/cryo.glsl.js';

const MAX_ALTITUDE = 350;
const ICE_COUNT = 240;
const MIST_COUNT = 100;
const forward = new Vector3(0, 0, 1);
const defaultCamera = new Vector3(0, 0, 50);

function smoothstep(start, end, value) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function icePlate() {
  // An asymmetric chipped perimeter and raised centre give each tumbling sheet several facets.
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0.04, -0.03, 0.08, 0.46, 0.04, 0.00, 0.26, 0.27, -0.02, 0.24, 0.45, 0.02,
    -0.09, 0.32, 0.01, -0.40, 0.18, -0.04, -0.29, -0.06, 0.02,
    -0.45, -0.38, -0.01, -0.13, -0.31, 0.04, 0.25, -0.42, -0.02,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7, 0, 7, 8, 0, 8, 9, 0, 9, 1]);
  geometry.computeVertexNormals();
  return geometry;
}

function pool(count, mist, uniforms) {
  const geometry = mist ? new PlaneGeometry() : icePlate();
  const alpha = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('particleOpacity', alpha);
  const material = new ShaderMaterial({
    uniforms,
    defines: mist ? { CRYO_MIST: 1 } : {},
    vertexShader: CRYO_VERTEX_SHADER,
    fragmentShader: CRYO_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = mist ? 'cryo mist' : 'cryo ice';
  mesh.renderOrder = mist ? 3.43 : 3.44;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const slots = Array.from({ length: count }, () => ({
    pos: new Vector3(), vel: new Vector3(), phase: new Vector3(), spin: new Vector3(),
    life: 0, age: 0, size: 0, dust: false,
  }));
  return { mesh, alpha, slots, mist, cursor: 0, credit: 0 };
}

export function createCryoEffect() {
  const uniforms = {
    uSunDirection: { value: new Vector3(1, 1, 0).normalize() },
    uRocketUp: { value: new Vector3() },
    uNozzlePosition: { value: new Vector3() },
    uThrottle: { value: 0 },
  };
  const vapour = pool(MIST_COUNT, true, uniforms);
  const ice = pool(ICE_COUNT, false, uniforms);
  const pools = [vapour, ice];
  const group = new Group();
  const dummy = new Object3D();
  const attitude = new Quaternion();
  const radial = new Vector3(), up = new Vector3(), aim = new Vector3();
  const rocketUp = uniforms.uRocketUp.value;
  const nozzle = uniforms.uNozzlePosition.value;
  const tanks = [], sheddingTanks = [];
  let vehicle, stage, last = NaN, ignition = Infinity, seed = 1337;

  group.add(vapour.mesh, ice.mesh);
  group.visible = false;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function clear() {
    for (const p of pools) {
      p.mesh.count = p.credit = p.cursor = 0;
      for (const slot of p.slots) slot.life = 0;
    }
    group.visible = false;
  }

  function cacheTanks(state) {
    vehicle = state.vehicle;
    stage = state.activeStage;
    tanks.length = 0;
    let hasLiquidEngine = false;
    for (let i = stage; i < vehicle.length; i++) {
      for (const part of vehicle[i].nodes) {
        if (part.type === 'tank') tanks.push(part);
        if (part.type === 'engine') hasLiquidEngine = true;
      }
    }
    if (!hasLiquidEngine) tanks.length = 0;
  }

  function updateNozzle(state, origin, base) {
    nozzle.set(0, 0, 0);
    let thrust = 0;
    for (let i = 0; i < (state.engines?.length ?? 0); i++) {
      const burn = state.engines[i];
      if (burn.part.type !== 'engine' || burn.thrust <= 0) continue;
      const part = burn.part;
      nozzle.x += part.x * burn.thrust;
      nozzle.y += (part.y - part.height / 2 - base) * burn.thrust;
      nozzle.z += part.z * burn.thrust;
      thrust += burn.thrust;
    }
    if (thrust > 0) nozzle.multiplyScalar(1 / thrust);
    nozzle.applyQuaternion(attitude);
    nozzle.x += state.position.x - origin.x;
    nozzle.y += state.position.y - origin.y;
    nozzle.z += state.position.z - origin.z;
    uniforms.uThrottle.value = thrust > 0 ? state.throttle : 0;
    return thrust > 0;
  }

  function findSheddingTanks(state) {
    sheddingTanks.length = 0;
    for (const tank of tanks) {
      if (state.propellant?.[tank.key] === 0) continue;
      for (const { part, thrust } of state.engines) {
        if (thrust <= 0 || part.type !== 'engine' || part.section !== tank.section) continue;
        if (part.fuelType && part.fuelType !== tank.fuelType) continue;
        if (part.branch === tank.branch || tank.crossfeed || part.crossfeed) {
          sheddingTanks.push(tank);
          break;
        }
      }
    }
  }

  function emit(p, state, base, tank, dust) {
    const slot = p.slots[p.cursor];
    p.cursor = (p.cursor + 1) % p.slots.length;
    const vent = p.mist && !dust;
    const angle = vent ? 0.45 + (random() - 0.5) * 0.45 : random() * Math.PI * 2;
    radial.set(Math.cos(angle), 0, Math.sin(angle));
    slot.pos.copy(radial).multiplyScalar(tank.diameter * 0.5 + 0.035);
    slot.pos.x += tank.x;
    slot.pos.z += tank.z;
    slot.pos.y = tank.y - base + tank.height * (vent ? 0.43 : random() - 0.5);
    slot.pos.applyQuaternion(attitude).add(state.position);

    const kick = vent ? 0.9 + random() : dust ? 0.6 + 2.1 * random() : 1.5 + 5 * random();
    slot.vel.copy(radial).multiplyScalar(kick);
    slot.vel.y = vent ? 0.35 : -1.0 - random() * (dust ? 2.5 : 4);
    slot.vel.applyQuaternion(attitude);
    if (state.velocity) slot.vel.add(state.velocity);

    slot.dust = dust;
    slot.life = p.mist ? 1.5 + random() : 1.25 + 1.35 * random();
    slot.age = 0;
    const scale = random();
    slot.size = p.mist ? 0.6 + random() * (dust ? 1.4 : 0.75)
      : scale < 0.36 ? 0.3 + random() * 0.35
        : scale < 0.66 ? 0.14 + random() * 0.16 : 0.05 + random() * 0.09;
    slot.phase.set(random() * 6, random() * 6, random() * 6);
    if (!p.mist) slot.spin.set(5 + random() * 12, -8 - random() * 11, 4 + random() * 14);
  }

  function drawPool(p, dt, origin, camera, altitudeFade) {
    let count = 0;
    for (let i = 0; i < p.slots.length; i++) {
      const slot = p.slots[i];
      if (!slot.life) continue;
      slot.age += dt;
      if (slot.age >= slot.life) {
        slot.life = 0;
        continue;
      }
      if (p.mist) {
        slot.vel.addScaledVector(up, dt * (slot.dust ? -0.65 : 0.38));
      } else {
        slot.vel.addScaledVector(up, -dt * SURFACE_GRAVITY);
        slot.vel.addScaledVector(rocketUp, -dt * 9 * Math.max(0, 1 - slot.age / 0.7));
      }
      slot.pos.addScaledVector(slot.vel, dt);
      dummy.position.copy(slot.pos).sub(origin);
      if (p.mist) {
        aim.copy(camera).sub(dummy.position).normalize();
        dummy.quaternion.setFromUnitVectors(forward, aim);
        dummy.rotateZ(slot.phase.z + slot.age * 0.45);
        dummy.scale.setScalar(slot.size * (0.6 + 0.95 * slot.age));
      } else {
        dummy.rotation.set(slot.phase.x + slot.spin.x * slot.age,
          slot.phase.y + slot.spin.y * slot.age, slot.phase.z + slot.spin.z * slot.age);
        dummy.scale.setScalar(slot.size);
      }
      dummy.updateMatrix();
      p.mesh.setMatrixAt(count, dummy.matrix);
      const fade = (1 - smoothstep(0.32, 1, slot.age / slot.life)) * altitudeFade;
      const opacity = p.mist ? Math.min(1, slot.age * 14) * (slot.dust ? 0.62 : 0.31) : 0.90;
      p.alpha.setX(count++, fade * opacity);
    }
    p.mesh.count = count;
    if (count) p.mesh.instanceMatrix.needsUpdate = p.alpha.needsUpdate = true;
  }

  function update(state, origin = state.position, camera, mapActive = false, warp = 1, sunDirection) {
    const time = state.time;
    const altitude = state.telemetry?.altitude ?? Infinity;
    const reset = vehicle !== state.vehicle || stage !== state.activeStage || time < last;
    const dt = reset ? 1 / 60 : Math.max(0, Math.min(0.12, time - last));
    last = time;
    if (reset) {
      clear();
      ignition = Infinity;
      seed = 1337;
      cacheTanks(state);
    }
    if (altitude > MAX_ALTITUDE || mapActive || warp > RAILS_WARP_THRESHOLD ||
        !tanks.length || state.crashed || state.dominantBody === 'moon') {
      if (state.liquidThrust > 0 && ignition === Infinity) ignition = time;
      if (group.visible) clear();
      return;
    }

    const { x, y, z, w } = state.attitude;
    attitude.set(x, y, z, w);
    up.copy(state.position).normalize();
    rocketUp.set(0, 1, 0).applyQuaternion(attitude);
    if (sunDirection) uniforms.uSunDirection.value.copy(sunDirection).normalize();
    const base = vehicle[stage].base + state.comY;
    const lit = updateNozzle(state, origin, base);
    const justLit = lit && ignition === Infinity && altitude < 280;
    if (justLit) ignition = time;
    const elapsed = time - ignition;
    const shower = lit && elapsed < 8 && altitude < 280;
    const venting = !lit && state.landed && altitude < 25;
    if (!shower && !venting && !group.visible) return;
    const shed = shower ? (0.74 + 0.26 * smoothstep(0, 1.1, elapsed))
      * (1 - smoothstep(4.5, 8, elapsed)) * (1 - smoothstep(215, 280, altitude)) : 0;
    if (shower) findSheddingTanks(state);
    const altitudeFade = 1 - smoothstep(280, MAX_ALTITUDE, altitude);
    for (const p of pools) {
      if (shower && sheddingTanks.length) {
        p.credit += dt * shed * (p.mist ? 65 : 170) + (justLit ? (p.mist ? 13 : 30) : 0);
        while (p.credit >= 1) {
          p.credit--;
          emit(p, state, base, sheddingTanks[Math.floor(random() * sheddingTanks.length)], p.mist);
        }
      } else if (p.mist && venting) {
        p.credit += dt * 19;
        while (p.credit >= 1) {
          p.credit--;
          emit(p, state, base, tanks[Math.floor(random() * tanks.length)], false);
        }
      }
      drawPool(p, dt, origin, camera ?? defaultCamera, altitudeFade);
    }
    group.visible = Boolean(vapour.mesh.count || ice.mesh.count);
  }

  function dispose() {
    group.removeFromParent();
    for (const { mesh } of pools) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  return { group, update, dispose };
}
