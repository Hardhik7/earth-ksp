import { followGround } from '../physics/flight.js';
import { add, scale, sub } from '../physics/vectors.js';

export const synced = (local, remote) => Math.abs(remote - local) <= 2.5;

// Interpolate in ECI doubles. Express the Hermite curve as a displacement
// from the first sample to retain small offsets in lunar orbit.
export function interpolate(a, b, time) {
  const dt = b.simTime - (a?.simTime ?? b.simTime);
  if (!a || dt <= 0 || dt > 2.5 || time >= b.simTime || time < a.simTime) {
    const p = a && time < a.simTime && dt > 0 && dt <= 2.5 ? a : b;
    const ahead = Math.max(-2.5, Math.min(2.5, time - p.simTime));
    if (!a || dt <= 0 || dt > 2.5) return {...p, position: add(p.position, scale(p.velocity, ahead))};
    const acceleration = scale(sub(b.velocity, a.velocity), 1/dt);
    const offset = add(scale(p.velocity, ahead), scale(acceleration, ahead * ahead / 2));
    return {...p, position: add(p.position, offset), velocity: add(p.velocity, scale(acceleration, ahead))};
  }
  const t = (time - a.simTime) / dt;
  const delta = sub(b.position, a.position);
  const displacement = add(scale(delta, t*t*(3-2*t)), add(scale(a.velocity, dt*t*(1-t)**2),
    scale(b.velocity, dt*t*t*(t-1))));
  const velocity = add(scale(delta, 6*t*(1-t)/dt), add(scale(a.velocity, 1-4*t+3*t*t), scale(b.velocity, 3*t*t-2*t)));
  const axes = ['x','y','z','w'];
  const sign = axes.reduce((sum,k) => sum + a.attitude[k]*b.attitude[k], 0) < 0 ? -1 : 1;
  const q = axes.map(k => a.attitude[k]*(1-t) + sign*b.attitude[k]*t);
  const magnitude = Math.hypot(...q) || 1;
  const attitude = Object.fromEntries(axes.map((k,i) => [k,q[i]/magnitude]));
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
