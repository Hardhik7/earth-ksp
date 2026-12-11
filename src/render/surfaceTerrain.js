import { BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector2, Vector3 } from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { TERRAIN_BIOMES } from './terrainBiomes.js';
import { createRockGeometry, hash3, sampleElevation, smoothstep } from './terrainNoise.js';
export { TERRAIN_BIOMES };

const GRID_N = 80, INNER_CELLS = 18, INNER_SPAN = 108, PATCH_RADIUS = 6400;
const SNAP_STEP = 48, REBASE_DIST = 1800, FLAT_RADIUS = 25, BOULDER_CLEAR = 15.5, MAX_ROCKS = 220;

const LIGHT_HAZE_GLSL = `float sunElev = dot(uUp, uSunlight);
  float day = smoothstep(-0.14, 0.18, sunElev), ndl = max(dot(N, uSunlight), 0.0);
  float dirW = mix(1.05, 0.68, clamp((uAmbientBoost - 1.0) * 0.6, 0.0, 1.0));
  vec3 ambTint = mix(vec3(1.0), mix(vec3(1.0), uHazeDay, 0.55), step(0.001, uHazeDensity));
  float hemi = 0.5 + 0.5 * dot(N, uUp), night = 0.008 + 0.006 * clamp(uAmbientBoost, 0.0, 1.0);
  vec3 col = alb * (ndl * dirW * day + ambTint * (0.14 * uAmbientBoost * hemi * day + night));
  if (uHazeDensity > 0.001) {
    float haze = 1.0 - exp(-vDist * 0.00024 * uHazeDensity);
    vec3 hazeCol = mix(uHazeTwil, uHazeDay, smoothstep(-0.08, 0.28, sunElev)) * smoothstep(-0.22, 0.06, sunElev);
    col = mix(col, hazeCol, clamp(haze, 0.0, 0.96));
  }`;

const TERRAIN_VERT = `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 aLocalXZ; uniform vec2 uGridOffset;
varying vec3 vN; varying vec2 vXZ; varying float vDist, vEdgeDist;
void main() {
  vN = normalize(mat3(modelMatrix) * normal); vXZ = aLocalXZ + uGridOffset; vEdgeDist = length(aLocalXZ);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vDist = length(mvPosition.xyz); gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`;

const TERRAIN_FRAG = `#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunlight, uUp, uDustCol, uRockCol, uPebbleCol, uHazeDay, uHazeTwil;
uniform float uFade, uDetail, uHazeDensity, uRippleWeight, uAmbientBoost;
varying vec3 vN; varying vec2 vXZ; varying float vDist, vEdgeDist;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = rot * p * 2.03 + vec2(17.1, 31.7); a *= 0.5; }
  return s / 0.875;
}
float microPit(vec2 p) {
  vec2 i = floor(p), f = fract(p), c = 0.33 + 0.34 * vec2(h21(i), h21(i + 17.3));
  float d = length(f - c) / (0.11 + 0.10 * h21(i + 41.7)), rm = (d - 1.05) * 4.4;
  return (smoothstep(0.0, 1.0, d) - 1.0) * 0.72 + exp(-rm * rm) * 0.24;
}
float microH(vec2 p) {
  float w = fbm(p * 0.14) * 2.6;
  float rip = sin(p.x * 3.2 + p.y * 1.1 + w) * 0.55 + sin(p.x * 7.5 - p.y * 2.4 + w * 1.6) * 0.25;
  float lun = microPit(p * 0.42) * 0.8 + microPit(p * 1.35 + 4.2) * 0.45 + (fbm(p * 3.4) - 0.5) * 0.42;
  return mix(lun, rip, uRippleWeight) + (fbm(p * 1.5) - 0.5) * 0.24;
}
void main() {
  #include <logdepthbuf_fragment>
  float alpha = uFade * smoothstep(6350.0, 5000.0, vEdgeDist);
  if (alpha < 0.004) discard;
  vec3 N = normalize(vN);
  float dFade = uDetail * smoothstep(320.0, 24.0, vDist), mH = 0.0;
  if (dFade > 0.005) {
    float e = 0.08; mH = microH(vXZ);
    float gx = (microH(vXZ + vec2(e, 0.0)) - mH) / e, gz = (microH(vXZ + vec2(0.0, e)) - mH) / e;
    vec3 T = normalize(cross(uUp, abs(uUp.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0)));
    N = normalize(N - (T * gx + cross(uUp, T) * gz) * (0.045 * dFade));
  }
  float slope = 1.0 - clamp(dot(N, uUp), 0.0, 1.0);
  float macro = fbm(vXZ * 0.015) * 0.65 + fbm(vXZ * 0.08) * 0.35;
  vec3 alb = mix(uDustCol, uRockCol, clamp(smoothstep(0.05, 0.34, slope) + (macro - 0.5) * 0.45, 0.0, 1.0));
  float grain = fbm(vXZ * 1.85), grit = fbm(vXZ * 4.1 + 7.3);
  vec3 pebCol = mix(uPebbleCol, uDustCol * 1.16, smoothstep(0.42, 0.78, grit) * (1.0 - uRippleWeight));
  alb = mix(alb, pebCol, smoothstep(0.45, 0.78, grain) * dFade * 0.52) * (0.90 + 0.18 * macro + 0.09 * mH * dFade);
  ${LIGHT_HAZE_GLSL}
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}`;

const BOULDER_VERT = `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aTint; varying vec3 vN, vTint, vLocalP; varying float vDist;
void main() {
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); vTint = aTint; vLocalP = position;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vDist = length(mvPosition.xyz); gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`;

const BOULDER_FRAG = `#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunlight, uUp, uHazeDay, uHazeTwil;
uniform float uFade, uHazeDensity, uRippleWeight, uAmbientBoost;
varying vec3 vN, vTint, vLocalP; varying float vDist;
void main() {
  #include <logdepthbuf_fragment>
  if (uFade < 0.01) discard;
  vec3 N = normalize(vN);
  float grain = fract(sin(dot(floor(vLocalP * 14.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  vec3 alb = vTint * mix(0.84 + 0.28 * grain, 0.92 + 0.14 * grain, uRippleWeight);
  ${LIGHT_HAZE_GLSL}
  gl_FragColor = vec4(col, uFade);
  #include <colorspace_fragment>
}`;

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
  const biome = TERRAIN_BIOMES[biomeId] ?? TERRAIN_BIOMES.mars;
  const group = new Group(); group.visible = false; scene.add(group);
  const axis = buildAxisCoords(), stride = GRID_N + 1, count = stride * stride;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const localXZ = new Float32Array(count * 2), indices = new Uint16Array(GRID_N * GRID_N * 6);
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
  geo.setIndex(new BufferAttribute(indices, 1));
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: {
      uSunlight: { value: new Vector3(1, 0, 0) }, uUp: { value: new Vector3(0, 1, 0) },
      uGridOffset: { value: new Vector2() }, uFade: { value: 0 }, uDetail: { value: 1 },
      uHazeDensity: { value: biome.hazeDensity }, uRippleWeight: { value: biome.rippleWeight },
      uAmbientBoost: { value: biome.ambientBoost },
      uDustCol: { value: new Vector3(...biome.dustColor) }, uRockCol: { value: new Vector3(...biome.rockColor) },
      uPebbleCol: { value: new Vector3(...biome.pebbleColor) },
      uHazeDay: { value: new Vector3(...biome.hazeDay) }, uHazeTwil: { value: new Vector3(...biome.hazeTwilight) },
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
      uHazeDay: { value: new Vector3(...biome.hazeDay) }, uHazeTwil: { value: new Vector3(...biome.hazeTwilight) },
      uFade: { value: 0 }, uHazeDensity: { value: biome.hazeDensity },
      uRippleWeight: { value: biome.rippleWeight }, uAmbientBoost: { value: biome.ambientBoost },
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
  let initialized = false, snapX = 0, snapZ = 0, flatX = 0, flatZ = 0, lastRockCount = -1;

  function rebaseAnchor(ux, uy, uz) {
    const invU = 1 / (Math.hypot(ux, uy, uz) || 1);
    anchorU.x = ux * invU; anchorU.y = uy * invU; anchorU.z = uz * invU;
    if (Math.abs(anchorU.y) < 0.99) {
      const invE = 1 / (Math.hypot(anchorU.z, -anchorU.x) || 1);
      eastF.x = anchorU.z * invE; eastF.y = 0; eastF.z = -anchorU.x * invE;
    } else { eastF.x = 1; eastF.y = 0; eastF.z = 0; }
    const nx = anchorU.y * eastF.z - anchorU.z * eastF.y, ny = anchorU.z * eastF.x - anchorU.x * eastF.z, nz = anchorU.x * eastF.y - anchorU.y * eastF.x;
    const invN = 1 / (Math.hypot(nx, ny, nz) || 1);
    northF.x = nx * invN; northF.y = ny * invN; northF.z = nz * invN;
    initialized = true;
  }

  function surfaceY(lx, lz, fX, fZ) {
    const px = patchCenterF.x + lx * eastF.x - lz * northF.x;
    const py = patchCenterF.y + lx * eastF.y - lz * northF.y;
    const pz = patchCenterF.z + lx * eastF.z - lz * northF.z;
    const padFlatten = smoothstep(FLAT_RADIUS, FLAT_RADIUS + 60, Math.hypot(lx - fX, lz - fZ));
    return sampleElevation(px, py, pz, biome) * padFlatten * (1 - smoothstep(4800, 6250, Math.hypot(lx, lz)));
  }

  function rebuildPatch(sx, sz, fX, fZ, rockCount) {
    snapX = sx; snapZ = sz; flatX = fX; flatZ = fZ; lastRockCount = rockCount;
    const cx = anchorU.x * radius + sx * eastF.x - sz * northF.x;
    const cy = anchorU.y * radius + sx * eastF.y - sz * northF.y;
    const cz = anchorU.z * radius + sx * eastF.z - sz * northF.z;
    const invC = radius / Math.hypot(cx, cy, cz);
    patchCenterF.x = cx * invC; patchCenterF.y = cy * invC; patchCenterF.z = cz * invC;
    mat.uniforms.uGridOffset.value.set(((sx % 1024) + 1024) % 1024, ((sz % 1024) + 1024) % 1024);
    for (let iz = 0; iz <= GRID_N; iz++) {
      const lz = axis[iz];
      for (let ix = 0; ix <= GRID_N; ix++) {
        const lx = axis[ix], idx = iz * stride + ix, h = surfaceY(lx, lz, fX, fZ);
        const d2 = lx * lx + lz * lz, len = Math.sqrt(radius * radius + d2), drop = d2 / (len + radius);
        const hRender = h + 0.08 + Math.min(5.0, d2 * 2e-5), s = (radius + hRender) / len;
        positions[idx * 3] = lx * s; positions[idx * 3 + 1] = (hRender * radius - radius * drop) / len; positions[idx * 3 + 2] = lz * s;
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
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = geo.attributes.aLocalXZ.needsUpdate = true;
    boulders.count = rockCount;
    if (rockCount <= 0) return;
    const cell = 28, halfC = Math.ceil(Math.sqrt(rockCount) * 0.5) + 1, baseGX = Math.round(sx / cell), baseGZ = Math.round(sz / cell);
    let placed = 0;
    for (let gz = -halfC; gz <= halfC && placed < rockCount; gz++) {
      for (let gx = -halfC; gx <= halfC && placed < rockCount; gx++) {
        const ix = baseGX + gx, iz = baseGZ + gz, h0 = hash3(ix, iz, 11), h1 = hash3(ix, iz, 23), h2 = hash3(ix, iz, 37);
        const lx = (ix + 0.15 + 0.7 * h0) * cell - sx, lz = (iz + 0.15 + 0.7 * h1) * cell - sz, rSize = 0.28 + Math.pow(h2, 2.2) * 2.1;
        if (Math.hypot(lx - fX, lz - fZ) < BOULDER_CLEAR + rSize * 1.4 || Math.hypot(lx, lz) > 460) continue;
        const h = surfaceY(lx, lz, fX, fZ), d2 = lx * lx + lz * lz, len = Math.sqrt(radius * radius + d2), sy = rSize * (0.55 + 0.45 * hash3(ix, iz, 53));
        const hRender = h + 0.08 + Math.min(5.0, d2 * 2e-5);
        rockPos.set(lx, (hRender * radius - radius * (d2 / (len + radius))) / len - sy * 0.28, lz);
        rockQuat.setFromAxisAngle(rockAxis.set(h0 - 0.5, h1 + 0.2, h2 - 0.5).normalize(), hash3(ix, iz, 71) * Math.PI * 2);
        rockScale.set(rSize * (0.75 + 0.5 * h1), sy, rSize * (0.75 + 0.5 * h0));
        boulders.setMatrixAt(placed, rockMat4.compose(rockPos, rockQuat, rockScale));
        const pal = biome.boulderColors[placed % biome.boulderColors.length], shade = 0.8 + 0.35 * hash3(ix, iz, 89);
        rockTints[placed * 3] = pal[0] * shade; rockTints[placed * 3 + 1] = pal[1] * shade; rockTints[placed * 3 + 2] = pal[2] * shade;
        placed++;
      }
    }
    for (let i = placed; i < rockCount; i++) boulders.setMatrixAt(i, rockMat4.compose(rockPos.set(0, -100, 0), rockQuat, zeroScale));
    boulders.instanceMatrix.needsUpdate = rockGeo.attributes.aTint.needsUpdate = true;
  }

  return {
    update(center, origin, relativeCamera, rotY, sunlight, nextQuality = presets.default) {
      const tier = getPlanetTier(nextQuality), tierName = resolveTier(nextQuality, tier);
      if (tierName === 'very-low') { group.visible = false; return; }
      const relOx = origin.x - center.x, relOy = origin.y - center.y, relOz = origin.z - center.z;
      const oDist = Math.hypot(relOx, relOy, relOz), cDist = Math.hypot(relativeCamera.x, relativeCamera.y, relativeCamera.z);
      const alt = Math.max(0, Math.min(oDist, cDist) - radius);
      if (alt >= 25000) { group.visible = false; return; }
      const nearO = oDist < radius + 1e5;
      const ax = nearO ? relOx : relativeCamera.x, ay = nearO ? relOy : relativeCamera.y, az = nearO ? relOz : relativeCamera.z;
      const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
      const fx = ax * cosR - az * sinR, fy = ay, fz = ax * sinR + az * cosR, fLen = Math.hypot(fx, fy, fz) || 1;
      const ux = fx / fLen, uy = fy / fLen, uz = fz / fLen;
      if (!initialized) rebaseAnchor(ux, uy, uz);
      let dx = (ux * radius - anchorU.x * radius) * eastF.x + (uy * radius - anchorU.y * radius) * eastF.y + (uz * radius - anchorU.z * radius) * eastF.z;
      let dz = -((ux * radius - anchorU.x * radius) * northF.x + (uy * radius - anchorU.y * radius) * northF.y + (uz * radius - anchorU.z * radius) * northF.z);
      if (Math.hypot(dx, dz) > REBASE_DIST) { rebaseAnchor(ux, uy, uz); dx = 0; dz = 0; lastRockCount = -1; }
      const nextSX = Math.round(dx / SNAP_STEP) * SNAP_STEP, nextSZ = Math.round(dz / SNAP_STEP) * SNAP_STEP;
      const craftLX = dx - nextSX, craftLZ = dz - nextSZ;
      const rockCount = tierName === 'low' ? 0 : tierName === 'medium' ? 150 : MAX_ROCKS;
      if (nextSX !== snapX || nextSZ !== snapZ || rockCount !== lastRockCount || Math.hypot(craftLX - flatX, craftLZ - flatZ) > 6) {
        rebuildPatch(nextSX, nextSZ, craftLX, craftLZ, rockCount);
      }
      const pWx = patchCenterF.x * cosR + patchCenterF.z * sinR, pWz = -patchCenterF.x * sinR + patchCenterF.z * cosR;
      group.position.set(center.x + pWx - origin.x, center.y + patchCenterF.y - origin.y, center.z + pWz - origin.z);
      rotYVec(eastF, cosR, sinR, eW); rotYVec(anchorU, cosR, sinR, uW); rotYVec(northF, cosR, sinR, negNW).negate();
      group.quaternion.setFromRotationMatrix(basisMat.makeBasis(eW, uW, negNW));
      const fade = smoothstep(25000, 4000, alt), rockFade = smoothstep(8000, 2200, alt);
      mat.uniforms.uSunlight.value.copy(sunlight); mat.uniforms.uUp.value.copy(uW);
      mat.uniforms.uFade.value = fade; mat.uniforms.uDetail.value = tierName === 'low' ? 0 : 1;
      rockMat.uniforms.uSunlight.value.copy(sunlight); rockMat.uniforms.uUp.value.copy(uW);
      rockMat.uniforms.uFade.value = rockFade;
      boulders.visible = rockCount > 0 && rockFade > 0.01;
      group.visible = fade > 0.004;
    },
    hide() { group.visible = false; },
    dispose() { group.removeFromParent(); geo.dispose(); mat.dispose(); rockGeo.dispose(); rockMat.dispose(); },
  };
}
