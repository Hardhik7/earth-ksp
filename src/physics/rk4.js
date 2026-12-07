import { add, scale } from './vectors.js';

export function integrate(state, duration, derivative) {
  function advance(s, d, dt) {
    return {
      position: add(s.position, scale(d.position, dt)),
      velocity: add(s.velocity, scale(d.velocity, dt)),
      fuel: s.fuel + d.fuel * dt,
    };
  }
  const k1 = derivative(state, 0);
  const k2 = derivative(advance(state, k1, duration / 2), duration / 2);
  const k3 = derivative(advance(state, k2, duration / 2), duration / 2);
  const k4 = derivative(advance(state, k3, duration), duration);
  return [k1, k2, k3, k4].reduce(
    (s, d, i) => advance(s, d, duration * [1, 2, 2, 1][i] / 6), state,
  );
}
