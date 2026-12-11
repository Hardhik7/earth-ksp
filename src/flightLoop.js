// Connected background tabs pause rAF rendering while still advancing subspace time.
export function startFlightLoop(tick, onVisibility, multiplayer, env = globalThis) {
  let rafId = 0;
  const doc = env.document;
  const schedule = () => {
    if (!doc.hidden && !rafId) rafId = env.requestAnimationFrame(frame);
  };
  function frame(now) {
    rafId = 0;
    if (doc.hidden) return;
    tick(now);
    schedule();
  }
  doc.addEventListener('visibilitychange', () => {
    onVisibility?.();
    schedule();
  });
  env.setInterval(() => {
    if (doc.hidden && multiplayer.connected) tick(env.performance.now());
  }, 200);
  schedule();
  return () => {
    if (rafId) env.cancelAnimationFrame(rafId);
    rafId = 0;
  };
}
