import { attachedParts } from '../rocket/feeds.js';
import { SURFACE_GRAVITY } from './constants.js';
import { length, scale } from './vectors.js';

export function monoSupply(state) {
  let remaining = 0, capacity = 0;
  for (const p of attachedParts(state)) if (p.monoCapacity) {
    capacity += p.monoCapacity;
    remaining += state.propellant[p.key] ?? 0;
  }
  return { remaining, capacity };
}

// Each module fires its own manifold. Split at the first exhausted reservoir
// so a dry module contributes neither impulse nor mass flow after that instant.
export function rcsSegment(state, translation, infiniteFuel) {
  if (!state.rcs || !translation || state.docked || !length(translation)) return null;
  const input = scale(translation, (state.fine ? 0.25 : 1) / Math.max(1, length(translation)));
  const feeds = [];
  let thrust = 0, flow = 0, duration = Infinity;
  for (const p of attachedParts(state)) {
    const fuel = state.propellant[p.key];
    if (!p.rcsThrust || !(fuel > 0)) continue;
    const rate = p.rcsThrust * (Math.abs(input.x) + Math.abs(input.y) + Math.abs(input.z)) / (240 * SURFACE_GRAVITY);
    thrust += p.rcsThrust;
    flow += rate;
    const end = fuel / rate;
    if (!infiniteFuel) duration = Math.min(duration, end);
    feeds.push({ key: p.key, rate, end });
  }
  if (!thrust) return null;
  return { input, force: scale(input, thrust), duration, flow,
    consume(dt) {
      for (const { key, rate, end } of feeds) {
        state.propellant[key] = dt >= end ? 0 : Math.max(0, state.propellant[key] - rate * dt);
      }
    } };
}
