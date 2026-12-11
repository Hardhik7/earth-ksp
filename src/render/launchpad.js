import { PointLight, SpotLight } from 'three';
import { earthAngle, rotateEarth } from '../physics/earthFrame.js';
import { EARTH_RADIUS } from '../physics/constants.js';
import { getLaunchSite, launchSiteAngle, launchSitePosition } from '../physics/launchSites.js';
import { PAD_HEIGHT } from '../physics/state.js';
import { add, dot, length, rotate, scale, sub, unit, vec } from '../physics/vectors.js';
import { DEFAULT_SUN_DIRECTION, smoothstep } from './atmosphereMath.js';
import { createLaunchComplex } from './launchComplex.js';
import {
  buildLaunchpadModel, HINGE_TO_CENTER, OPEN_YAW, REST_YAW,
} from './launchpadMesh.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function computePadSunElevation(time = 0, sunDirection = DEFAULT_SUN_DIRECTION, launchSiteId) {
  const angle = launchSiteAngle(launchSiteId, earthAngle(time));
  const padUp = rotateEarth(vec(1, 0, 0), angle);
  const sunDir = unit(sunDirection ?? DEFAULT_SUN_DIRECTION);
  const sunDot = clamp(dot(padUp, sunDir), -1, 1);
  const sunElevation = Math.asin(sunDot);
  const nightFactor = 1 - smoothstep(-0.10, 0.14, sunDot);
  return { padUp, sunDot, sunElevation, nightFactor };
}

export function computePlumeLightParams({ thrust = 0, altitude = 0, time = 0, burnAge = 0 } = {}) {
  if (!(thrust > 0) || altitude >= 220) {
    return { intensity: 0, strength: 0, flicker: 1, flashBoost: 1 };
  }
  const thrustScale = clamp(Math.pow(thrust / 3_420_000, 0.55), 0.25, 1.32);
  const altFade = 1 - smoothstep(65, 220, altitude);
  const flashBoost = 1 + 0.35 * Math.exp(-Math.max(0, burnAge) / 0.32);
  const flicker = 0.88 + 0.12 * (0.6 * Math.sin(time * 43) + 0.4 * Math.sin(time * 79 + 1.3));
  const strength = clamp(thrustScale * altFade, 0, 1.4);
  return { intensity: 175 * thrustScale * altFade * flashBoost * flicker, strength, flicker, flashBoost };
}

export function computeUmbilicalRetract(elapsed, delay = 0, duration = 1.05) {
  return smoothstep(delay, delay + Math.max(0.1, duration), elapsed);
}

function rocketRadiusAt(vehicle, localHeight, fallback = 2.6) {
  if (!Array.isArray(vehicle) || !vehicle.length || localHeight < 0) return fallback;
  let y = 0;
  for (const stage of vehicle) {
    const h = stage.height ?? 0;
    if (localHeight <= y + h) return Math.max(0.9, (stage.diameter ?? 5.2) / 2);
    y += h;
  }
  return fallback;
}

export function createLaunchpad(quality) {
  const { group, mats, arms } = buildLaunchpadModel();
  const complex = createLaunchComplex(quality);
  group.add(complex.group);
  group.traverse(item => { if (item.isMesh) item.receiveShadow = true; });

  const makeSpot = (x, y, z, tx, ty, tz, color, angle) => {
    const spot = new SpotLight(color, 0, 150, angle, 0.85, 1.0);
    spot.position.set(x, y, z);
    spot.target.position.set(tx, ty, tz);
    spot.visible = false;
    group.add(spot, spot.target);
    return spot;
  };
  const floodSpots = [
    makeSpot(18.5, 11.8, 17.5, 0, 16, 0, 0xdbeeff, 0.86),
    makeSpot(-18.5, 11.8, 17.5, 0, 22, -2, 0xc8dfff, 0.88),
    makeSpot(18.5, 11.8, -17.5, 0, 22, -4, 0xdbeeff, 0.88),
  ];
  const towerLight = new PointLight(0xd8e8ff, 0, 95, 1.15);
  towerLight.position.set(0, 39.5, -9.2);
  towerLight.visible = false;
  group.add(towerLight);

  const padLights = [...floodSpots, towerLight];
  const plumeLight = new PointLight(0xff942e, 0, 155, 1.25);
  plumeLight.visible = false;

  let prevTime = null, prevSite, ignited = false, ignitionTime = 0, retract = 0;
  let lastNight = 0, lastFlood = 0, lastPlume = 0;

  function reset() {
    ignited = false;
    ignitionTime = 0;
    retract = 0;
    for (const { arm } of arms) arm.rotation.y = REST_YAW;
  }

  function update(origin, time = 0, sunDirection = DEFAULT_SUN_DIRECTION, flight = null) {
    const siteId = getLaunchSite(flight?.launchSiteId).id;
    const earthRot = earthAngle(time);
    const anchor = launchSitePosition(siteId, earthRot);
    const angle = launchSiteAngle(siteId, earthRot);
    const padOffset = sub(anchor, origin);
    group.position.set(padOffset.x, padOffset.y, padOffset.z);
    group.rotation.set(0, angle, -Math.PI / 2, 'YXZ');

    const thrust = flight?.thrust ?? 0;
    const landed = flight?.landed ?? true;
    const dominantBody = flight?.dominantBody ?? 'earth';
    const altitude = flight?.altitude ?? Math.max(0, length(origin) - EARTH_RADIUS);
    const eye = flight?.cameraPosition ?? origin;
    group.visible = dominantBody === 'earth' && !flight?.mapActive &&
      Math.max(altitude, flight?.cameraAltitude ?? 0) <= 35_000 &&
      Math.hypot(eye.x - anchor.x, eye.y - anchor.y, eye.z - anchor.z) <= 35_000;

    if (siteId !== prevSite || time < prevTime || (time === 0 && landed && thrust === 0)) {
      reset();
    }
    prevTime = time;
    prevSite = siteId;
    if (!ignited && (thrust > 0 || !landed)) {
      ignited = true;
      ignitionTime = time;
    }
    if (!group.visible) {
      plumeLight.visible = false;
      lastPlume = lastFlood = plumeLight.intensity = 0;
      return;
    }
    const retractElapsed = ignited ? Math.max(0, time - ignitionTime) : 0;
    let maxRetract = 0;
    for (const { arm, coupler, spec } of arms) {
      const t = ignited ? computeUmbilicalRetract(retractElapsed, spec.delay, spec.duration) : 0;
      maxRetract = Math.max(maxRetract, t);
      arm.rotation.y = REST_YAW + (OPEN_YAW - REST_YAW) * t;
      const hullRadius = rocketRadiusAt(flight?.vehicle, spec.y - PAD_HEIGHT, spec.crew ? 2.0 : 2.6);
      coupler.position.z = clamp(HINGE_TO_CENTER - hullRadius - 0.42, 6.7, 8.45);
    }
    retract = maxRetract;

    const { padUp, nightFactor } = computePadSunElevation(time, sunDirection, siteId);
    const padProx = dominantBody === 'earth' ? 1 - smoothstep(120, 450, length(padOffset)) : 0;
    const floodScale = nightFactor * padProx;
    lastNight = nightFactor;
    lastFlood = 54 * floodScale;
    floodSpots[0].intensity = 54 * floodScale;
    floodSpots[1].intensity = 42 * floodScale;
    floodSpots[2].intensity = 38 * floodScale;
    towerLight.intensity = 28 * floodScale;
    for (const light of padLights) light.visible = light.intensity > 0.05;
    mats.lampLens.emissiveIntensity = 1.6 * floodScale;
    mats.beacon.emissiveIntensity = (0.35 + 1.45 * nightFactor) * (0.72 + 0.28 * Math.sin(time * 2.6));
    complex.update(nightFactor);

    const plume = computePlumeLightParams({ thrust, altitude, time, burnAge: retractElapsed });
    lastPlume = plume.intensity;
    plumeLight.intensity = plume.intensity;
    plumeLight.visible = plume.intensity > 0.05;
    if (plumeLight.visible) {
      const rocket = flight.rocketPosition ?? origin;
      const up = unit(rocket);
      const exhaust = flight?.attitude ? rotate(vec(0, -1, 0), flight.attitude) : scale(up, -1);
      const offset = add(sub(rocket, origin), scale(exhaust, 2.0 + (flight.comY ?? 0)));
      const horiz = length(sub(padOffset, scale(padUp, dot(padOffset, padUp))));
      const minAlt = dominantBody === 'earth' && horiz < 12 ? 1.85 : 0.9;
      const lift = Math.max(0, minAlt - (altitude + dot(scale(exhaust, 2), up)));
      plumeLight.position.set(offset.x + up.x * lift, offset.y + up.y * lift, offset.z + up.z * lift);
    }
  }

  function dispose() {
    complex.group.removeFromParent();
    group.traverse(item => item.geometry?.dispose());
    for (const mat of Object.values(mats)) mat.dispose();
    complex.dispose();
    group.removeFromParent();
    plumeLight.removeFromParent();
  }

  return {
    group,
    plumeLight,
    setQuality: complex.setQuality,
    update,
    reset,
    dispose,
    getState: () => ({
      ignited,
      retract,
      armAngles: arms.map(item => item.arm.rotation.y),
      nightFactor: lastNight,
      floodlightIntensity: lastFlood,
      plumeLightIntensity: lastPlume,
    }),
  };
}
