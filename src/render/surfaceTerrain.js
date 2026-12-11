import {
  BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector2, Vector3,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { BOULDER_FRAG, BOULDER_VERT, TERRAIN_FRAG, TERRAIN_VERT } from './shaders/terrainShaders.js';
import { createRockGeometry, hash3, sampleElevation, smoothstep, TERRAIN_BIOMES } from './terrainNoise.js';

export { TERRAIN_BIOMES };

const GRID_N = 80;
const INNER_CELLS = 18;
const INNER_SPAN = 108;
const PATCH_RADIUS = 6400;
const SNAP_STEP = 48;
const REBASE_DIST = 1800;
const FLAT_RADIUS = 25;
const BOULDER_CLEAR = 15.5;

function resolveTier(quality, tier) {
  const id = quality?.id ?? quality?.name ?? quality?.preset ?? quality?.tier;
  if (id) return id;
  for (const key of ['very-low', 'low', 'medium', 'default']) {
    if (presets?.[key] && quality === presets[key]) return key;
  }
  if (tier.simplePlanetMaterial) return tier.atmosphereRim === false ? 'very-low' : 'low';
  return tier.planetTextureWidth <= 512 ? 'medium' : 'default';
}

function buildAxisCoords() {
  const arr = new Float64Array(GRID_N + 1);
  const half = GRID_N / 2;
  for (let i = 0; i <= GRID_N; i++) {
    const u = i - half, s = Math.sign(u), a = Math.abs(u);
    arr[i] = a <= INNER_CELLS
      ? s * (a / INNER_CELLS) * INNER_SPAN
      : s * (INNER_SPAN + (PATCH_RADIUS - INNER_SPAN) * Math.pow((a - INNER_CELLS) / (half - INNER_CELLS), 2.35));
  }
  return arr;
}

export function createSurfaceTerrain(scene, biomeId, radius, quality = presets.default) {
  const biome = TERRAIN_BIOMES[biomeId] ?? TERRAIN_BIOMES.mars;
  const group = new Group();
  group.visible = false;
  scene.add(group);

  const axis = buildAxisCoords();
  const stride = GRID_N + 1;
  const count = stride * stride;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const localXZ = new Float32Array(count * 2);
  const indices = new Uint16Array(GRID_N * GRID_N * 6);
  let k = 0;
  for (let iz = 0; iz < GRID_N; iz++) {
    for (let ix = 0; ix < GRID_N; ix++) {
      const a = iz * stride + ix, b = a + 1, c = a + stride, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('aLocalXZ', new BufferAttribute(localXZ, 2));
  geo.setIndex(new BufferAttribute(indices, 1));

  const mat = new ShaderMaterial({
    transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) }, uUp: { value: new Vector3(0, 1, 0) },
      uGridOffset: { value: new Vector2() }, uFade: { value: 0 }, uDetail: { value: 1 },
      uHazeDensity: { value: biome.hazeDensity },
      uDustCol: { value: new Vector3(...biome.dustColor) }, uRockCol: { value: new Vector3(...biome.rockColor) },
      uPebbleCol: { value: new Vector3(...biome.pebbleColor) },
      uHazeDay: { value: new Vector3(...biome.hazeDay) }, uHazeTwil: { value: new Vector3(...biome.hazeTwilight) },
    },
    vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  group.add(mesh);

  const MAX_ROCKS = 220;
  const rockGeo = createRockGeometry();
  const rockTints = new Float32Array(MAX_ROCKS * 3);
  rockGeo.setAttribute('aTint', new InstancedBufferAttribute(rockTints, 3));
  const rockMat = new ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) }, uUp: { value: new Vector3(0, 1, 0) },
      uHazeDay: { value: new Vector3(...biome.hazeDay) }, uHazeTwil: { value: new Vector3(...biome.hazeTwilight) },
      uFade: { value: 0 }, uHazeDensity: { value: biome.hazeDensity },
    },
    vertexShader: BOULDER_VERT, fragmentShader: BOULDER_FRAG,
  });
  const boulders = new InstancedMesh(rockGeo, rockMat, MAX_ROCKS);
  boulders.frustumCulled = false;
  boulders.renderOrder = 3;
  boulders.visible = false;
  group.add(boulders);

  const anchorU = new Vector3(), eastF = new Vector3(), northF = new Vector3();
  const patchCenterF = new Vector3(), eW = new Vector3(), uW = new Vector3(), negNW = new Vector3();
  const basisMat = new Matrix4(), rockMat4 = new Matrix4(), rockQuat = new Quaternion();
  const rockPos = new Vector3(), rockScale = new Vector3(), zeroScale = new Vector3(0, 0, 0);
  let initialized = false, snapX = 0, snapZ = 0, flatX = 0, flatZ = 0, lastRockCount = -1;

  function rebaseAnchor(ux, uy, uz) {
    anchorU.set(ux, uy, uz).normalize();
    if (Math.abs(anchorU.y) < 0.99) eastF.set(anchorU.z, 0, -anchorU.x).normalize();
    else eastF.set(1, 0, 0);
    northF.crossVectors(anchorU, eastF).normalize();
    initialized = true;
  }

  function surfaceY(lx, lz, fX, fZ) {
    const px = patchCenterF.x + lx * eastF.x - lz * northF.x;
    const py = patchCenterF.y + lx * eastF.y - lz * northF.y;
    const pz = patchCenterF.z + lx * eastF.z - lz * northF.z;
    const padFlatten = smoothstep(FLAT_RADIUS, FLAT_RADIUS + 60, Math.hypot(lx - fX, lz - fZ));
    const edgeFade = 1 - smoothstep(4800, 6250, Math.hypot(lx, lz));
    return sampleElevation(px, py, pz, biome) * padFlatten * edgeFade;
  }

  function rebuildPatch(sx, sz, fX, fZ, rockCount) {
    snapX = sx; snapZ = sz; flatX = fX; flatZ = fZ; lastRockCount = rockCount;
    const cx = anchorU.x * radius + sx * eastF.x - sz * northF.x;
    const cy = anchorU.y * radius + sx * eastF.y - sz * northF.y;
    const cz = anchorU.z * radius + sx * eastF.z - sz * northF.z;
    const cLen = Math.hypot(cx, cy, cz);
    patchCenterF.set((cx / cLen) * radius, (cy / cLen) * radius, (cz / cLen) * radius);
    mat.uniforms.uGridOffset.value.set(((sx % 1024) + 1024) % 1024, ((sz % 1024) + 1024) % 1024);

    for (let iz = 0; iz <= GRID_N; iz++) {
      const lz = axis[iz];
      for (let ix = 0; ix <= GRID_N; ix++) {
        const lx = axis[ix], idx = iz * stride + ix;
        const h = surfaceY(lx, lz, fX, fZ);
        const d2 = lx * lx + lz * lz, len = Math.sqrt(radius * radius + d2), drop = d2 / (len + radius);
        const s = (radius + h) / len;
        positions[idx * 3] = lx * s;
        positions[idx * 3 + 1] = (h * radius - radius * drop) / len;
        positions[idx * 3 + 2] = lz * s;
        localXZ[idx * 2] = lx;
        localXZ[idx * 2 + 1] = lz;
      }
    }
    for (let iz = 0; iz <= GRID_N; iz++) {
      const zm = Math.max(0, iz - 1), zp = Math.min(GRID_N, iz + 1);
      for (let ix = 0; ix <= GRID_N; ix++) {
        const xm = Math.max(0, ix - 1), xp = Math.min(GRID_N, ix + 1);
        const iL = (iz * stride + xm) * 3, iR = (iz * stride + xp) * 3;
        const iD = (zm * stride + ix) * 3, iU = (zp * stride + ix) * 3;
        const dx0 = positions[iR] - positions[iL], dx1 = positions[iR + 1] - positions[iL + 1], dx2 = positions[iR + 2] - positions[iL + 2];
        const dz0 = positions[iU] - positions[iD], dz1 = positions[iU + 1] - positions[iD + 1], dz2 = positions[iU + 2] - positions[iD + 2];
        const nx = dz1 * dx2 - dz2 * dx1, ny = dz2 * dx0 - dz0 * dx2, nz = dz0 * dx1 - dz1 * dx0;
        const inv = 1 / (Math.hypot(nx, ny, nz) || 1), o = (iz * stride + ix) * 3;
        normals[o] = nx * inv; normals[o + 1] = ny * inv; normals[o + 2] = nz * inv;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.aLocalXZ.needsUpdate = true;

    boulders.count = rockCount;
    if (rockCount <= 0) return;
    const cell = 28, halfC = Math.ceil(Math.sqrt(rockCount) * 0.5) + 1;
    const baseGX = Math.round(sx / cell), baseGZ = Math.round(sz / cell);
    let placed = 0;
    for (let gz = -halfC; gz <= halfC && placed < rockCount; gz++) {
      for (let gx = -halfC; gx <= halfC && placed < rockCount; gx++) {
        const ix = baseGX + gx, iz = baseGZ + gz;
        const h0 = hash3(ix, iz, 11), h1 = hash3(ix, iz, 23), h2 = hash3(ix, iz, 37);
        const lx = (ix + 0.15 + 0.7 * h0) * cell - sx;
        const lz = (iz + 0.15 + 0.7 * h1) * cell - sz;
        const rSize = 0.28 + Math.pow(h2, 2.2) * 2.1;
        const dCraft = Math.hypot(lx - fX, lz - fZ);
        if (dCraft < BOULDER_CLEAR + rSize * 1.4 || Math.hypot(lx, lz) > 460) continue;
        const h = surfaceY(lx, lz, fX, fZ);
        const d2 = lx * lx + lz * lz, len = Math.sqrt(radius * radius + d2), drop = d2 / (len + radius);
        const sy = rSize * (0.55 + 0.45 * hash3(ix, iz, 53));
        rockPos.set(lx, (h * radius - radius * drop) / len - sy * 0.28, lz);
        rockQuat.setFromAxisAngle(
          new Vector3(h0 - 0.5, h1 + 0.2, h2 - 0.5).normalize(),
          hash3(ix, iz, 71) * Math.PI * 2,
        );
        rockScale.set(rSize * (0.75 + 0.5 * h1), sy, rSize * (0.75 + 0.5 * h0));
        rockMat4.compose(rockPos, rockQuat, rockScale);
        boulders.setMatrixAt(placed, rockMat4);
        const pal = biome.boulderColors[placed % biome.boulderColors.length];
        const shade = 0.8 + 0.35 * hash3(ix, iz, 89);
        rockTints[placed * 3] = pal[0] * shade;
        rockTints[placed * 3 + 1] = pal[1] * shade;
        rockTints[placed * 3 + 2] = pal[2] * shade;
        placed++;
      }
    }
    for (let i = placed; i < rockCount; i++) {
      rockMat4.compose(rockPos.set(0, -100, 0), rockQuat, zeroScale);
      boulders.setMatrixAt(i, rockMat4);
    }
    boulders.instanceMatrix.needsUpdate = true;
    rockGeo.attributes.aTint.needsUpdate = true;
  }

  return {
    update(center, origin, relativeCamera, rotY, sunlight, nextQuality = presets.default) {
      const tier = getPlanetTier(nextQuality);
      const tierName = resolveTier(nextQuality, tier);
      if (tierName === 'very-low') { group.visible = false; return; }

      const relOx = origin.x - center.x, relOy = origin.y - center.y, relOz = origin.z - center.z;
      const oDist = Math.hypot(relOx, relOy, relOz);
      const cDist = Math.hypot(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      const alt = Math.max(0, Math.min(oDist, cDist) - radius);
      if (alt >= 25000) { group.visible = false; return; }

      const ax = oDist < radius + 1e5 ? relOx : relativeCamera.x;
      const ay = oDist < radius + 1e5 ? relOy : relativeCamera.y;
      const az = oDist < radius + 1e5 ? relOz : relativeCamera.z;
      const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
      const fx = ax * cosR - az * sinR, fy = ay, fz = ax * sinR + az * cosR;
      const fLen = Math.hypot(fx, fy, fz) || 1;
      const ux = fx / fLen, uy = fy / fLen, uz = fz / fLen;

      if (!initialized) rebaseAnchor(ux, uy, uz);
      let dx = (ux * radius - anchorU.x * radius) * eastF.x + (uy * radius - anchorU.y * radius) * eastF.y + (uz * radius - anchorU.z * radius) * eastF.z;
      let dz = -((ux * radius - anchorU.x * radius) * northF.x + (uy * radius - anchorU.y * radius) * northF.y + (uz * radius - anchorU.z * radius) * northF.z);
      if (Math.hypot(dx, dz) > REBASE_DIST) { rebaseAnchor(ux, uy, uz); dx = 0; dz = 0; lastRockCount = -1; }

      const nextSX = Math.round(dx / SNAP_STEP) * SNAP_STEP;
      const nextSZ = Math.round(dz / SNAP_STEP) * SNAP_STEP;
      const craftLX = dx - nextSX, craftLZ = dz - nextSZ;
      const rockCount = tierName === 'low' ? 0 : tierName === 'medium' ? 150 : MAX_ROCKS;
      if (nextSX !== snapX || nextSZ !== snapZ || rockCount !== lastRockCount || Math.hypot(craftLX - flatX, craftLZ - flatZ) > 6) {
        rebuildPatch(nextSX, nextSZ, craftLX, craftLZ, rockCount);
      }

      const rotYVec = (v, out) => out.set(v.x * cosR + v.z * sinR, v.y, -v.x * sinR + v.z * cosR);
      const pWx = patchCenterF.x * cosR + patchCenterF.z * sinR;
      const pWy = patchCenterF.y;
      const pWz = -patchCenterF.x * sinR + patchCenterF.z * cosR;
      group.position.set(center.x + pWx - origin.x, center.y + pWy - origin.y, center.z + pWz - origin.z);
      rotYVec(eastF, eW); rotYVec(anchorU, uW); rotYVec(northF, negNW).negate();
      group.quaternion.setFromRotationMatrix(basisMat.makeBasis(eW, uW, negNW));

      const fade = smoothstep(25000, 4000, alt);
      const rockFade = smoothstep(8000, 2200, alt);
      mat.uniforms.uSunlight.value.copy(sunlight);
      mat.uniforms.uUp.value.copy(uW);
      mat.uniforms.uFade.value = fade;
      mat.uniforms.uDetail.value = tierName === 'low' ? 0 : 1;
      rockMat.uniforms.uSunlight.value.copy(sunlight);
      rockMat.uniforms.uUp.value.copy(uW);
      rockMat.uniforms.uFade.value = rockFade;
      boulders.visible = rockCount > 0 && rockFade > 0.01;
      group.visible = fade > 0.004;
    },
    dispose() {
      group.removeFromParent();
      geo.dispose();
      mat.dispose();
      rockGeo.dispose();
      rockMat.dispose();
    },
  };
}
