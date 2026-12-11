import { bodies, parentState, planets } from './solarSystem.js';
import { add, length, sub } from './vectors.js';

export const childrenOf = id => id === 'sun' ? planets : id === 'earth' ? ['moon'] : [];

// The closest normalized boundary identifies the crossing located by the event solver.
export function switchPrimary(state, time, destination) {
  const id = state.dominantBody ?? 'earth';
  let next = destination ?? bodies[id].parent;
  if (!destination) {
    let error = next ? Math.abs(length(state.position) / bodies[id].soi - 1) : Infinity;
    for (const child of childrenOf(id)) {
      const offset = sub(state.position, parentState(child, time).position);
      const childError = Math.abs(length(offset) / bodies[child].soi - 1);
      if (childError < error) { next = child; error = childError; }
    }
  }
  const leaving = next === bodies[id].parent;
  const center = parentState(leaving ? id : next, time);
  const transform = leaving ? add : sub;
  state.position = transform(state.position, center.position);
  state.velocity = transform(state.velocity, center.velocity);
  state.dominantBody = next;
}
