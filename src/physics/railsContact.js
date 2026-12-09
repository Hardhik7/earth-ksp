import { attachedParts } from '../rocket/feeds.js';
import { supportDepth } from '../rocket/massProperties.js';
import { railsBoundary } from './debris.js';
import { inboundCrossingTime, propagateKepler } from './kepler.js';
import { length } from './vectors.js';

export function railsContactTime(state) {
  const surface = railsBoundary(state.dominantBody);
  const inner = inboundCrossingTime(state, surface);
  if (state.dominantBody !== 'moon') return inner;
  const pivot = state.vehicle[state.activeStage].base + state.comY;
  const reach = Math.max(...attachedParts(state).map(p =>
    Math.hypot(Math.hypot(p.x, p.z) + p.diameter / 2, Math.abs(p.y - pivot) + p.height / 2) + (p.reach ?? 0)));
  let low = inboundCrossingTime(state, surface + reach);
  // A grazing orbit may touch only the craft's bounding sphere. Resume RK4 there.
  if (!Number.isFinite(inner) || low >= inner) return low;
  let high = inner;
  for (let i = 0; i < 45; i++) {
    const mid = (low + high) / 2;
    const { position } = propagateKepler(state, mid);
    if (length(position) - surface > supportDepth(state, position)) low = mid;
    else high = mid;
  }
  return high;
}
