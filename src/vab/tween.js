const DURATION_MS = 240;

export function tween(initial) {
  let value = initial, start = initial, goal = initial, started = 0;
  return {
    get value() { return value; },
    get moving() { return value !== goal; },
    aim(next, now) {
      if (goal === next) return;
      start = value;
      goal = next;
      started = now;
    },
    advance(now) {
      if (value === goal) return false;
      const t = Math.min(1, Math.max(0, (now - started) / DURATION_MS));
      value = t === 1 ? goal : goal + (start - goal) * (1 - t) ** 3;
      return value !== goal;
    },
    reset(next) { value = start = goal = next; },
  };
}
