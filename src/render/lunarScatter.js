import {
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  ShaderMaterial,
  Vector3,
} from 'three';
import { MOON_RADIUS } from '../physics/constants.js';
import { rotateEarth } from '../physics/earthFrame.js';
import { add, cross, dot, length, scale, sub, unit, vec } from '../physics/vectors.js';

const MAX_ROCKS = 180;
const CELLS = 65536;
const HALF_GRID = 4;
const OUTER_RADIUS = 275;
const MAX_ALTITUDE = 2500;

const FACES = [
  [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)],
  [vec(-1, 0, 0), vec(0, 0, 1), vec(0, 1, 0)],
  [vec(0, 1, 0), vec(0, 0, 1), vec(1, 0, 0)],
  [vec(0, -1, 0), vec(1, 0, 0), vec(0, 0, 1)],
  [vec(0, 0, 1), vec(1, 0, 0), vec(0, 1, 0)],
  [vec(0, 0, -1), vec(0, 1, 0), vec(1, 0, 0)],
];

const BOULDER_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorldNormal;
varying float vLocalY;
varying float vShade;
void main() {
  vLocalY = position.y;
  #ifdef USE_INSTANCING
    vec4 localPos = instanceMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  #else
    vec4 localPos = vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
  #endif
  #ifdef USE_INSTANCING_COLOR
    vShade = instanceColor.r;
  #else
    vShade = 1.0;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * localPos;
  #include <logdepthbuf_vertex>
}
`;

const BOULDER_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSun;
uniform vec3 uMacroUp;
varying vec3 vWorldNormal;
varying float vLocalY;
varying float vShade;

vec3 toneMapLunar(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 sunDir = normalize(uSun);
  float macroLit = smoothstep(-0.012, 0.028, dot(normalize(uMacroUp), sunDir));
  float ndotl = max(0.0, dot(N, sunDir));
  float baseAo = mix(0.42, 1.0, smoothstep(-0.45, 0.45, vLocalY));
  vec3 albedo = vec3(0.145, 0.142, 0.137) * vShade * baseAo;
  vec3 radiance = albedo * (0.012 + ndotl * 2.25 * macroLit);
  gl_FragColor = vec4(toneMapLunar(radiance), 1.0);
  #include <logdepthbuf_fragment>
  #include <colorspace_fragment>
}
`;

function hashUint(a, b, c, d) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647 + d * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function createBoulderGeometry() {
  const geo = new IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const facet = Math.sin(x * 4.3 + y * 3.1) * Math.cos(z * 4.7 - x * 2.3) * 0.19;
    const ridge = Math.abs(Math.sin(x * 7.1 - z * 5.9 + y * 3.7)) * 0.12;
    const scaleR = 0.84 + facet + ridge;
    const flatY = y < 0 ? y * 0.72 : y * 0.92;
    pos.setXYZ(i, x * scaleR, flatY * scaleR, z * scaleR);
  }
  geo.computeVertexNormals();
  return geo;
}

function pointOnFace(face, u, v, radius) {
  const p = add(face[0], add(scale(face[1], u), scale(face[2], v)));
  return scale(p, radius / length(p));
}

export function createLunarScatter(scene, sun) {
  const geometry = createBoulderGeometry();
  const material = new ShaderMaterial({
    uniforms: {
      uSun: { value: sun },
      uMacroUp: { value: new Vector3(0, 1, 0) },
    },
    vertexShader: BOULDER_VERTEX,
    fragmentShader: BOULDER_FRAGMENT,
  });

  const mesh = new InstancedMesh(geometry, material, MAX_ROCKS);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;

  const tmpMatrix = new Matrix4();
  const tmpBx = new Vector3();
  const tmpBy = new Vector3();
  const tmpBz = new Vector3();
  const tmpColor = new Color(1, 1, 1);
  for (let i = 0; i < MAX_ROCKS; i++) mesh.setColorAt(i, tmpColor);
  scene.add(mesh);

  function update(camera, origin, moon, camAlt, mapActive = false) {
    const camToOrigin = length(sub(camera, origin));
    if (mapActive || !moon || camAlt > MAX_ALTITUDE || camToOrigin > MAX_ALTITUDE) {
      mesh.visible = false;
      mesh.count = 0;
      return;
    }

    const originRel = sub(origin, moon.position);
    const originDist = length(originRel);
    if (originDist < 1) {
      mesh.visible = false;
      return;
    }

    const originBody = rotateEarth(originRel, -moon.angle);
    const anchorDir = scale(originBody, 1 / originDist);
    const anchorSurface = scale(anchorDir, MOON_RADIUS);
    const upWorld = scale(originRel, 1 / originDist);
    material.uniforms.uMacroUp.value.set(upWorld.x, upWorld.y, upWorld.z);

    const altFade = 1 - smoothstep(1400, 2450, camAlt);
    const cellSpan = 2 / CELLS;
    const faceMargin = (HALF_GRID + 1) * cellSpan;
    let count = 0;

    for (let f = 0; f < 6 && count < MAX_ROCKS; f++) {
      const face = FACES[f];
      const w = dot(anchorDir, face[0]);
      if (w < 0.25) continue;
      const uCenter = dot(anchorDir, face[1]) / w;
      const vCenter = dot(anchorDir, face[2]) / w;
      if (Math.abs(uCenter) > 1 + faceMargin || Math.abs(vCenter) > 1 + faceMargin) continue;

      const cu = Math.floor((uCenter + 1) * 0.5 * CELLS);
      const cv = Math.floor((vCenter + 1) * 0.5 * CELLS);

      for (let dj = -HALF_GRID; dj <= HALF_GRID && count < MAX_ROCKS; dj++) {
        const iy = cv + dj;
        if (iy < 0 || iy >= CELLS) continue;
        for (let di = -HALF_GRID; di <= HALF_GRID && count < MAX_ROCKS; di++) {
          const ix = cu + di;
          if (ix < 0 || ix >= CELLS) continue;

          for (let k = 0; k < 2 && count < MAX_ROCKS; k++) {
            const h0 = hashUint(f + 1, ix, iy, k * 7 + 1);
            if (k === 1 && h0 < 0.16) continue;
            const fu = 0.08 + 0.84 * hashUint(f + 3, ix, iy, k * 7 + 2);
            const fv = 0.08 + 0.84 * hashUint(f + 5, ix, iy, k * 7 + 3);
            const u = -1 + (ix + fu) * cellSpan;
            const v = -1 + (iy + fv) * cellSpan;

            const pBodySurf = pointOnFace(face, u, v, MOON_RADIUS);
            const groundDist = length(sub(pBodySurf, anchorSurface));
            if (groundDist > OUTER_RADIUS) continue;

            const ringFade = 1 - smoothstep(OUTER_RADIUS * 0.72, OUTER_RADIUS, groundDist);
            const fade = ringFade * altFade;
            if (fade < 0.02) continue;

            const hSize = hashUint(f + 7, ix, iy, k * 7 + 4);
            const hShape = hashUint(f + 11, ix, iy, k * 7 + 5);
            const hYaw = hashUint(f + 13, ix, iy, k * 7 + 6);
            const hShade = hashUint(f + 17, ix, iy, k * 7 + 7);

            const baseR = k === 0
              ? 0.65 + 3.35 * (hSize ** 2.4)
              : 0.30 + 0.95 * (hSize ** 1.8);
            const sx = baseR * (0.85 + 0.40 * hShape) * fade;
            const sz = baseR * (0.85 + 0.40 * (1 - hShape)) * fade;
            const sy = baseR * (0.52 + 0.34 * h0) * fade;

            const upB = scale(pBodySurf, 1 / MOON_RADIUS);
            const pEmbedded = scale(upB, MOON_RADIUS - sy * 0.30);
            const pInertial = add(moon.position, rotateEarth(pEmbedded, moon.angle));
            const rel = sub(pInertial, origin);

            const ref = Math.abs(upB.y) < 0.9 ? vec(0, 1, 0) : vec(1, 0, 0);
            const t1 = unit(cross(ref, upB));
            const t2 = cross(t1, upB);
            const yaw = hYaw * Math.PI * 2;
            const cy = Math.cos(yaw);
            const syaw = Math.sin(yaw);
            const rxB = add(scale(t1, cy), scale(t2, syaw));
            const rzB = add(scale(t1, -syaw), scale(t2, cy));

            const bx = rotateEarth(rxB, moon.angle);
            const by = rotateEarth(upB, moon.angle);
            const bz = rotateEarth(rzB, moon.angle);

            tmpBx.set(bx.x * sx, bx.y * sx, bx.z * sx);
            tmpBy.set(by.x * sy, by.y * sy, by.z * sy);
            tmpBz.set(bz.x * sz, bz.y * sz, bz.z * sz);
            tmpMatrix.makeBasis(tmpBx, tmpBy, tmpBz);
            tmpMatrix.setPosition(rel.x, rel.y, rel.z);
            mesh.setMatrixAt(count, tmpMatrix);

            const shade = 0.68 + 0.56 * hShade;
            tmpColor.setRGB(shade, shade, shade);
            mesh.setColorAt(count, tmpColor);
            count++;
          }
        }
      }
    }

    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  update.dispose = () => {
    scene.remove(mesh);
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  };

  return update;
}
