import { EARTH_RADIUS } from './constants.js';
import { groundVelocity, localFrame, rotateEarth } from './earthFrame.js';
import { vec } from './vectors.js';

export const DEFAULT_LAUNCH_SITE_ID = 'pad-a';
export const LAUNCH_SITES = Object.freeze([
  { id: 'pad-a', label: 'Alpha', name: 'Equatorial Spaceport Alpha', longitude: 0 },
  { id: 'pad-b', label: 'Bravo', name: 'East Atoll Pad Bravo', longitude: -90 },
  { id: 'pad-c', label: 'Charlie', name: 'Meridian Complex Charlie', longitude: 90 },
  { id: 'pad-d', label: 'Delta', name: 'Pacific Platform Delta', longitude: 180 },
].map(site => Object.freeze({
  ...site,
  latitude: 0,
  longitudeRadians: site.longitude * Math.PI / 180,
  coordinates: `0° N / ${Math.abs(site.longitude)}° ${site.longitude < 0 ? 'W' : 'E'}`,
})));

const sitesById = new Map(LAUNCH_SITES.map(site => [site.id, site]));
export const isLaunchSiteId = id => sitesById.has(id);
export const getLaunchSite = id => sitesById.get(id) ?? LAUNCH_SITES[0];
export const launchSiteAngle = (id, earthRot = 0) => earthRot + getLaunchSite(id).longitudeRadians;

export const launchSitePosition = (id, earthRot = 0, height = 0) =>
  rotateEarth(vec(EARTH_RADIUS + height, 0, 0), launchSiteAngle(id, earthRot));

export function launchSiteFrame(id, earthRot = 0) {
  const position = launchSitePosition(id, earthRot);
  return { position, ...localFrame(position), velocity: groundVelocity(position, 'earth') };
}

export const launchSiteVelocity = (id, earthRot = 0, height = 0) =>
  groundVelocity(launchSitePosition(id, earthRot, height), 'earth');
