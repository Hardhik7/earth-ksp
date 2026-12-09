import {
  AdditiveBlending, BufferAttribute, DoubleSide, DynamicDrawUsage,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial,
} from 'three';
import { add, cross, length, rotate, scale, sub, unit, vec } from '../physics/vectors.js';
import { buildActiveHullPrimitives } from './plasmaGeometry.js';
import {
  PLASMA_SPARKS_FRAGMENT_SHADER,
  PLASMA_SPARKS_VERTEX_SHADER,
} from './shaders/plasmaSparks.glsl.js';

export const MAX_SPARK_PARTICLES = 220;

const clamp01 = v => Math.max(0, Math.min(1, v));

function createRibbonGeometry(maxInstances) {
  const geometry = new InstancedBufferGeometry();
  const positions = new Float32Array([0, -0.5, 0, 1, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);

  const centers = new InstancedBufferAttribute(new Float32Array(maxInstances * 3), 3).setUsage(DynamicDrawUsage);
  const trails = new InstancedBufferAttribute(new Float32Array(maxInstances * 3), 3).setUsage(DynamicDrawUsage);
  const params = new InstancedBufferAttribute(new Float32Array(maxInstances * 4), 4).setUsage(DynamicDrawUsage);
  const styles = new InstancedBufferAttribute(new Float32Array(maxInstances * 2), 2).setUsage(DynamicDrawUsage);

  geometry.setAttribute('aCenter', centers);
  geometry.setAttribute('aTrail', trails);
  geometry.setAttribute('aParams', params);
  geometry.setAttribute('aStyle', styles);
  geometry.instanceCount = 0;
  return { geometry, centers, trails, params, styles };
}

function orthogonalBasis(dir) {
  const ref = Math.abs(dir.y) < 0.85 ? vec(0, 1, 0) : vec(1, 0, 0);
  const t1 = unit(cross(ref, dir));
  return { t1, t2: cross(dir, t1) };
}

export function createPlasmaSparks() {
  const { geometry, centers, trails, params, styles } = createRibbonGeometry(MAX_SPARK_PARTICLES);
  const material = new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: PLASMA_SPARKS_VERTEX_SHADER,
    fragmentShader: PLASMA_SPARKS_FRAGMENT_SHADER,
    transparent: true,
    premultipliedAlpha: false,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 3.58;
  mesh.frustumCulled = false;
  mesh.visible = false;

  const pool = Array.from({ length: MAX_SPARK_PARTICLES }, () => ({
    age: 0, maxAge: 0.6, baseLen: 8, width: 0.2, dragAccel: 140,
    seed: 0, colorMix: 0, brightness: 1,
    pos: vec(), vel: vec(), turb: vec(),
  }));

  let activeCount = 0;
  let spawnCarry = 0;
  let prevTime = null;
  let prevPosition = null;
  let prevVehicle = null;
  let cachedVehicle = null;
  let cachedStage = -1;
  let hullPrimitives = [];
  let prng = 948271635;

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

  function ensureHullPrimitives(state) {
    const activeStage = state.activeStage ?? 0;
    if (cachedVehicle !== state.vehicle || cachedStage !== activeStage) {
      cachedVehicle = state.vehicle;
      cachedStage = activeStage;
      hullPrimitives = state.vehicle ? buildActiveHullPrimitives(state.vehicle, activeStage) : [];
    }
    return hullPrimitives;
  }

  function sampleWindwardSpawn(state, ctx, wakeDir, t1, t2) {
    const minor = ctx.radius ?? 1.5;
    const f = ctx.flowLocal ?? vec(0, 1, 0);
    const prims = ensureHullPrimitives(state);

    if (prims.length > 0 && ctx.attitude) {
      const lat = Math.hypot(f.x, f.z);
      const ax = f.y;
      const capScale = Math.max(0, Math.abs(ax) - 0.1) * 0.45;
      const weights = prims.map(p => {
        const sideW = Math.PI * ((p.rBottom + p.rTop) * 0.5) * p.height * (0.25 + 0.75 * lat);
        const capR = ax >= 0 ? p.rTop : p.rBottom;
        const capW = Math.PI * capR * capR * capScale;
        return { p, sideW, capW, capR, total: Math.max(1e-4, sideW + capW) };
      });
      const totalWeight = weights.reduce((s, w) => s + w.total, 0);
      let pick = rand() * totalWeight;
      let chosen = weights[weights.length - 1];
      for (const entry of weights) {
        pick -= entry.total;
        if (pick <= 0) { chosen = entry; break; }
      }
      const { p, sideW, capW, capR } = chosen;
      let lx, ly, lz, normalLocal;

      if (capW > 0 && rand() * (sideW + capW) < capW) {
        const a = rand() * Math.PI * 2;
        const r = capR * Math.sqrt(rand());
        lx = p.x + Math.cos(a) * r;
        ly = ax >= 0 ? p.yBase + p.height : p.yBase;
        lz = p.z + Math.sin(a) * r;
        normalLocal = vec(Math.cos(a) * 0.35, ax >= 0 ? 1 : -1, Math.sin(a) * 0.35);
      } else {
        const t = rand();
        ly = p.yBase + t * p.height;
        const r = p.rBottom + (p.rTop - p.rBottom) * t;
        const theta = lat > 1e-3 ? Math.atan2(f.z, f.x) + (rand() - 0.5) * Math.PI * 0.96 : rand() * Math.PI * 2;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        lx = p.x + ct * r;
        lz = p.z + st * r;
        normalLocal = vec(ct, 0, st);
      }

      const spawnOffset = rotate({ x: lx, y: ly - (state.comY ?? 0), z: lz }, ctx.attitude);
      const swirl = add(scale(t1, (rand() - 0.5) * 0.45), scale(t2, (rand() - 0.5) * 0.45));
      const radial = unit(add(rotate(unit(normalLocal), ctx.attitude), swirl));
      return { spawnOffset, radial };
    }

    const angle = rand() * Math.PI * 2;
    const radial = add(scale(t1, Math.cos(angle)), scale(t2, Math.sin(angle)));
    const rimRadius = minor * (0.72 + 0.35 * rand());
    const spawnOffset = add(scale(radial, rimRadius), scale(wakeDir, (rand() - 0.35) * minor * 0.35));
    return { spawnOffset, radial };
  }

  function emit(state, ctx) {
    if (activeCount >= MAX_SPARK_PARTICLES) return;
    const { airWorld, intensity, orbital, ablationBoost, speed } = ctx;
    const minor = ctx.radius ?? 1.5;
    const wakeDir = scale(airWorld, -1);
    const { t1, t2 } = orthogonalBasis(airWorld);

    const { spawnOffset, radial } = sampleWindwardSpawn(state, ctx, wakeDir, t1, t2);
    const spawnPos = add(state.position, spawnOffset);

    const speedFactor = 0.55 + 0.85 * clamp01(speed / 6500);
    const vBack = (32 + 95 * rand()) * speedFactor * (0.65 + 0.55 * intensity + 0.35 * ablationBoost);
    const vRad = (4.5 + 22 * rand()) * (0.6 + 0.6 * intensity + 0.4 * ablationBoost);
    const baseVel = state.velocity ?? vec();
    const relVel = add(scale(wakeDir, vBack), scale(radial, vRad));

    const p = pool[activeCount++];
    const bigChunk = rand() < (0.18 + 0.14 * ablationBoost);
    p.age = 0;
    p.maxAge = (bigChunk ? 0.65 : 0.32) + rand() * (bigChunk ? 0.72 : 0.48);
    p.baseLen = (bigChunk ? 11.5 : 4.2) + rand() * (bigChunk ? 18.0 : 9.5) * (0.7 + 0.55 * orbital + 0.35 * ablationBoost);
    p.width = Math.max(0.11, minor * (bigChunk ? 0.14 : 0.085) * (0.75 + 0.65 * rand()));
    p.dragAccel = (90 + 210 * rand()) * speedFactor * (0.7 + 0.6 * intensity);
    p.seed = rand();
    const cyanChance = 0.04 + 0.22 * orbital + 0.08 * clamp01(ablationBoost);
    p.colorMix = rand() < cyanChance ? (0.74 + 0.26 * rand()) : 0;
    p.brightness = clamp01(0.62 + 0.38 * intensity + 0.25 * ablationBoost);
    p.pos = spawnPos;
    p.vel = add(baseVel, relVel);
    p.turb = add(scale(t1, (rand() - 0.5) * 34), scale(t2, (rand() - 0.5) * 34));
  }

  function update(state, ctx) {
    const time = state.time ?? 0;
    material.uniforms.uTime.value = time;

    const pos = state.position ?? vec();
    const vel = state.velocity ?? vec();
    const dt = prevTime === null ? 0 : Math.max(0, time - prevTime);
    const maxStepDist = Math.max(2500, ctx.speed * Math.max(dt, 0.05) * 2.5 + 800);
    const jumped = prevPosition && length(sub(pos, prevPosition)) > maxStepDist;

    if (
      prevTime === null || time < prevTime || dt > 1.5 || jumped
      || state.vehicle !== prevVehicle || state.crashed || state.landed
    ) {
      reset();
      prevTime = time;
      prevPosition = { ...pos };
      prevVehicle = state.vehicle;
    } else {
      prevTime = time;
      prevPosition = { ...pos };
      prevVehicle = state.vehicle;
    }

    const wakeDir = scale(ctx.airWorld, -1);
    if (dt > 0 && dt <= 1.5) {
      for (let i = activeCount - 1; i >= 0; i--) {
        const p = pool[i];
        p.age += dt;
        if (p.age >= p.maxAge) {
          pool[i] = pool[--activeCount];
          pool[activeCount] = p;
          continue;
        }
        const wave = Math.sin(time * 19 + p.seed * 31.4);
        const accel = add(scale(wakeDir, p.dragAccel), scale(p.turb, wave));
        p.vel = add(p.vel, scale(accel, dt));
        p.pos = add(p.pos, scale(p.vel, dt));
      }
    }

    const emitActive = !state.crashed && !state.landed && ctx.intensity > 0.05;
    if (emitActive && dt > 0 && dt <= 1.5) {
      const radius = Math.max(0.5, ctx.radius ?? 1.5);
      const height = Math.max(radius * 2, ctx.height ?? radius * 4);
      const spanScale = Math.min(2.4, Math.max(1.0, Math.sqrt(height / (radius * 4))));
      const rate = (26 + 145 * Math.pow(ctx.intensity, 0.80))
        * spanScale * (0.75 + 0.55 * ctx.orbital + 0.85 * ctx.ablationBoost);
      spawnCarry += Math.min(dt, 0.1) * rate;
      while (spawnCarry >= 1 && activeCount < MAX_SPARK_PARTICLES) {
        emit(state, ctx);
        spawnCarry -= 1;
      }
      if (activeCount >= MAX_SPARK_PARTICLES) spawnCarry = 0;
    } else if (!emitActive) {
      spawnCarry = 0;
    }

    if (activeCount === 0) {
      mesh.visible = false;
      geometry.instanceCount = 0;
      return;
    }

    for (let i = 0; i < activeCount; i++) {
      const p = pool[i];
      const ageNorm = p.age / p.maxAge;
      const relVel = sub(p.vel, vel);
      const relSpeed = length(relVel);
      const trailDir = relSpeed > 1e-3 ? scale(relVel, 1 / relSpeed) : wakeDir;
      const stretch = p.baseLen * (0.55 + 0.85 * Math.min(1.6, relSpeed / 95)) * (0.65 + 0.55 * Math.sqrt(ageNorm));

      centers.setXYZ(i, p.pos.x - pos.x, p.pos.y - pos.y, p.pos.z - pos.z);
      trails.setXYZ(i, trailDir.x, trailDir.y, trailDir.z);
      params.setXYZW(i, stretch, p.width, ageNorm, p.brightness);
      styles.setXY(i, p.seed, p.colorMix);
    }

    centers.needsUpdate = true;
    trails.needsUpdate = true;
    params.needsUpdate = true;
    styles.needsUpdate = true;
    geometry.instanceCount = activeCount;
    mesh.visible = true;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
    mesh.removeFromParent();
  }

  return { mesh, update, reset, dispose, getActiveCount: () => activeCount };
}
