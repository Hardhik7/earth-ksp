import { earthAngle } from '../physics/earthFrame.js';
import { getLaunchSite, isLaunchSiteId, LAUNCH_SITES, launchSiteFrame } from '../physics/launchSites.js';
import { PAD_RADIUS } from '../physics/state.js';
import { dot, sub } from '../physics/vectors.js';

export function flightPresence(s, callsign, limit) {
  let pad = null;
  if (s.dominantBody === 'earth' && !s.crashed && (s.landed || s.telemetry.altitude <= 150)) {
    const frame = launchSiteFrame(s.selectedLaunchSiteId, earthAngle(s.time));
    const offset = sub(s.position, frame.position);
    if (dot(s.position, frame.up) > 0 && Math.hypot(dot(offset, frame.east), dot(offset, frame.north)) <= PAD_RADIUS) {
      pad = s.selectedLaunchSiteId;
    }
  }
  const powered = s.throttle > 0 || s.liquidThrust + s.solidThrust > 0;
  const reason = powered ? 'under thrust' : limit <= 4 ? 'in atmosphere or limited to physics warp' : '';
  return { callsign, pad, reason, powered, maxRate: Number.isFinite(limit) ? limit : undefined, soi: s.dominantBody };
}

export function padMessage(locks, id, self) {
  const owner = locks[id];
  return owner && owner.peerId !== self
    ? `Pad ${getLaunchSite(id).label} is in use by ${owner.callsign} — select another launch pad.` : '';
}

export function claimPad(locks, id, pilot, requested) {
  if (requested && (!isLaunchSiteId(requested) || padMessage(locks, requested, id))) return false;
  for (const site of LAUNCH_SITES) if (locks[site.id]?.peerId === id) delete locks[site.id];
  if (requested) locks[requested] = {peerId: id, callsign: pilot};
  return true;
}

