import { Group, Object3D, Vector3 } from 'three';
import { createPool } from './cryoParticles.js';
import { bodyGM } from '../physics/bodies.js';
import { PHYSICS_STEP, RAILS_WARP_THRESHOLD } from '../physics/constants.js';
const MAX_ALTITUDE = 350;
const SHEDDING_CEILING = 280;
const FORWARD = new Vector3(0, 0, 1);
const DEFAULT_CAMERA = new Vector3(0, 0, 50);
const clamp01 = v => Math.min(1, Math.max(0, v));
const isWet = (tank, propellant) => !propellant || propellant[tank.key] > 0;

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

  let vehicle, stage, siteId, liquidHardware, last = NaN, ignition = Infinity, awake = false;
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
    p.cursor = (p.cursor + 1) % p.limit;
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
    for (let i = 0; i < p.limit; i++) {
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
    for (let i = 0; i < p.limit; i++) {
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
    if (!mist.limit && !ice.limit) return;
    const { time, attitude } = state;
    if (vehicle !== state.vehicle || stage !== state.activeStage || siteId !== state.selectedLaunchSiteId || time < last) {
      if (awake) clear();
      last = NaN;
      ignition = Infinity;
      seed = 1337;
      vehicle = state.vehicle;
      stage = state.activeStage;
      siteId = state.selectedLaunchSiteId;
      liquidHardware = hasLiquidHardware(vehicle, stage);
    }
    const rawDt = Number.isFinite(last) ? Math.max(0, time - last) : NaN;
    last = time;
    const altitude = state.telemetry?.altitude ?? Infinity;
    const eye = camera ?? DEFAULT_CAMERA;
    const distance = Math.hypot(state.position.x - origin.x - eye.x,
      state.position.y - origin.y - eye.y, state.position.z - origin.z - eye.z);
    if (altitude > MAX_ALTITUDE || distance > MAX_ALTITUDE || mapActive || warp > RAILS_WARP_THRESHOLD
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
    up.copy(state.relative?.position ?? state.position);
    const radius = up.length();
    up.multiplyScalar(1 / Math.max(1, radius));
    const gravity = bodyGM(state.dominantBody) / Math.max(1, radius * radius);
    iceLight.uThrottle.value = throttle;
    if (sunDirection) iceLight.uSunDirection.value.copy(sunDirection);
    if (nozzle) iceLight.uNozzlePosition.value.set(nozzle.x, nozzle.y - nozzle.height / 2 - base, nozzle.z)
      .applyQuaternion(attitude).add(state.position).sub(origin);

    const venting = !nozzle && state.landed && altitude < 4;
    const shedding = nozzle ? clamp01((SHEDDING_CEILING - altitude) / 50) : 0;
    if (!nozzle) ignition = Infinity;
    if (shedding && ignition === Infinity) {
      ignition = time;
      ice.credit += 12 * ice.density;
      mist.credit += 4 * mist.density;
    }
    const burst = shedding ? Math.exp(-(time - ignition) * 0.85) : 0;
    ice.credit += ice.density * emitDt * shedding * (82 + 158 * burst);
    mist.credit += mist.density * emitDt * (venting ? 22 : shedding * (40 + 28 * burst));
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i];
      if (!p.limit) continue;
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

  function setQuality({ vapour, ice: sheets }) {
    if (mist.density === vapour && ice.density === sheets) return;
    clear();
    mist.density = vapour;
    ice.density = sheets;
    for (const p of pools) {
      p.limit = Math.round(p.density * p.slots.length);
      p.mesh.visible = p.limit > 0;
    }
    last = NaN;
  }
  return { group, update, dispose, setQuality };
}
