export function createFrameGate() {
  let previousCap, epoch, nextFrame;
  return (now, cap) => {
    if (cap !== previousCap) {
      previousCap = cap;
      epoch = now;
      nextFrame = 0;
    }
    if (cap === 'Auto') return true;
    const frame = Math.floor((now - epoch) * Number(cap) / 1000 + 1e-8);
    if (frame < nextFrame) return false;
    nextFrame = frame + 1;
    return true;
  };
}
