function trackCue(activeCues, cueGain, stopAt, cleanup) {
  const handle = {
    fadeOut(now) {
      try {
        cueGain.gain.cancelScheduledValues(now);
        cueGain.gain.setValueAtTime(cueGain.gain.value, now);
        cueGain.gain.linearRampToValueAtTime(0, now + 0.015);
      } catch {
        // Ignore teardown races on mocked or closed AudioContexts.
      }
    },
  };
  activeCues.add(handle);
  return {
    done() {
      activeCues.delete(handle);
      cleanup();
    },
    stopAt,
  };
}

export function playStageClunk(ctx, destination, noiseBuffer, activeCues) {
  const now = ctx.currentTime;
  const stopAt = now + 0.24;
  const cueGain = ctx.createGain();
  cueGain.gain.setValueAtTime(1, now);
  cueGain.connect(destination);

  const thudOsc = ctx.createOscillator();
  const thudGain = ctx.createGain();
  thudOsc.type = 'triangle';
  thudOsc.frequency.setValueAtTime(215, now);
  thudOsc.frequency.exponentialRampToValueAtTime(58, now + 0.065);
  thudGain.gain.setValueAtTime(0, now);
  thudGain.gain.linearRampToValueAtTime(0.32, now + 0.002);
  thudGain.gain.setTargetAtTime(0, now + 0.005, 0.018);
  thudOsc.connect(thudGain).connect(cueGain);

  const partials = [980, 1640].map((freq, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(index === 0 ? 0.085 : 0.055, now + 0.002);
    gain.gain.setTargetAtTime(0, now + 0.003, index === 0 ? 0.022 : 0.016);
    osc.connect(gain).connect(cueGain);
    return osc;
  });

  const hissSource = ctx.createBufferSource();
  hissSource.buffer = noiseBuffer;
  const hissFilter = ctx.createBiquadFilter();
  hissFilter.type = 'bandpass';
  hissFilter.frequency.setValueAtTime(2900, now);
  hissFilter.Q.setValueAtTime(2.1, now);
  const hissGain = ctx.createGain();
  hissGain.gain.setValueAtTime(0, now);
  hissGain.gain.linearRampToValueAtTime(0.24, now + 0.002);
  hissGain.gain.setTargetAtTime(0, now + 0.004, 0.026);
  hissSource.connect(hissFilter).connect(hissGain).connect(cueGain);

  const tracker = trackCue(activeCues, cueGain, stopAt, () => cueGain.disconnect());
  thudOsc.onended = tracker.done;
  thudOsc.start(now);
  thudOsc.stop(stopAt);
  for (const osc of partials) {
    osc.start(now);
    osc.stop(stopAt);
  }
  const offset = noiseBuffer.duration > 0.3 ? (now * 0.618) % (noiseBuffer.duration - 0.25) : 0;
  hissSource.start(now, offset, 0.24);
}

export function playIgnitionThump(ctx, destination, noiseBuffer, activeCues, { densityRatio = 1, thrustScale = 1 } = {}) {
  const now = ctx.currentTime;
  const stopAt = now + 0.30;
  const cueGain = ctx.createGain();
  cueGain.gain.setValueAtTime(1, now);
  cueGain.connect(destination);

  const bodyLevel = Math.min(0.45, 0.36 * thrustScale * (0.45 + 0.55 * densityRatio));
  const bodyOsc = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  bodyOsc.type = 'sine';
  bodyOsc.frequency.setValueAtTime(106, now);
  bodyOsc.frequency.exponentialRampToValueAtTime(32, now + 0.16);
  bodyGain.gain.setValueAtTime(0, now);
  bodyGain.gain.linearRampToValueAtTime(bodyLevel, now + 0.006);
  bodyGain.gain.setTargetAtTime(0, now + 0.012, 0.052);
  bodyOsc.connect(bodyGain).connect(cueGain);

  const punchSource = ctx.createBufferSource();
  punchSource.buffer = noiseBuffer;
  const punchFilter = ctx.createBiquadFilter();
  punchFilter.type = 'lowpass';
  punchFilter.frequency.setValueAtTime(110 + 260 * densityRatio, now);
  punchFilter.Q.setValueAtTime(0.9, now);
  const punchGain = ctx.createGain();
  const punchLevel = Math.min(0.35, 0.28 * thrustScale * (0.25 + 0.75 * densityRatio));
  punchGain.gain.setValueAtTime(0, now);
  punchGain.gain.linearRampToValueAtTime(punchLevel, now + 0.008);
  punchGain.gain.setTargetAtTime(0, now + 0.015, 0.055);
  punchSource.connect(punchFilter).connect(punchGain).connect(cueGain);

  const tracker = trackCue(activeCues, cueGain, stopAt, () => cueGain.disconnect());
  bodyOsc.onended = tracker.done;
  bodyOsc.start(now);
  bodyOsc.stop(stopAt);
  const offset = noiseBuffer.duration > 0.35 ? (now * 0.382) % (noiseBuffer.duration - 0.30) : 0;
  punchSource.start(now, offset, 0.30);
}

export function playCanopyInflation(ctx, destination, buffer, cues) {
  const now = ctx.currentTime;
  const wind = ctx.createBufferSource();
  wind.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1600, now);
  filter.frequency.exponentialRampToValueAtTime(280, now + 0.56);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(0.55, now + 0.09);
  gain.gain.linearRampToValueAtTime(0, now + 0.6);
  wind.connect(filter).connect(gain).connect(destination);
  const cue = trackCue(cues, gain, now + 0.6, () => gain.disconnect());
  wind.onended = cue.done;
  wind.start(now, 0, 0.6);
}
