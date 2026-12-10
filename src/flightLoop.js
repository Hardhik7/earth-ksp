// Connected background tabs still advance subspace time while animation frames are suspended.
export function startFlightLoop(tick, onVisibility, multiplayer) {
  document.addEventListener('visibilitychange', onVisibility);
  function frame(now) {
    requestAnimationFrame(frame);
    if (!document.hidden) tick(now);
  }
  setInterval(() => {
    if (document.hidden && multiplayer.connected) tick(performance.now());
  }, 200);
  requestAnimationFrame(frame);
}
