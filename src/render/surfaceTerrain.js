import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { TERRAIN_BIOMES } from './terrainBiomes.js';
import { createRockGeometry, hash3, paddedElevation, smoothstep } from './terrainNoise.js';
import { BOULDER_FRAG, BOULDER_VERT, TERRAIN_FRAG, TERRAIN_VERT } from './shaders/surfaceTerrain.js';
export { TERRAIN_BIOMES };

const GRID_N = 80, INNER_CELLS = 18, INNER_SPAN = 108, PATCH_RADIUS = 6400;
const SNAP_STEP = 48, REBASE_DIST = 1800, BOULDER_CLEAR = 15.5, MAX_ROCKS = 220;

const tmpColor = new Color();
const toLinear = ([r, g, b]) => { tmpColor.setRGB(r, g, b, SRGBColorSpace); return new Vector3(tmpColor.r, tmpColor.g, tmpColor.b); };

function resolveTier(quality, tier) {
  const id = quality?.id ?? quality?.name ?? quality?.preset ?? quality?.tier;
  if (id) return id;
  for (const key of ['very-low', 'low', 'medium', 'default']) if (presets?.[key] && quality === presets[key]) return key;
  if (tier.simplePlanetMaterial) return tier.atmosphereRim === false ? 'very-low' : 'low';
  return tier.planetTextureWidth <= 512 ? 'medium' : 'default';
}

function buildAxisCoords() {
  const arr = new Float64Array(GRID_N + 1), half = GRID_N / 2;
  for (let i = 0; i <= GRID_N; i++) {
    const u = i - half, s = Math.sign(u), a = Math.abs(u);
    arr[i] = a <= INNER_CELLS ? s * (a / INNER_CELLS) * INNER_SPAN
      : s * (INNER_SPAN + (PATCH_RADIUS - INNER_SPAN) * Math.pow((a - INNER_CELLS) / (half - INNER_CELLS), 2.35));
  }
  return arr;
}

const rotYVec = (v, cosR, sinR, out) => out.set(v.x * cosR + v.z * sinR, v.y, -v.x * sinR + v.z * cosR);

export function createSurfaceTerrain(scene, biomeId, radius, quality = presets.default) {
  const biome = TERRAIN_BIOMES[biomeId] ?? TERRAIN_BIOMES.mars, isVenus = biomeId === 'venus';
  const group = new Group(); group.visible = false; scene.add(group);
  const axis = buildAxisCoords(), stride = GRID_N + 1, count = stride * stride;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const localXZ = new Float32Array(count * 2), planetDirs = new Float32Array(count * 3);
  const reliefs = new Float32Array(count), indices = new Uint16Array(GRID_N * GRID_N * 6);
  for (let iz = 0, k = 0; iz < GRID_N; iz++) {
    for (let ix = 0; ix < GRID_N; ix++) {
      const a = iz * stride + ix, b = a + 1, c = a + stride, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b; indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('aLocalXZ', new BufferAttribute(localXZ, 2));
  geo.setAttribute('aPlanetDir', new BufferAttribute(planetDirs, 3));
  geo.setAttribute('aRelief', new BufferAttribute(reliefs, 1));
  geo.setIndex(new BufferAttribute(indices, 1));

  const linearBoulders = biome.boulderColors.map(toLinear);
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: {
      uPlanetMap: { value: null }, uHasPlanetMap: { value: 0 },
      uSunlight: { value: new Vector3(1, 0, 0) }, uUp: { value: new Vector3(0, 1, 0) },
      uEast: { value: new Vector3(1, 0, 0) }, uSouth: { value: new Vector3(0, 0, 1) },
      uLamp: { value: new Vector3() }, uLampDir: { value: new Vector3() }, uLampOn: { value: 0 },
      uGridOffset: { value: new Vector2() }, uCenterXZ: { value: new Vector2() }, uInvRadius: { value: 1 / radius },
      uFade: { value: 0 }, uHeightFade: { value: 0 }, uDetail: { value: 1 }, uHazeFade: { value: 0 },
      uVenusBlend: { value: 0 }, uHazeDensity: { value: biome.hazeDensity },
      uRippleWeight: { value: biome.rippleWeight }, uAmbientBoost: { value: biome.ambientBoost },
      uDustCol: { value: toLinear(biome.dustColor) }, uRockCol: { value: toLinear(biome.rockColor) },
      uPebbleCol: { value: toLinear(biome.pebbleColor) },
      uHazeDay: { value: toLinear(biome.hazeDay) }, uHazeTwil: { value: toLinear(biome.hazeTwilight) },
    },
    vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
  });
  const mesh = new Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2; group.add(mesh);

  const rockGeo = createRockGeometry(), rockTints = new Float32Array(MAX_ROCKS * 3);
  rockGeo.setAttribute('aTint', new InstancedBufferAttribute(rockTints, 3));
  const rockMat = new ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) }, uUp: { value: new Vector3(0, 1, 0) },
      uHazeDay: { value: toLinear(biome.hazeDay) }, uHazeTwil: { value: toLinear(biome.hazeTwilight) },
      uFade: { value: 0 }, uHazeFade: { value: 0 }, uHazeDensity: { value: biome.hazeDensity },
      uAmbientBoost: { value: biome.ambientBoost },
    },
    vertexShader: BOULDER_VERT, fragmentShader: BOULDER_FRAG,
  });
  const boulders = new InstancedMesh(rockGeo, rockMat, MAX_ROCKS);
  boulders.frustumCulled = false; boulders.renderOrder = 3; boulders.visible = false; group.add(boulders);

  const anchorU = { x: 0, y: 0, z: 0 }, eastF = { x: 0, y: 0, z: 0 };
  const northF = { x: 0, y: 0, z: 0 }, patchCenterF = { x: 0, y: 0, z: 0 };
  const eW = new Vector3(), uW = new Vector3(), negNW = new Vector3(), basisMat = new Matrix4();
  const rockMat4 = new Matrix4(), rockQuat = new Quaternion(), rockPos = new Vector3();
  const rockScale = new Vector3(), rockAxis = new Vector3(), zeroScale = new Vector3(0, 0, 0);
  const pad = new Vector3(), point = new Vector3();
  let walking = false, initialized = false, snapX = 0, snapZ = 0, flatX = 0, flatZ = 0, lastRockCount = -1;

  function rebaseAnchor(ux, uy, uz) {
    const invU = 1 / (Math.hypot(ux, uy, uz) || 1);
    anchorU.x = ux * invU; anchorU.y = uy * invU; anchorU.z = uz * invU;
    if (Math.hypot(anchorU.x, anchorU.z) > 1e-10) {
      const invE = 1 / (Math.hypot(anchorU.z, -anchorU.x) || 1);
      eastF.x = anchorU.z * invE; eastF.y = 0; eastF.z = -anchorU.x * invE;
    } else { eastF.x = 1; eastF.y = 0; eastF.z = 0; }
    const nx = anchorU.y * eastF.z - anchorU.z * eastF.y, ny = anchorU.z * eastF.x - anchorU.x * eastF.z, nz = anchorU.x * eastF.y - anchorU.y * eastF.x;
    const invN = 1 / (Math.hypot(nx, ny, nz) || 1);
    northF.x = nx * invN; northF.y = ny * invN; northF.z = nz * invN;
    initialized = true;
  }

  function surfacePoint(lx, lz, idx = -1) {
    point.copy(patchCenterF).addScaledVector(eastF, lx).addScaledVector(northF, -lz).setLength(radius);
    const span = Math.hypot(lx, lz);
    const lift = 0.08 + (walking ? 0 : Math.min(5, span * span * 2e-5));
    const relief = Math.max(0, paddedElevation(point.x, point.y, point.z, pad, biome)) * (1 - smoothstep(4800, 6250, span));
    if (idx >= 0) {
      const invR = 1 / radius, o = idx * 3;
      planetDirs[o] = point.x * invR; planetDirs[o + 1] = point.y * invR; planetDirs[o + 2] = point.z * invR;
      reliefs[idx] = relief;
    }
    point.multiplyScalar(1 + (relief + lift) / radius).sub(patchCenterF);
    return point.set(point.dot(eastF), point.dot(anchorU), -point.dot(northF));
  }

  function rebuildPatch(sx, sz, fX, fZ, rockCount) {
    snapX = sx; snapZ = sz; flatX = fX; flatZ = fZ; lastRockCount = rockCount;
    const cx = anchorU.x * radius + sx * eastF.x - sz * northF.x;
    const cy = anchorU.y * radius + sx * eastF.y - sz * northF.y;
    const cz = anchorU.z * radius + sx * eastF.z - sz * northF.z;
    const invC = radius / Math.hypot(cx, cy, cz);
    patchCenterF.x = cx * invC; patchCenterF.y = cy * invC; patchCenterF.z = cz * invC;
    mat.uniforms.uGridOffset.value.set(((sx % 1024) + 1024) % 1024, ((sz % 1024) + 1024) % 1024);
    mat.uniforms.uCenterXZ.value.set(
      patchCenterF.x * eastF.x + patchCenterF.y * eastF.y + patchCenterF.z * eastF.z,
      -(patchCenterF.x * northF.x + patchCenterF.y * northF.y + patchCenterF.z * northF.z),
    );
    for (let iz = 0; iz <= GRID_N; iz++) {
      const lz = axis[iz];
      for (let ix = 0; ix <= GRID_N; ix++) {
        const lx = axis[ix], idx = iz * stride + ix;
        surfacePoint(lx, lz, idx).toArray(positions, idx * 3);
        localXZ[idx * 2] = lx; localXZ[idx * 2 + 1] = lz;
      }
    }
    for (let iz = 0; iz <= GRID_N; iz++) {
      const zm = Math.max(0, iz - 1), zp = Math.min(GRID_N, iz + 1);
      for (let ix = 0; ix <= GRID_N; ix++) {
        const xm = Math.max(0, ix - 1), xp = Math.min(GRID_N, ix + 1);
        const iL = (iz * stride + xm) * 3, iR = (iz * stride + xp) * 3, iD = (zm * stride + ix) * 3, iU = (zp * stride + ix) * 3;
        const dx0 = positions[iR] - positions[iL], dx1 = positions[iR + 1] - positions[iL + 1], dx2 = positions[iR + 2] - positions[iL + 2];
        const dz0 = positions[iU] - positions[iD], dz1 = positions[iU + 1] - positions[iD + 1], dz2 = positions[iU + 2] - positions[iD + 2];
        const nx = dz1 * dx2 - dz2 * dx1, ny = dz2 * dx0 - dz0 * dx2, nz = dz0 * dx1 - dz1 * dx0;
        const inv = 1 / (Math.hypot(nx, ny, nz) || 1), o = (iz * stride + ix) * 3;
        normals[o] = nx * inv; normals[o + 1] = ny * inv; normals[o + 2] = nz * inv;
      }
    }
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = geo.attributes.aLocalXZ.needsUpdate =
      geo.attributes.aPlanetDir.needsUpdate = geo.attributes.aRelief.needsUpdate = true;
    boulders.count = rockCount;
    if (rockCount <= 0) return;
    const cell = 28, halfC = Math.ceil(Math.sqrt(rockCount) * 0.5) + 1, baseGX = Math.round(sx / cell), baseGZ = Math.round(sz / cell);
    let placed = 0;
    for (let gz = -halfC; gz <= halfC && placed < rockCount; gz++) {
      for (let gx = -halfC; gx <= halfC && placed < rockCount; gx++) {
        const ix = baseGX + gx, iz = baseGZ + gz, h0 = hash3(ix, iz, 11), h1 = hash3(ix, iz, 23), h2 = hash3(ix, iz, 37);
        const lx = (ix + 0.15 + 0.7 * h0) * cell - sx, lz = (iz + 0.15 + 0.7 * h1) * cell - sz, rSize = 0.28 + Math.pow(h2, 2.2) * 2.1;
        if (Math.hypot(lx - fX, lz - fZ) < BOULDER_CLEAR + rSize * 1.4 || Math.hypot(lx, lz) > 460) continue;
        const sy = rSize * (0.55 + 0.45 * hash3(ix, iz, 53));
        rockPos.copy(surfacePoint(lx, lz)); rockPos.y -= sy * 0.28;
        rockQuat.setFromAxisAngle(rockAxis.set(h0 - 0.5, h1 + 0.2, h2 - 0.5).normalize(), hash3(ix, iz, 71) * Math.PI * 2);
        rockScale.set(rSize * (0.75 + 0.5 * h1), sy, rSize * (0.75 + 0.5 * h0));
        boulders.setMatrixAt(placed, rockMat4.compose(rockPos, rockQuat, rockScale));
        const pal = linearBoulders[placed % linearBoulders.length], shade = 0.8 + 0.35 * hash3(ix, iz, 89);
        rockTints[placed * 3] = pal.x * shade; rockTints[placed * 3 + 1] = pal.y * shade; rockTints[placed * 3 + 2] = pal.z * shade;
        placed++;
      }
    }
    for (let i = placed; i < rockCount; i++) boulders.setMatrixAt(i, rockMat4.compose(rockPos.set(0, -100, 0), rockQuat, zeroScale));
    boulders.instanceMatrix.needsUpdate = rockGeo.attributes.aTint.needsUpdate = true;
  }

  return {
    update(center, origin, relativeCamera, rotY, sunlight, nextQuality = presets.default, eva = null, landed = false, planetAlbedo = null) {
      const tier = getPlanetTier(nextQuality), tierName = resolveTier(nextQuality, tier);
      if (tierName === 'very-low') { group.visible = false; return; }
      const relOx = origin.x - center.x, relOy = origin.y - center.y, relOz = origin.z - center.z;
      const oDist = Math.hypot(relOx, relOy, relOz), cDist = Math.hypot(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      const alt = Math.max(0, Math.min(oDist, cDist) - radius);
      if (alt >= 25000) { group.visible = false; return; }
      const nearO = oDist < radius + 1e5, focus = eva?.position;
      mat.uniforms.uLampOn.value = eva?.light ? 1 : 0;
      if (eva?.light) {
        mat.uniforms.uLamp.value.copy(focus).sub({ x: relOx, y: relOy, z: relOz }).addScaledVector(eva.up, 1.66);
        mat.uniforms.uLampDir.value.copy(eva.facing).addScaledVector(eva.up, -0.23).normalize();
      }
      if (walking !== Boolean(focus || landed)) { walking = Boolean(focus || landed); lastRockCount = -1; }
      const ax = focus?.x ?? (nearO ? relOx : relativeCamera.x), ay = focus?.y ?? (nearO ? relOy : relativeCamera.y), az = focus?.z ?? (nearO ? relOz : relativeCamera.z);
      const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
      const fx = ax * cosR - az * sinR, fy = ay, fz = ax * sinR + az * cosR, fLen = Math.hypot(fx, fy, fz) || 1;
      const ux = fx / fLen, uy = fy / fLen, uz = fz / fLen;
      if (!initialized) rebaseAnchor(ux, uy, uz);
      let dx = (ux * radius - anchorU.x * radius) * eastF.x + (uy * radius - anchorU.y * radius) * eastF.y + (uz * radius - anchorU.z * radius) * eastF.z;
      let dz = -((ux * radius - anchorU.x * radius) * northF.x + (uy * radius - anchorU.y * radius) * northF.y + (uz * radius - anchorU.z * radius) * northF.z);
      if (Math.hypot(dx, dz) > REBASE_DIST) { rebaseAnchor(ux, uy, uz); dx = 0; dz = 0; lastRockCount = -1; }
      const nextSX = Math.round(dx / SNAP_STEP) * SNAP_STEP, nextSZ = Math.round(dz / SNAP_STEP) * SNAP_STEP;
      const inv = radius / (oDist || 1);
      if (nearO) pad.set(relOx * cosR - relOz * sinR, relOy, relOx * sinR + relOz * cosR).multiplyScalar(inv);
      else pad.set(ux, uy, uz).multiplyScalar(radius);
      const ox = (relOx * cosR - relOz * sinR) * inv - anchorU.x * radius, oy = relOy * inv - anchorU.y * radius, oz = (relOx * sinR + relOz * cosR) * inv - anchorU.z * radius;
      const craftLX = focus ? ox * eastF.x + oy * eastF.y + oz * eastF.z - nextSX : dx - nextSX;
      const craftLZ = focus ? -(ox * northF.x + oy * northF.y + oz * northF.z) - nextSZ : dz - nextSZ;
      const rockCount = tierName === 'low' ? 0 : tierName === 'medium' ? 150 : MAX_ROCKS;
      if (nextSX !== snapX || nextSZ !== snapZ || rockCount !== lastRockCount || Math.hypot(craftLX - flatX, craftLZ - flatZ) > 6) {
        rebuildPatch(nextSX, nextSZ, craftLX, craftLZ, rockCount);
      }
      const pWx = patchCenterF.x * cosR + patchCenterF.z * sinR, pWz = -patchCenterF.x * sinR + patchCenterF.z * cosR;
      group.position.set(center.x + pWx - origin.x, center.y + patchCenterF.y - origin.y, center.z + pWz - origin.z);
      rotYVec(eastF, cosR, sinR, eW); rotYVec(anchorU, cosR, sinR, uW); rotYVec(northF, cosR, sinR, negNW).negate();
      group.quaternion.setFromRotationMatrix(basisMat.makeBasis(eW, uW, negNW));
      const fade = smoothstep(18000, 2500, alt), rockFade = smoothstep(8000, 2200, alt);
      const hazeBase = smoothstep(12000, 1000, alt), hazeFade = hazeBase * hazeBase;
      const hasMap = Boolean(planetAlbedo);
      mat.uniforms.uPlanetMap.value = hasMap ? planetAlbedo : null;
      mat.uniforms.uHasPlanetMap.value = hasMap ? 1 : 0;
      mat.uniforms.uSunlight.value.copy(sunlight); mat.uniforms.uUp.value.copy(uW);
      mat.uniforms.uEast.value.copy(eW); mat.uniforms.uSouth.value.copy(negNW);
      mat.uniforms.uFade.value = fade; mat.uniforms.uHeightFade.value = fade;
      mat.uniforms.uDetail.value = tierName === 'low' ? 0 : 1;
      mat.uniforms.uHazeFade.value = hazeFade;
      mat.uniforms.uVenusBlend.value = isVenus ? smoothstep(8000, 600, alt) : 0;
      rockMat.uniforms.uSunlight.value.copy(sunlight); rockMat.uniforms.uUp.value.copy(uW);
      rockMat.uniforms.uFade.value = rockFade; rockMat.uniforms.uHazeFade.value = hazeFade;
      boulders.visible = rockCount > 0 && rockFade > 0.01;
      group.visible = fade > 0.004;
    },
    hide() { group.visible = false; },
    dispose() { group.removeFromParent(); geo.dispose(); mat.dispose(); rockGeo.dispose(); rockMat.dispose(); },
  };
}
