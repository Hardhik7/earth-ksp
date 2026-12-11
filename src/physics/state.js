import { normalizeVehicle } from '../rocket/legacyVehicle.js';
import { massProperties, supportDepth } from '../rocket/massProperties.js';
import { initFeeds } from '../rocket/feeds.js';
import { bodyRadius, bodyGM } from './bodies.js';
import { EARTH_RADIUS } from './constants.js';
import { stages } from '../rocket/parts.js';
import { earthAngle, groundVelocity, rotateEarth } from './earthFrame.js';
import { getLaunchSite, launchSiteAngle, launchSitePosition } from './launchSites.js';
import { dot, length, sub, unit, vec } from './vectors.js';

export const PAD_HEIGHT = 2;
export const PAD_RADIUS = 44;
export const PAD_ANCHOR = Object.freeze(vec(EARTH_RADIUS, 0, 0));
export const ORBIT_ALTITUDE = 500_000;
export const radialAttitude = Object.freeze({ x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0, w: 0 });

export function groundRadius(inertial, time = 0, body = 'earth', launchSiteId) {
  if (body !== 'earth') return bodyRadius(body);
  const position = rotateEarth(inertial, -launchSiteAngle(launchSiteId, earthAngle(time)));
  const offset = sub(position, PAD_ANCHOR);
  return offset.x > -1 && Math.hypot(offset.y, offset.z) <= PAD_RADIUS
    ? (EARTH_RADIUS + PAD_HEIGHT) / unit(position).x
    : EARTH_RADIUS;
}

export function createState(orbit = false, vehicle = stages, launchSiteId) {
  vehicle = normalizeVehicle(vehicle);
  const selectedLaunchSiteId = getLaunchSite(launchSiteId).id;
  const lunar = orbit === 'lunar-orbit';
  const saturn = orbit === 'saturn-orbit';
  const dominantBody = saturn ? 'saturn' : lunar ? 'moon' : orbit === 'mars-orbit' ? 'mars' : 'earth';
  const altitude = saturn ? 80_000_000 : lunar ? 100_000 : orbit === 'mars-orbit' ? 300_000 : orbit ? ORBIT_ALTITUDE : PAD_HEIGHT;
  const radius = bodyRadius(dominantBody) + altitude;
  const position = orbit ? vec(radius, 0, 0) : launchSitePosition(selectedLaunchSiteId, 0, PAD_HEIGHT);
  const speed = Math.sqrt(bodyGM(dominantBody) / radius);
  const inclination = saturn ? 12 * Math.PI / 180 : 0;
  // Start Saturn's orbit at northern maximum latitude for a view above the rings.
  if (saturn) Object.assign(position, vec(radius * Math.cos(inclination), radius * Math.sin(inclination), 0));
  const state = {
    dominantBody, selectedLaunchSiteId, legsDeployed: false,
    position,
    velocity: orbit ? vec(0, 0, -speed) : groundVelocity(position, dominantBody),
    attitude: orbit ? radialAttitude : launchAttitude(selectedLaunchSiteId),
    angularVelocity: vec(),
    vehicle,
    fuel: vehicle.map(stage => stage.tank.capacity),
    solids: vehicle.map(stage => stage.booster?.capacity ?? 0),
    ablator: vehicle.map(stage => stage.shield?.ablator ?? 0),
    skinTemperature: vehicle.map(() => 288),
    chute: { phase: 'packed', inflation: 0 },
    heatFlux: 0,
    mission: { maxAltitude: altitude, orbitAchieved: Boolean(orbit), peakG: 0, peakHeating: 0, result: null },
    solidLit: false,
    activeStage: 0,
    throttle: 0, rcs: false, fine: false, dockingMode: false, docked: false, cooldownUntil: 0, rcsFiring: null,
    sas: true,
    sasMode: 'stability',
    velocityMode: 'auto',
    landed: !orbit,
    crashed: false,
    time: 0,
    debris: [],
    cheats: { infiniteFuel: false, unbreakable: false, freezePhysics: false, gravityMultiplier: 1 },
  };
  initFeeds(state);
  Object.assign(state, massProperties(state));
  if (!orbit) {
    state.position = launchSitePosition(selectedLaunchSiteId, 0, PAD_HEIGHT + supportDepth(state));
    state.velocity = groundVelocity(state.position, dominantBody);
  }
  return state;
}

function launchAttitude(siteId) {
  const halfAngle = launchSiteAngle(siteId) / 2;
  if (halfAngle === 0) return radialAttitude;
  const c = Math.cos(halfAngle) * Math.SQRT1_2;
  const s = Math.sin(halfAngle) * Math.SQRT1_2;
  return { x: c, y: c, z: -s, w: -s };
}

export function elevation(position, axis) {
  return Math.asin(Math.max(-1, Math.min(1, dot(unit(position), axis))));
}

export const altitudeOf = (position, body) => length(position) - bodyRadius(body);
