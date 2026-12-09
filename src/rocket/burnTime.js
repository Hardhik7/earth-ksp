import { length } from '../physics/vectors.js';
import { burnBudget } from './budget.js';

export function estimateBurnTime(state, deltaV) {
  if (deltaV <= 0) return 0;
  return state.crashed ? Infinity : burnBudget(state, deltaV).time;
}
export function burnSchedule(state) {
  if (!state.maneuver) return null;
  const remaining = length(state.maneuver.remaining);
  const duration = estimateBurnTime(state, remaining);
  const start = state.maneuver.epoch - duration / 2;
  return { remaining, duration, start, warpStop: start - 45 };
}
