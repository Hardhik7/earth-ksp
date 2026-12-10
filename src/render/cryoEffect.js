import {
  DataTexture, DoubleSide, DynamicDrawUsage, ExtrudeGeometry, Group, InstancedBufferAttribute,
  InstancedMesh, LinearFilter, Object3D, PlaneGeometry, RGBAFormat, ShaderMaterial, Shape, Vector3,
} from 'three';
import { EARTH_GM, PHYSICS_STEP, RAILS_WARP_THRESHOLD } from '../physics/constants.js';
import { DEFAULT_SUN_DIRECTION } from './atmosphereMath.js';
import { CRYO_FRAGMENT_SHADER, CRYO_VERTEX_SHADER } from './shaders/cryo.glsl.js';

const MAX_ALTITUDE = 350;
const SHEDDING_CEILING = 280;
const FORWARD = new Vector3(0, 0, 1);
const DEFAULT_CAMERA = new Vector3(0, 0, 50);
const clamp01 = v => Math.min(1, Math.max(0, v));
const isWet = (tank, propellant) => !propellant || propellant[tank.key] > 0;

function mistTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size + 0.5) * 2 / size - 1;
    const y = (Math.floor(i / size) + 0.5) * 2 / size - 1;
    const edge = Math.max(0, 1 - x * x - y * y);
    const billows = 0.70 + 0.17 * Math.cos(x * 8 + y * 5) + 0.13 * Math.cos(x * 13 - y * 10);
    data[i * 4 + 3] = Math.round(151 * edge ** 1.7 * billows);
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function iceGeometry() {
  const shape = new Shape();
  shape.moveTo(-0.50, -0.15);
  shape.lineTo(-0.34, -0.37);
  shape.lineTo(0.10, -0.29);
  shape.lineTo(0.28, -0.40);
  shape.lineTo(0.50, -0.08);
  shape.lineTo(0.32, 0.10);
  shape.lineTo(0.38, 0.28);
  shape.lineTo(-0.03, 0.36);
  shape.lineTo(-0.22, 0.21);
  shape.lineTo(-0.42, 0.25);
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 0.075, bevelEnabled: false }).translate(0, 0, -0.0375);
}

function createPool(count, mist) {
  const geometry = mist ? new PlaneGeometry(1, 1) : iceGeometry();
  const opacity = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('particleOpacity', opacity);
  const uniforms = mist ? { uMistMap: { value: mistTexture() } } : {
    uSunDirection: { value: new Vector3().copy(DEFAULT_SUN_DIRECTION) },
    uRocketUp: { value: new Vector3(0, 1, 0) },
    uNozzlePosition: { value: new Vector3() },
    uThrottle: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms, defines: mist ? { CRYO_MIST: 1 } : {},
    vertexShader: CRYO_VERTEX_SHADER, fragmentShader: CRYO_FRAGMENT_SHADER,
    transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
  });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = mist ? 3.44 : 3.46;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const slots = Array.from({ length: count }, () => ({
    position: new Vector3(), velocity: new Vector3(), spin: new Vector3(),
    life: 0, age: 0, size: 0, phase: 0, venting: false,
  }));
  return { mesh, opacity, slots, mist, cursor: 0, credit: 0 };
}

function hasLiquidHardware(vehicle, stage) {
  let tank = false;
  let engine = false;
  for (let i = stage; i < vehicle.length; i++) {
    const { nodes } = vehicle[i];
    for (let j = 0; j < nodes.length; j++) {
      tank ||= nodes[j].type === 'tank';
      engine ||= nodes[j].type === 'engine';
      if (tank && engine) return true;
    }
  }
  return false;
}

function activeNozzle(engines) {
  let nozzle;
  for (let i = 0; i < (engines?.length ?? 0); i++) {
    const { part, thrust } = engines[i];
    if (part.type !== 'engine' || !(thrust > 0)) continue;
    if (!nozzle || part.y - part.height / 2 < nozzle.y - nozzle.height / 2) nozzle = part;
  }
  return nozzle;
}

function feedsActiveEngine(tank, engines, nodes, propellant) {
  for (let i = 0; i < engines.length; i++) {
    const { part, thrust } = engines[i];
    if (part.type !== 'engine' || !(thrust > 0) || part.section !== tank.section) continue;
    const ownBranch = part.branch === tank.branch;
    const crossfeed = part.branch ? !tank.branch && part.crossfeed : tank.branch && tank.crossfeed;
    if (!ownBranch && !crossfeed) continue;

    let fuelType = part.fuelType;
    if (!fuelType) {
      for (let j = 0; j < nodes.length; j++) {
        const source = nodes[j];
        if (source.type === 'tank' && source.branch === part.branch) {
          fuelType = source.fuelType;
          break;
        }
      }
    }
    if (fuelType && fuelType !== tank.fuelType) continue;

    // Core engines draw from wet crossfeed tanks first. Radial engines prefer their own branch.
    const fallback = part.branch ? !ownBranch : ownBranch;
    if (!fallback) return true;
    let preferred = false;
    for (let j = 0; j < nodes.length && !preferred; j++) {
      const source = nodes[j];
      if (source.type !== 'tank' || !isWet(source, propellant)) continue;
      preferred = part.branch ? source.branch === part.branch
        : Boolean(source.branch && source.crossfeed && (!fuelType || source.fuelType === fuelType));
    }
    if (!preferred) return true;
  }
  return false;
}

export function createCryoEffect() {
  const mist = createPool(104, true);
  const ice = createPool(248, false);
  const pools = [mist, ice];
  const group = new Group();
  const dummy = new Object3D();
  const axis = new Vector3(), up = new Vector3(), aim = new Vector3();
  const iceLight = ice.mesh.material.uniforms;
  const rocketUp = iceLight.uRocketUp.value;
  group.add(mist.mesh, ice.mesh);
  group.visible = false;

  let vehicle, stage, liquidHardware, last = NaN, ignition = Infinity, awake = false;
  let seed = 1337;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function clear() {
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i];
      p.mesh.count = p.credit = p.cursor = 0;
      for (let j = 0; j < p.slots.length; j++) p.slots[j].life = 0;
    }
    awake = group.visible = false;
  }

  function pickTank(state, venting) {
    let selected, matches = 0;
    for (let i = stage; i < vehicle.length; i++) {
      const { nodes } = vehicle[i];
      for (let j = 0; j < nodes.length; j++) {
        const tank = nodes[j];
        if (tank.type !== 'tank' || !isWet(tank, state.propellant)) continue;
        if (!venting && !feedsActiveEngine(tank, state.engines, nodes, state.propellant)) continue;
        if (random() * ++matches < 1) selected = tank;
      }
    }
    return selected;
  }

  function emit(p, state, base, venting) {
    const tank = pickTank(state, venting);
    if (!tank) return;
    const s = p.slots[p.cursor];
    p.cursor = (p.cursor + 1) % p.slots.length;
    const tankRadius = tank.radius ?? tank.diameter * 0.5;
    const radial = tank.x * tank.x + tank.z * tank.z > 0.01;
    const baseAngle = radial ? Math.atan2(tank.z, tank.x) : 1.75;
    const angle = venting ? baseAngle + (random() - 0.5) * 0.16 : random() * Math.PI * 2;
    const radius = tankRadius + (venting ? 0.08 : 0.025);
    axis.set(Math.cos(angle), 0, Math.sin(angle));
    const wallHeight = tank.height * (venting ? 0.38 + (random() - 0.5) * 0.04 : (random() - 0.5) * 0.88);
    s.position.set(tank.x + axis.x * radius, tank.y - base + wallHeight, tank.z + axis.z * radius)
      .applyQuaternion(state.attitude).add(state.position);
    const speed = p.mist ? (venting ? 0.8 + random() * 1.0 : 1.1 + random() * 1.9) : 1.5 + random() * 5;
    if (p.mist && venting) {
      const driftAngle = angle + (random() - 0.5) * 0.24;
      s.velocity.set(Math.cos(driftAngle), (random() - 0.5) * 0.22, Math.sin(driftAngle))
        .multiplyScalar(speed).applyQuaternion(state.attitude);
    } else {
      s.velocity.copy(axis).multiplyScalar(speed).applyQuaternion(state.attitude);
    }
    if (!venting) s.velocity.addScaledVector(rocketUp, -(p.mist ? 0.4 : 1.25));
    if (state.velocity) s.velocity.add(state.velocity);
    s.phase = random() * Math.PI * 2;
    s.age = 0;
    s.venting = Boolean(p.mist && venting);
    if (p.mist) {
      s.size = venting ? 0.55 + random() * 0.45 : 0.7 + random() * 1.3;
      s.life = venting ? 1.8 + random() * 0.7 : 1.0 + random() * 1.15;
    } else {
      const sizeClass = random();
      s.size = sizeClass < 0.21 ? 0.30 + random() * 0.35
        : sizeClass < 0.51 ? 0.14 + random() * 0.16 : 0.05 + random() * 0.09;
      s.life = 0.85 + random() * 1.55;
      s.spin.set(5 + random() * 9, -4 - random() * 10, 6 + random() * 9);
    }
  }

  function stepPool(p, dt, gravity, throttle) {
    if (!(dt > 0)) return;
    const steps = dt > 0.05 ? Math.ceil(dt / 0.05) : 1;
    const h = dt / steps;
    for (let i = 0; i < p.slots.length; i++) {
      const s = p.slots[i];
      if (!s.life) continue;
      for (let k = 0; k < steps; k++) {
        s.age += h;
        if (s.age >= s.life) { s.life = 0; break; }
        s.velocity.addScaledVector(up, h * (p.mist ? (s.venting ? 0.34 : 0.48) : -gravity));
        if (!p.mist) s.velocity.addScaledVector(rocketUp, -h * throttle * 8 * clamp01(1 - s.age));
        s.position.addScaledVector(s.velocity, h);
      }
    }
  }

  function syncPool(p, origin, camera) {
    let count = 0;
    for (let i = 0; i < p.slots.length; i++) {
      const s = p.slots[i];
      if (!s.life) continue;
      dummy.position.copy(s.position).sub(origin);
      if (p.mist) {
        aim.copy(camera).sub(dummy.position);
        if (aim.lengthSq() > 1e-8) aim.normalize();
        else aim.copy(FORWARD);
        dummy.quaternion.setFromUnitVectors(FORWARD, aim);
        dummy.rotateZ(s.phase + s.age * 0.38);
        dummy.scale.setScalar(s.size * (s.venting ? 0.38 + 0.92 * s.age : 0.55 + 0.88 * s.age));
      } else {
        dummy.rotation.set(s.phase + s.age * s.spin.x, s.phase * 0.64 + s.age * s.spin.y, s.phase * 1.3 + s.age * s.spin.z);
        dummy.scale.setScalar(s.size);
      }
      dummy.updateMatrix();
      p.mesh.setMatrixAt(count, dummy.matrix);
      const fadeIn = p.mist
        ? (s.venting ? 0.12 + 0.88 * clamp01(s.age / 0.08) : 0.15 + 0.85 * clamp01(s.age * 4))
        : 0.25 + 0.75 * clamp01(s.age * 20);
      const fadeOut = clamp01((1 - s.age / s.life) * (p.mist ? 1.4 : 2.4));
      p.opacity.setX(count++, fadeIn * fadeOut);
    }
    p.mesh.count = count;
    if (count) p.mesh.instanceMatrix.needsUpdate = p.opacity.needsUpdate = true;
  }

  function update(state, origin = state.position, camera = DEFAULT_CAMERA, mapActive = false, warp = 1, sunDirection) {
    const { time, attitude } = state;
    if (vehicle !== state.vehicle || stage !== state.activeStage || time < last) {
      clear();
      last = NaN;
      ignition = Infinity;
      seed = 1337;
      vehicle = state.vehicle;
      stage = state.activeStage;
      liquidHardware = hasLiquidHardware(vehicle, stage);
    }
    const rawDt = Number.isFinite(last) ? Math.max(0, time - last) : NaN;
    last = time;
    const altitude = state.telemetry?.altitude ?? Infinity;
    if (altitude > MAX_ALTITUDE || mapActive || warp > RAILS_WARP_THRESHOLD
      || !liquidHardware || state.crashed || state.dominantBody === 'moon') {
      if (awake) clear();
      return;
    }
    if (rawDt > 0.5) clear();
    awake = true;

    const stepDt = Number.isFinite(rawDt) && rawDt <= 0.5 ? rawDt : 0;
    const emitDt = Number.isFinite(rawDt) ? Math.min(0.12, rawDt) : PHYSICS_STEP;
    const nozzle = state.throttle > 0 && activeNozzle(state.engines);
    const throttle = nozzle ? clamp01(state.throttle) : 0;
    const base = vehicle[stage].base + (state.comY ?? 0);
    rocketUp.set(0, 1, 0).applyQuaternion(attitude);
    up.copy(state.position);
    const radius = up.length();
    up.multiplyScalar(1 / Math.max(1, radius));
    const gravity = EARTH_GM / Math.max(1, radius * radius);
    iceLight.uThrottle.value = throttle;
    if (sunDirection) iceLight.uSunDirection.value.copy(sunDirection);
    if (nozzle) iceLight.uNozzlePosition.value.set(nozzle.x, nozzle.y - nozzle.height / 2 - base, nozzle.z)
      .applyQuaternion(attitude).add(state.position).sub(origin);

    const venting = !nozzle && state.landed && altitude < 4;
    const shedding = nozzle ? clamp01((SHEDDING_CEILING - altitude) / 50) : 0;
    if (!nozzle) ignition = Infinity;
    if (shedding && ignition === Infinity) {
      ignition = time;
      ice.credit += 12;
      mist.credit += 4;
    }
    const burst = shedding ? Math.exp(-(time - ignition) * 0.85) : 0;
    ice.credit += emitDt * shedding * (82 + 158 * burst);
    mist.credit += emitDt * (venting ? 22 : shedding * (40 + 28 * burst));
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i];
      stepPool(p, stepDt, gravity, throttle);
      while (p.credit >= 1) {
        p.credit--;
        emit(p, state, base, venting);
      }
      syncPool(p, origin, camera ?? DEFAULT_CAMERA);
    }
    group.visible = Boolean(mist.mesh.count || ice.mesh.count);
  }

  function dispose() {
    group.removeFromParent();
    for (const { mesh } of pools) {
      mesh.geometry.dispose();
      mesh.material.uniforms.uMistMap?.value.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }

  return { group, update, dispose };
}
