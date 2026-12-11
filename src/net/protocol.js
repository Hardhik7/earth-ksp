import { DEFAULT_LAUNCH_SITE_ID, getLaunchSite, isLaunchSiteId } from '../physics/launchSites.js';

import { bodies } from '../physics/solarSystem.js';

// Wire version 1. Little-endian doubles followed by a compact UTF-8 metadata tuple.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const dimensions = ['x', 'y', 'z'];
const shortText = s => typeof s === 'string' && s.length > 0 && s.length <= 96;
const axes = v => dimensions.map(k => v[k]);
const xyz = (a, i) => ({ x: a[i], y: a[i + 1], z: a[i + 2] });

export function revision(parts) {
  let hash = 2166136261;
  for (const char of JSON.stringify(parts)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

export function blueprint(s) {
  const base = s.vehicle[s.activeStage].base;
  return s.vehicle.slice(s.activeStage).flatMap(stage => stage.nodes.map(p => ({
    id: p.id, key: p.key, type: p.type, x: p.x, y: p.y - base, z: p.z,
    height: p.height, diameter: p.diameter, reach: p.reach, fuelType: p.fuelType, outward: p.outward,
  })));
}

export function validParts(parts) {
  return Array.isArray(parts) && parts.length > 0 && parts.length <= 512 && parts.every(p =>
    p && shortText(p.key) && shortText(p.id) && shortText(p.type)
    && [p.x, p.y, p.z, p.height, p.diameter].every(n => Number.isFinite(n) && Math.abs(n) < 1e5)
    && (p.type !== 'landing_legs' || Number.isFinite(p.reach))
    && (!p.outward || [p.outward.x, p.outward.z].every(Number.isFinite))
    && (!p.fuelType || ['methalox', 'kerolox'].includes(p.fuelType)));
}

export function encodeState(s, peerId, callsign, craftRevision, warpRate, roomMode) {
  const numbers = [s.time, ...axes(s.position), ...axes(s.velocity), ...axes(s.attitude), s.attitude.w,
    s.throttle, warpRate, s.comY];
  const flags = Number(s.landed) | Number(s.crashed) << 1 | Number(s.legsDeployed) << 2;
  const meta = encoder.encode(JSON.stringify([peerId, callsign, s.dominantBody, flags, craftRevision,
    s.engines.map(e => e.part.key), getLaunchSite(s.selectedLaunchSiteId).id, ...(roomMode ? [roomMode] : [])]));
  const packet = new Uint8Array(113 + meta.length);
  packet[0] = 1;
  const view = new DataView(packet.buffer);
  numbers.forEach((n, i) => view.setFloat64(1 + i * 8, n, true));
  packet.set(meta, 113);
  return packet;
}

export function decodeState(packet, sender) {
  if (!(packet instanceof Uint8Array) || packet[0] !== 1 || packet.length <= 113 || packet.length > 65536) return;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const n = Array.from({length: 14}, (_, i) => view.getFloat64(1 + i * 8, true));
  if (!n.every(Number.isFinite) || n[0] < 0 || n[11] < 0 || n[11] > 1 || n[12] < 0) return;
  try {
    const [peerId, callsign, soi, flags, craftRevision, activeEngines, launchSiteId = DEFAULT_LAUNCH_SITE_ID, roomMode = 'subspace'] =
      JSON.parse(decoder.decode(packet.subarray(113)));
    if (peerId !== sender || !shortText(callsign) || !shortText(craftRevision) || !Object.hasOwn(bodies, soi)
      || !['subspace', 'hardcore'].includes(roomMode) || !Array.isArray(activeEngines) || !activeEngines.every(shortText) || !isLaunchSiteId(launchSiteId)) return;
    return {peerId, callsign, soi, roomMode, craftRevision, activeEngines, launchSiteId, landed: !!(flags & 1), crashed: !!(flags & 2),
      legsDeployed: !!(flags & 4), simTime: n[0], position: xyz(n, 1), velocity: xyz(n, 4),
      attitude: {...xyz(n, 7), w: n[10]}, throttle: n[11], warpRate: n[12], comY: n[13]};
  } catch { return; }
}
