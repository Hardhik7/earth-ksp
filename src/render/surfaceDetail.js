import { Vector3, Vector4 } from 'three';
import { rotateEarth } from '../physics/earthFrame.js';
import { add, dot, length, scale, sub } from '../physics/vectors.js';

export const DETAIL_PERIODS = Object.freeze({
  coarse: 131072,
  mid: 16384,
  fine: 1024,
});

function wrapMod(value, period) {
  return ((value % period) + period) % period;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Exact orthonormal rotation (all non-zero entries) prevents axis-aligned noise at (1,0,0) launchsite.
function rotateDetail(p) {
  return {
    x: 0.352 * p.x + 0.864 * p.y + 0.36 * p.z,
    y: -0.4752 * p.x - 0.1664 * p.y + 0.864 * p.z,
    z: 0.8064 * p.x - 0.4752 * p.y + 0.352 * p.z,
  };
}

export function createDetailUniforms() {
  return {
    uDetailCoarse: { value: new Vector3() },
    uDetailMid: { value: new Vector3() },
    uDetailFine: { value: new Vector3() },
    uShadowCenter: { value: new Vector3() },
    uShadowAxis: { value: new Vector3() },
    uShadowParams: { value: new Vector4(1, 0, 0, 1) },
  };
}

export function updateDetailUniforms(uniforms, origin, bodyCenter, angle) {
  const rel = bodyCenter ? sub(origin, bodyCenter) : origin;
  const bodyOrigin = rotateEarth(rel, -angle);
  const rotated = rotateDetail(bodyOrigin);

  uniforms.uDetailCoarse.value.set(
    wrapMod(rotated.x, DETAIL_PERIODS.coarse),
    wrapMod(rotated.y, DETAIL_PERIODS.coarse),
    wrapMod(rotated.z, DETAIL_PERIODS.coarse),
  );
  uniforms.uDetailMid.value.set(
    wrapMod(rotated.x, DETAIL_PERIODS.mid),
    wrapMod(rotated.y, DETAIL_PERIODS.mid),
    wrapMod(rotated.z, DETAIL_PERIODS.mid),
  );
  uniforms.uDetailFine.value.set(
    wrapMod(rotated.x, DETAIL_PERIODS.fine),
    wrapMod(rotated.y, DETAIL_PERIODS.fine),
    wrapMod(rotated.z, DETAIL_PERIODS.fine),
  );
}

export function updateShadowUniforms(uniforms, origin, bodyCenter, bodyRadius, sunDir, vehicleHeight = 16) {
  const rel = bodyCenter ? sub(origin, bodyCenter) : origin;
  const r = length(rel);
  const alt = r - bodyRadius;

  if (!Number.isFinite(alt) || alt > 380 || alt < -500 || r < 1) {
    uniforms.uShadowParams.value.set(1, 0, 0, 1);
    return;
  }

  const clampedAlt = Math.max(0, alt);
  const up = scale(rel, 1 / r);
  const sunLen = Math.hypot(sunDir.x, sunDir.y, sunDir.z);
  const sunUnit = sunLen > 1e-9
    ? { x: sunDir.x / sunLen, y: sunDir.y / sunLen, z: sunDir.z / sunLen }
    : { x: 1, y: 0, z: 0 };

  const sunDot = dot(up, sunUnit);
  const sunHoriz = sub(sunUnit, scale(up, sunDot));
  const horizLen = length(sunHoriz);
  const nadir = scale(up, -clampedAlt);
  const height = Number.isFinite(vehicleHeight) ? Math.max(4, vehicleHeight) : 16;

  let center = nadir;
  let axisX = 0;
  let axisY = 0;
  let axisZ = 0;
  let stretchLen = 0;

  if (horizLen > 1e-4 && sunDot > -0.02) {
    const axis = scale(sunHoriz, -1 / horizLen);
    axisX = axis.x;
    axisY = axis.y;
    axisZ = axis.z;
    const tanZenith = horizLen / Math.max(sunDot, 0.28);
    const baseShift = Math.min(clampedAlt * Math.min(tanZenith, 1.35), 95);
    const sunVis = smoothstep(-0.02, 0.16, sunDot);
    const altTaper = 1 - smoothstep(30, 220, clampedAlt) * 0.7;
    stretchLen = Math.min(Math.max(4, height * 0.65) * Math.min(tanZenith, 2.2), 55) * sunVis * altTaper;
    center = add(nadir, scale(axis, baseShift));
  }

  const fadeIn = 1 - smoothstep(40, 360, clampedAlt);
  const nearTouch = 1 - smoothstep(0, 42, clampedAlt);
  const sunMask = smoothstep(-0.04, 0.14, sunDot);
  const sunOpacity = 0.16 * fadeIn + 0.22 * nearTouch + 0.48 * nearTouch * nearTouch;
  const nightAO = 0.34 * nearTouch * nearTouch;
  const opacity = Math.max(sunOpacity * sunMask, nightAO);

  const baseRadius = 2.4 + clamp((height - 6) / 48, 0, 1) * 4.2;
  const radius = baseRadius + clampedAlt * 0.085;
  const softness = 0.28 + smoothstep(0, 85, clampedAlt) * 0.64;

  uniforms.uShadowCenter.value.set(center.x, center.y, center.z);
  uniforms.uShadowAxis.value.set(axisX, axisY, axisZ);
  uniforms.uShadowParams.value.set(radius, stretchLen, opacity, softness);
}
