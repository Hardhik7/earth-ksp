import { length } from '../physics/vectors.js';
import { burnSegment } from './propulsion.js';
import { attachedDryMass } from './vehicle.js';

// Full throttle, with immediate manual staging at exhaustion.
export function estimateBurnTime(state, deltaV) {
  if (deltaV <= 0) return 0;
  if (state.crashed) return Infinity;
  const { vehicle, fuel, solids, activeStage } = state;
  let time = 0;
  for (let i = activeStage; i < vehicle.length; i++) {
    const stage = vehicle[i];
    const base = attachedDryMass(i, fuel, vehicle, solids, state.ablator);
    let feed = { fuel: fuel[i], solidFuel: solids[i] };
    while (feed.fuel || feed.solidFuel) {
      const segment = burnSegment(stage, 1, feed.fuel, feed.solidFuel, true);
      if (!segment.flow) break;
      const mass = base + feed.fuel + feed.solidFuel;
      const exhaust = segment.thrust / segment.flow;
      const required = -mass * Math.expm1(-deltaV / exhaust) / segment.flow;
      if (required <= segment.duration) return time + required;
      deltaV += exhaust * Math.log1p(-segment.flow * segment.duration / mass);
      time += segment.duration;
      feed = segment.remaining(segment.duration);
    }
    if (!stage.decoupler) break;
  }
  return deltaV < 1e-9 ? time : Infinity;
}

export function burnSchedule(state) {
  if (!state.maneuver) return null;
  const remaining = length(state.maneuver.remaining);
  const duration = estimateBurnTime(state, remaining);
  const start = state.maneuver.epoch - duration / 2;
  return { remaining, duration, start, warpStop: start - 45 };
}
