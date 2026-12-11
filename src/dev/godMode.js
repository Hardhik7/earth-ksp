import { rotateEvaFrame } from '../physics/eva.js';
import { supportDepth } from '../rocket/massProperties.js';
import { bodyGM, bodyRadius, moonAt, spinRate } from '../physics/bodies.js';
import { ATMOSPHERE_TOP, EARTH_GM, EARTH_RADIUS, MOON_GM, MOON_RADIUS, MOON_SOI } from '../physics/constants.js';
import { earthAngle, groundVelocity, localFrame, rotateEarth } from '../physics/earthFrame.js';
import { followGround } from '../physics/flight.js';
import { getLaunchSite, launchSitePosition } from '../physics/launchSites.js';
import { PAD_HEIGHT, radialAttitude } from '../physics/state.js';
import { add, cross, dot, length, scale, sub, unit, vec } from '../physics/vectors.js';

export const DEFAULT_CHEATS = Object.freeze({
  infiniteFuel: false,
  unbreakable: false,
  freezePhysics: false,
  gravityMultiplier: 1,
});

export const GRAVITY_MULTIPLIERS = [0, 0.1, 0.5, 1, 2];

export const GOD_PRESETS = [
  { id: 'launchpad', label: 'Earth Launchpad', detail: '0 m · upright' },
  { id: 'clouds', label: 'Earth Ascent / Clouds', detail: '12 km · 0 m/s' },
  { id: 'reentry', label: 'Reentry Plasma Test', detail: '115 km · Pe 42 km' },
  { id: 'leo', label: 'Earth LEO', detail: '500 km circular' },
  { id: 'high', label: 'Earth High View', detail: '18,000 km circular' },
  { id: 'moon-orbit', label: 'Moon Orbit', detail: '100 km prograde' },
  { id: 'moon-landing', label: 'Moon Landing Test', detail: '2 km sunlit · -10 m/s' },
];

const DEFAULT_SUN = Object.freeze(unit(vec(1, 0.68, 0.32)));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Quaternion rotating the rocket's +Y thrust axis onto targetAxis. */
export function attitudeFromAxis(targetAxis) {
  const dir = unit(targetAxis);
  const d = dir.y;
  if (d > 1 - 1e-10) return { x: 0, y: 0, z: 0, w: 1 };
  if (d < -1 + 1e-10) return { x: 1, y: 0, z: 0, w: 0 };
  const c = cross(vec(0, 1, 0), dir);
  const w = 1 + d;
  const norm = Math.hypot(c.x, c.y, c.z, w);
  return { x: c.x / norm, y: c.y / norm, z: c.z / norm, w: w / norm };
}

/** Compute body-centered inertial position from body, altitude (m), lat/lon (deg), and simTime. */
export function latLonToPosition(body, altitudeMeters, latDeg, lonDeg, time = 0) {
  const lat = clamp(latDeg, -85, 85) * Math.PI / 180;
  const lon = clamp(lonDeg, -180, 180) * Math.PI / 180;
  const cosLat = Math.cos(lat);
  const localDir = vec(cosLat * Math.cos(lon), Math.sin(lat), -cosLat * Math.sin(lon));
  const angle = body === 'moon' ? moonAt(time).angle : earthAngle(time);
  const inertialDir = rotateEarth(localDir, angle);
  return scale(inertialDir, bodyRadius(body) + altitudeMeters);
}

/** Generate target state fields for a named God Mode teleport preset. */
export function buildPresetState(presetId, time = 0, sunDirection = DEFAULT_SUN, launchSiteId) {
  if (presetId === 'launchpad') {
    const position = launchSitePosition(launchSiteId, earthAngle(time), PAD_HEIGHT);
    return {
      dominantBody: 'earth',
      selectedLaunchSiteId: getLaunchSite(launchSiteId).id,
      position,
      velocity: groundVelocity(position, 'earth'),
      attitude: attitudeFromAxis(unit(position)),
      landed: true,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'auto',
      orbitAchieved: false,
    };
  }
  if (presetId === 'clouds') {
    const position = latLonToPosition('earth', 12_000, 0, 0, time);
    return {
      dominantBody: 'earth',
      position,
      velocity: vec(0, 0, 0),
      attitude: attitudeFromAxis(unit(position)),
      landed: false,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'auto',
      orbitAchieved: false,
    };
  }
  if (presetId === 'reentry') {
    const r = EARTH_RADIUS + 115_000;
    const rp = EARTH_RADIUS + 42_000;
    const a = (r + rp) / 2;
    const speed = Math.sqrt(EARTH_GM * (2 / r - 1 / a));
    const dir = unit(vec(1, 0, 0.32));
    const position = scale(dir, r);
    const { east } = localFrame(position);
    const velocity = scale(east, speed);
    return {
      dominantBody: 'earth',
      position,
      velocity,
      attitude: attitudeFromAxis(scale(east, -1)),
      landed: false,
      sas: true,
      sasMode: 'retrograde',
      velocityMode: 'surface',
      orbitAchieved: true,
    };
  }
  if (presetId === 'leo' || presetId === 'high') {
    const altitude = presetId === 'leo' ? 500_000 : 18_000_000;
    const r = EARTH_RADIUS + altitude;
    const position = vec(r, 0, 0);
    const velocity = vec(0, 0, -Math.sqrt(EARTH_GM / r));
    return {
      dominantBody: 'earth',
      position,
      velocity,
      attitude: radialAttitude,
      landed: false,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'auto',
      orbitAchieved: true,
    };
  }
  if (presetId === 'moon-orbit') {
    const r = MOON_RADIUS + 100_000;
    const position = vec(r, 0, 0);
    const velocity = vec(0, 0, -Math.sqrt(MOON_GM / r));
    return {
      dominantBody: 'moon',
      position,
      velocity,
      attitude: radialAttitude,
      landed: false,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'auto',
      orbitAchieved: true,
    };
  }
  if (presetId === 'moon-landing') {
    const dir = unit(sunDirection);
    const position = scale(dir, MOON_RADIUS + 2_000);
    const velocity = add(groundVelocity(position, 'moon'), scale(dir, -10));
    return {
      dominantBody: 'moon',
      position,
      velocity,
      attitude: attitudeFromAxis(dir),
      landed: false,
      legsDeployed: true,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'surface',
      orbitAchieved: false,
    };
  }
  throw new Error(`Unknown God Mode preset: ${presetId}`);
}

/** Generate target state fields for Custom Teleport (circular orbit or hover/drop). */
export function buildCustomTeleport({ body = 'earth', altitudeKm = 200, latDeg = 0, lonDeg = 0, mode = 'orbit' }, time = 0) {
  const altitudeMeters = Math.max(0, Number(altitudeKm) || 0) * 1000;
  const position = latLonToPosition(body, altitudeMeters, Number(latDeg) || 0, Number(lonDeg) || 0, time);
  if (mode === 'orbit') {
    const { east } = localFrame(position);
    const speed = Math.sqrt(bodyGM(body) / length(position));
    const velocity = scale(east, speed);
    return {
      dominantBody: body,
      position,
      velocity,
      attitude: attitudeFromAxis(east),
      landed: false,
      sas: true,
      sasMode: 'stability',
      velocityMode: 'auto',
      orbitAchieved: body === 'moon' ? altitudeMeters > 0 : altitudeMeters > ATMOSPHERE_TOP,
    };
  }
  return {
    dominantBody: body,
    position,
    velocity: groundVelocity(position, body),
    attitude: attitudeFromAxis(unit(position)),
    landed: false,
    sas: true,
    sasMode: 'stability',
    velocityMode: 'surface',
    orbitAchieved: false,
  };
}

/** Generate target state fields placing the craft at the Free-Cam ECI [x, y, z] position. */
export function buildCameraTeleport(freeCamPos, time = 0) {
  const camVec = vec(freeCamPos[0], freeCamPos[1], freeCamPos[2]);
  const moon = moonAt(time);
  const relMoon = sub(camVec, moon.position);
  const inMoonSoi = length(relMoon) <= MOON_SOI;
  const dominantBody = inMoonSoi ? 'moon' : 'earth';
  const position = inMoonSoi ? relMoon : camVec;
  return {
    dominantBody,
    position,
    velocity: groundVelocity(position, dominantBody),
    attitude: attitudeFromAxis(unit(position)),
    landed: false,
    sas: true,
    sasMode: 'stability',
    velocityMode: 'auto',
  };
}

/** Apply a teleport state patch to an active simulation state. */
export function applyTeleport(state, patch) {
  Object.assign(state, { eva: null, docked: false, cooldownUntil: 0, rcsFiring: null });
  state.dominantBody = patch.dominantBody;
  if (patch.selectedLaunchSiteId) state.selectedLaunchSiteId = patch.selectedLaunchSiteId;
  state.position = { ...patch.position };
  state.velocity = { ...patch.velocity };
  state.attitude = { ...patch.attitude };
  state.angularVelocity = vec();
  state.landed = Boolean(patch.landed);
  state.lunarTouchdown = false;
  state.crashed = false;
  state.throttle = 0;
  state.solidLit = false;
  state.heatFlux = 0;
  state.maxQ = 0;
  state.maneuver = null;
  state.skinTemperature = state.vehicle.map(() => 288);
  state.chute = { phase: 'packed', inflation: 0 };
  if (patch.legsDeployed !== undefined && state.vehicle.slice(state.activeStage).some(s => s.legs)) {
    state.legsDeployed = Boolean(patch.legsDeployed);
  }
  if (patch.sas !== undefined) state.sas = patch.sas;
  if (patch.sasMode) state.sasMode = patch.sasMode;
  if (patch.velocityMode) state.velocityMode = patch.velocityMode;
  state.holdAttitude = null;
  if (state.landed) {
    state.position = add(state.position, scale(unit(state.position), supportDepth(state)));
    state.velocity = groundVelocity(state.position, state.dominantBody);
  }
  for (const p of state.vehicle.flatMap(s => s.nodes)) if (p.type === 'srb') delete state.ignited[p.key];
  state.mission.result = null;
  const alt = length(state.position) - bodyRadius(state.dominantBody);
  state.mission.maxAltitude = Math.max(state.mission.maxAltitude, alt);
  if (patch.orbitAchieved) state.mission.orbitAchieved = true;
}

/** Advance simulation clock by dt seconds, rotating landed craft with the surface. */
export function advanceSimTime(state, dt) {
  if (!Number.isFinite(dt) || dt === 0) return;
  if (state.landed) {
    followGround(state, dt);
    rotateEvaFrame(state, spinRate(state.dominantBody) * dt);
  }
  state.time = Math.max(0, state.time + dt);
}
