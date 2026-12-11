import {
  BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, NormalBlending, ShaderMaterial, Vector3, DoubleSide,
} from 'three';
import { groundVelocity } from '../physics/earthFrame.js';
import { earthCenteredBody } from '../physics/solarSystem.js';
import { groundRadius } from '../physics/state.js';
import { add, cross, dot, length, rotate, scale, sub, unit, vec } from '../physics/vectors.js';
import { SMOKE_FRAGMENT_SHADER, SMOKE_VERTEX_SHADER } from './shaders/smoke.glsl.js';

export const MAX_SMOKE_PARTICLES = 260;
export const SMOKE_MAX_ALTITUDE = 150;

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function createQuadGeometry(maxInstances) {
  const geometry = new InstancedBufferGeometry();
  const positions = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);

  const centers = new InstancedBufferAttribute(new Float32Array(maxInstances * 3), 3).setUsage(DynamicDrawUsage);
  const params = new InstancedBufferAttribute(new Float32Array(maxInstances * 4), 4).setUsage(DynamicDrawUsage);
  geometry.setAttribute('aCenter', centers);
  geometry.setAttribute('aParams', params);
  geometry.instanceCount = 0;
  return { geometry, centers, params };
}

function tangentBasis(up) {
  const ref = Math.abs(up.y) < 0.85 ? vec(0, 1, 0) : vec(1, 0, 0);
  const t1 = unit(cross(ref, up));
  return { t1, t2: cross(up, t1) };
}

export function createSmokeEffect() {
  const { geometry, centers, params } = createQuadGeometry(MAX_SMOKE_PARTICLES);
  const material = new ShaderMaterial({
    uniforms: {
      uSunDirection: { value: new Vector3(1, 0.68, 0.32).normalize() },
      uNozzleGlowPos: { value: new Vector3(0, 0, 0) },
      uNozzleGlowStrength: { value: 0 },
      uSunDaylight: { value: 1 },
      uPadNightFactor: { value: 0 },
    },
    vertexShader: SMOKE_VERTEX_SHADER,
    fragmentShader: SMOKE_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: NormalBlending,
    side: DoubleSide,
  });

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 3.2;
  mesh.frustumCulled = false;
  mesh.visible = false;

  const pool = Array.from({ length: MAX_SMOKE_PARTICLES }, () => ({
    age: 0, maxAge: 1, baseSize: 2, size: 2, seed: 0, rot: 0, spin: 0, distSq: 0,
    pos: vec(), vel: vec(),
  }));
  const order = Array.from({ length: MAX_SMOKE_PARTICLES }, (_, i) => i);

  const byDistance = (a, b) => pool[b].distSq - pool[a].distSq;
  let activeCount = 0;
  let spawnCarry = 0;
  let prevTime = null;
  let prevPosition = null;
  let prevVehicle = null;
  let prevBody = null;
  let prevDestruction = null;
  let prng = 135792468;

  const rand = () => {
    prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
    return prng / 2 ** 32;
  };

  function reset() {
    activeCount = 0;
    spawnCarry = 0;
    mesh.visible = false;
    geometry.instanceCount = 0;
  }

  function emit(state, nozzle, groundClearance, thrustFactor, groundFactor) {
    const up = unit(state.position);
    const exhaust = rotate(vec(0, -1, 0), state.attitude);
    const downDot = -dot(exhaust, up);
    let targetPos = sub(nozzle, scale(up, groundClearance));
    if (downDot > 0.15) {
      const rayDist = Math.min(80, groundClearance / downDot);
      const hit = add(nozzle, scale(exhaust, rayDist));
      const hitR = groundRadius(hit, state.time, state.dominantBody, state.selectedLaunchSiteId);
      targetPos = scale(unit(hit), hitR + 0.9);
    } else {
      targetPos = scale(up, groundRadius(targetPos, state.time, state.dominantBody, state.selectedLaunchSiteId) + 0.9);
    }
    puff(state, targetPos, up, thrustFactor, groundFactor);
  }

  function puff(state, targetPos, up, thrustFactor, groundFactor) {
    if (activeCount >= MAX_SMOKE_PARTICLES) return;
    const { t1, t2 } = tangentBasis(up);
    const angle = rand() * Math.PI * 2;
    const radialOut = add(scale(t1, Math.cos(angle)), scale(t2, Math.sin(angle)));
    const jitter = (rand() - 0.5) * 2.4;
    const spawnPos = add(targetPos, scale(radialOut, 1.2 + rand() * 2.5 + Math.abs(jitter)));
    const vRad = (15 + 34 * rand()) * thrustFactor * (0.45 + 0.55 * groundFactor);
    const vUp = (1.5 + 7.5 * rand()) * thrustFactor;
    const p = pool[activeCount++];
    p.age = 0;
    p.maxAge = 2.6 + rand() * 1.9;
    p.baseSize = (2.1 + rand() * 1.8) * (0.75 + 0.35 * thrustFactor);
    p.size = p.baseSize;
    p.seed = rand();
    p.rot = rand() * Math.PI * 2;
    p.spin = (rand() - 0.5) * 1.3;
    p.pos = spawnPos;
    p.vel = add(groundVelocity(spawnPos, state.dominantBody), add(scale(radialOut, vRad), scale(up, vUp)));
  }

  function update(state, sunDirection, cameraLocalPos, origin = state.position, visualOffset = vec()) {
    if (sunDirection) material.uniforms.uSunDirection.value.copy(sunDirection).normalize();
    if (state.dominantBody && state.dominantBody !== 'earth') {
      const offset = earthCenteredBody(state.dominantBody, state.time).position;
      origin = sub(origin, offset);
      state = { ...state, position: state.relative?.position ?? sub(state.position, offset) };
    }

    const jumped = prevPosition && length(sub(state.position, prevPosition)) > 500;
    if (prevTime === null || state.time < prevTime || jumped || state.vehicle !== prevVehicle || state.dominantBody !== prevBody) {
      reset();
      prevDestruction = null;
      prevTime = state.time;
      prevPosition = { ...state.position };
      prevVehicle = state.vehicle;
      prevBody = state.dominantBody;
    }

    const dt = Math.max(0, state.time - prevTime);
    prevTime = state.time;
    prevPosition = { ...state.position };
    prevVehicle = state.vehicle;
    if (dt > 2) reset();

    if (dt > 0 && dt <= 2) {
      const drag = Math.exp(-1.55 * dt);
      for (let i = activeCount - 1; i >= 0; i--) {
        const p = pool[i];
        p.age += dt;
        if (p.age >= p.maxAge) {
          pool[i] = pool[--activeCount];
          pool[activeCount] = p;
          continue;
        }
        const ageNorm = p.age / p.maxAge;
        const up = unit(p.pos);
        const surfVel = groundVelocity(p.pos, state.dominantBody);
        const relVel = sub(p.vel, surfVel);
        const nextRel = add(scale(relVel, drag), scale(up, 3.6 * (1 - 0.55 * ageNorm) * dt));
        p.vel = add(surfVel, nextRel);
        p.pos = add(p.pos, scale(p.vel, dt));

        const minR = groundRadius(p.pos, state.time, state.dominantBody, state.selectedLaunchSiteId) + p.size * 0.22;
        const r = length(p.pos);
        if (r < minR) {
          p.pos = scale(up, minR);
          const radialSpeed = dot(nextRel, up);
          if (radialSpeed < 0) p.vel = add(surfVel, sub(nextRel, scale(up, radialSpeed * 1.15)));
        }
        p.size = p.baseSize * (1 + 3.6 * Math.pow(ageNorm, 0.65));
        p.rot += p.spin * dt;
      }
    }

    const exhaust = rotate(vec(0, -1, 0), state.attitude);
    const nozzleOffset = add(scale(exhaust, state.comY ?? 0), visualOffset);
    const nozzle = add(state.position, nozzleOffset);
    const groundClearance = Math.max(0, length(nozzle) - groundRadius(nozzle, state.time, state.dominantBody, state.selectedLaunchSiteId));
    const totalThrust = (state.liquidThrust ?? 0) + (state.solidThrust ?? 0);
    const groundFactor = 1 - smoothstep(45, SMOKE_MAX_ALTITUDE, groundClearance);
    const thrustFactor = totalThrust > 0 ? Math.min(1.4, Math.max(0.24, Math.pow(totalThrust / 3_420_000, 0.45))) : 0;

    if (dt > 0 && dt <= 2 && totalThrust > 0 && groundClearance <= SMOKE_MAX_ALTITUDE) {
      spawnCarry += Math.min(dt, 0.1) * 76 * groundFactor * Math.min(1.25, thrustFactor);
      while (spawnCarry >= 1 && activeCount < MAX_SMOKE_PARTICLES) {
        emit(state, nozzle, groundClearance, thrustFactor, groundFactor);
        spawnCarry -= 1;
      }
      if (activeCount >= MAX_SMOKE_PARTICLES) spawnCarry = 0;
    } else {
      spawnCarry = 0;
    }

    const up = unit(state.position);
    if (!state.crashed) prevDestruction = null;
    if (state.crashed && state.destructionTime !== prevDestruction && state.time - state.destructionTime < 0.5) {
      prevDestruction = state.destructionTime;
      const site = state.mission.result === 'Crash'
        ? scale(up, groundRadius(state.position, state.time, state.dominantBody, state.selectedLaunchSiteId) + 1.5)
        : state.position;
      activeCount = Math.min(activeCount, MAX_SMOKE_PARTICLES - 56);
      for (let i = 0; i < 56; i++) puff(state, site, up, 1.2, 1);
    }
    const sunDot = dot(up, unit({
      x: material.uniforms.uSunDirection.value.x,
      y: material.uniforms.uSunDirection.value.y,
      z: material.uniforms.uSunDirection.value.z,
    }));
    const sunDaylight = state.dominantBody === 'moon' ? 1 : smoothstep(-0.12, 0.16, sunDot);
    const padNightFactor = state.dominantBody === 'moon' ? 0
      : (1 - smoothstep(-0.10, 0.14, sunDot)) * (1 - smoothstep(45, SMOKE_MAX_ALTITUDE, groundClearance));
    material.uniforms.uSunDaylight.value = sunDaylight;
    material.uniforms.uPadNightFactor.value = padNightFactor;

    const glowOffset = add(sub(state.position, origin), add(nozzleOffset, scale(exhaust, 2.0)));
    const minClear = groundClearance < 3 ? 1.85 : 0.9;
    const lift = Math.max(0, minClear - (groundClearance + 2 * dot(exhaust, up)));
    material.uniforms.uNozzleGlowPos.value.set(
      glowOffset.x + up.x * lift,
      glowOffset.y + up.y * lift,
      glowOffset.z + up.z * lift,
    );
    const glowEnv = totalThrust > 0 && groundClearance <= SMOKE_MAX_ALTITUDE
      ? Math.min(1.35, Math.pow(totalThrust / 2_500_000, 0.55)) * (1 - smoothstep(35, SMOKE_MAX_ALTITUDE, groundClearance))
      : 0;
    const flicker = 0.88 + 0.12 * (0.6 * Math.sin(state.time * 43) + 0.4 * Math.sin(state.time * 79 + 1.3));
    material.uniforms.uNozzleGlowStrength.value = glowEnv * flicker;

    if (activeCount === 0) {
      mesh.visible = false;
      geometry.instanceCount = 0;
      return;
    }

    const camX = cameraLocalPos?.x ?? 0;
    const camY = cameraLocalPos?.y ?? 0;
    const camZ = cameraLocalPos?.z ?? 50;
    for (let i = 0; i < activeCount; i++) {
      const p = pool[i];
      const dx = (p.pos.x - origin.x) - camX;
      const dy = (p.pos.y - origin.y) - camY;
      const dz = (p.pos.z - origin.z) - camZ;
      p.distSq = dx * dx + dy * dy + dz * dz;
      order[i] = i;
    }
    order.length = activeCount;
    order.sort(byDistance);

    for (let slot = 0; slot < activeCount; slot++) {
      const p = pool[order[slot]];
      centers.setXYZ(slot, p.pos.x - origin.x, p.pos.y - origin.y, p.pos.z - origin.z);
      params.setXYZW(slot, p.size, p.age / p.maxAge, p.seed, p.rot);
    }
    centers.needsUpdate = true;
    params.needsUpdate = true;
    geometry.instanceCount = activeCount;
    mesh.visible = true;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
    mesh.removeFromParent();
  }

  return { mesh, update, dispose, getActiveCount: () => activeCount };
}
