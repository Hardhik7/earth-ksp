import { EARTH_GM, EARTH_RADIUS, MOON_MEAN_MOTION, MOON_ORBIT_RADIUS } from './constants.js';
import { length, scale, sub, unit, vec } from './vectors.js';

import { canUseDockingMode, craftPort, STATION_FACE_Y } from './docking.js';

const radius = EARTH_RADIUS + 500_000;
const motion = Math.sqrt(EARTH_GM / radius ** 3);
const RENDEZVOUS_OFFSET_METERS = 30;

export function applyRendezvousScenario(state, targets, peer = null) {
  state.docked = false;
  state.cooldownUntil = 0;
  state.landed = false;
  state.crashed = false;
  state.throttle = 0;
  state.angularVelocity = vec();
  state.sas = true;
  state.sasMode = 'stability';
  state.holdAttitude = null;
  state.velocityMode = 'target';
  if (peer && !peer.landed) {
    state.dominantBody = peer.soi === 'moon' ? 'moon' : 'earth';
    const dir = length(peer.velocity) > 1e-3 ? unit(peer.velocity) : vec(0, 0, -1);
    state.position = sub(peer.position, scale(dir, RENDEZVOUS_OFFSET_METERS));
    state.velocity = { ...peer.velocity };
  } else {
    state.dominantBody = 'earth';
    targets.setStation(true);
    const arm = craftPort(state)?.arm.y ?? 0;
    state.position = { ...state.station.position, y: STATION_FACE_Y + arm + RENDEZVOUS_OFFSET_METERS };
    state.velocity = { ...state.station.velocity };
    state.attitude = { x: 1, y: 0, z: 0, w: 0 };
  }
  targets.update();
}
export function createTargetTracker(state) {
  const station = { station:true, soi:'earth', peerId:'solo-station', callsign:'Target Station',
    synced:true, parts:[], craftRevision:'station', comY:0, activeEngines:[],
    attitude:{x:0,y:0,z:0,w:1}, position:vec(), velocity:vec() };
  const relative = { position:vec(), velocity:vec(), distance:0 };
  let spawned = false, samplePeer = null;
  const estimate = { position:vec(), velocity:vec() };
  function update() {
    if (spawned) {
      const angle = motion * state.time + 0.01;
      station.position.x = radius * Math.cos(angle);
      station.position.z = -radius * Math.sin(angle);
      station.velocity.x = motion * station.position.z;
      station.velocity.z = -motion * station.position.x;
    }
    state.station = spawned ? station : null;
    if (!spawned) state.docked = false;
    const target = samplePeer?.(state.time, estimate) ?? state.station;
    state.target = target;
    state.targetRelative = target ? relative : null;
    if (!canUseDockingMode(state)) state.dockingMode = false;
    if (!target) {
      if (state.velocityMode === 'target') state.velocityMode = 'auto';
      return;
    }
    const lunar = state.dominantBody === 'moon';
    const angle = state.time * MOON_MEAN_MOTION;
    const x = lunar ? MOON_ORBIT_RADIUS * Math.cos(angle) : 0;
    const z = lunar ? -MOON_ORBIT_RADIUS * Math.sin(angle) : 0;
    for (const k of axes) {
      relative.position[k] = target.position[k] - state.position[k];
      relative.velocity[k] = state.velocity[k] - target.velocity[k];
    }
    relative.position.x -= x;
    relative.position.z -= z;
    relative.velocity.x += z * MOON_MEAN_MOTION;
    relative.velocity.z -= x * MOON_MEAN_MOTION;
    relative.distance = Math.hypot(relative.position.x, relative.position.y, relative.position.z);
  }
  return { update, toggleStation() { spawned = !spawned; update(); },
    setStation(active) { spawned = Boolean(active); update(); },
    trackPeers(sample) { samplePeer = sample; update(); } };
}
const axes = ['x','y','z'];
