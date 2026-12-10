import { followGround } from '../physics/flight.js';
import { add, scale, sub } from '../physics/vectors.js';

export const PEER_TIMEOUT_MS = 15_000;

// Packets carry simulation epochs. Only advance the remote estimate for the
// wall time actually spent waiting for its next packet.
export function peerInSubspace(time, state, ageMs) {
  if (ageMs >= PEER_TIMEOUT_MS) return false;
  if (state.warpRate > 4) return synced(time, state.simTime);
  const predicted = state.simTime + ageMs * Math.max(0, state.warpRate) / 1000;
  return synced(time, state.simTime) || synced(time, predicted);
}

export const synced = (local, remote) => Math.abs(remote - local) <= 2.5;

// Interpolate in ECI doubles. Express the Hermite curve as a displacement
// from the first sample to retain small offsets in lunar orbit.
export function interpolate(a, b, time) {
  const dt = b.simTime - (a?.simTime ?? b.simTime);
  if (!a || dt <= 0 || dt > 2.5 || time >= b.simTime || time < a.simTime) {
    const p = a && time < a.simTime && dt > 0 && dt <= 2.5 ? a : b;
    const ahead = Math.max(-2.5, time - p.simTime);
    if (!a || dt <= 0 || dt > 2.5) return {...p, position: add(p.position, scale(p.velocity, ahead))};
    const acceleration = scale(sub(b.velocity, a.velocity), 1/dt);
    // Continue at constant velocity after a short acceleration estimate.
    const impulseTime = Math.min(0.25, ahead);
    const offset = add(scale(p.velocity, ahead), scale(acceleration, impulseTime * (ahead - impulseTime / 2)));
    return {...p, position: add(p.position, offset), velocity: add(p.velocity, scale(acceleration, impulseTime))};
  }
  const t = (time - a.simTime) / dt;
  const delta = sub(b.position, a.position);
  const displacement = add(scale(delta, t*t*(3-2*t)), add(scale(a.velocity, dt*t*(1-t)**2),
    scale(b.velocity, dt*t*t*(t-1))));
  const velocity = add(scale(delta, 6*t*(1-t)/dt), add(scale(a.velocity, 1-4*t+3*t*t), scale(b.velocity, 3*t*t-2*t)));
  const qa = a.attitude, qb = b.attitude;
  const sign = qa.x*qb.x + qa.y*qb.y + qa.z*qb.z + qa.w*qb.w < 0 ? -1 : 1;
  const mix = sign*t, rest = 1-t;
  const x = rest*qa.x + mix*qb.x, y = rest*qa.y + mix*qb.y;
  const z = rest*qa.z + mix*qb.z, w = rest*qa.w + mix*qb.w;
  const magnitude = Math.hypot(x,y,z,w) || 1;
  const attitude = {x:x/magnitude, y:y/magnitude, z:z/magnitude, w:w/magnitude};
  return {...b, position: add(a.position, displacement), velocity, attitude};
}

export function syncForward(sim, target) {
  const s = sim.snapshot();
  const dt = target - s.time;
  if (!Number.isFinite(dt) || dt <= 0) return 'Only forward sync is available.';
  if (s.landed && !s.crashed && !s.throttle && !s.engines.length && !s.debris.length && !s.cheats?.freezePhysics) {
    sim.mutateState(state => { followGround(state, dt); state.time = target; });
    return '';
  }
  if (sim.warpLimit() !== Infinity) return 'Sync requires an idle pad or an unpowered coast above the atmosphere.';
  const advanced = sim.advanceRails(dt);
  return advanced < dt - 1e-7 ? 'Sync stopped at a flight event.' : '';
}
