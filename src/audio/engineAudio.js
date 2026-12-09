import { computeAudioParams } from './audioParams.js';
import { playCanopyInflation, playIgnitionThump, playStageClunk } from './flightCues.js';
import { createCrackleBuffer, createRoarBuffer, createWindBuffer } from './noiseBuffers.js';

function smooth(param, value, now, tau = 0.045) {
  if (!param) return;
  const target = Number.isFinite(value) ? value : 0;
  param.setTargetAtTime(target, now, tau);
}

export function createEngineAudio({
  AudioContext: AudioContextCtor = null,
  targetWindow = globalThis.window ?? null,
} = {}) {
  let ctx = null;
  let nodes = null;
  let muted = false;
  let prevChute = 'packed';
  let prevStage = 0;
  let prevLiquidThrust = 0;
  let prevSolidLit = false;
  let resyncOnResume = false;
  let lastThumpAt = -1;
  const activeCues = new Set();

  function buildGraph(audioCtx) {
    const now = audioCtx.currentTime;
    const roarBuffer = createRoarBuffer(audioCtx);
    const crackleBuffer = createCrackleBuffer(audioCtx);
    const windBuffer = createWindBuffer(audioCtx);

    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(muted ? 0 : 1, now);
    masterGain.connect(audioCtx.destination);

    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-6, now);
    compressor.knee.setValueAtTime(12, now);
    compressor.ratio.setValueAtTime(4, now);
    compressor.attack.setValueAtTime(0.005, now);
    compressor.release.setValueAtTime(0.12, now);
    compressor.connect(masterGain);

    const flightBusGain = audioCtx.createGain();
    flightBusGain.gain.setValueAtTime(0, now);
    flightBusGain.connect(compressor);

    const atmoMuffleFilter = audioCtx.createBiquadFilter();
    atmoMuffleFilter.type = 'lowpass';
    atmoMuffleFilter.frequency.setValueAtTime(14_000, now);
    atmoMuffleFilter.Q.setValueAtTime(0.7, now);
    atmoMuffleFilter.connect(flightBusGain);

    const roarSource = audioCtx.createBufferSource();
    roarSource.buffer = roarBuffer;
    roarSource.loop = true;

    const subFilter = audioCtx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.setValueAtTime(85, now);
    subFilter.Q.setValueAtTime(1.1, now);
    const subGain = audioCtx.createGain();
    subGain.gain.setValueAtTime(0, now);
    roarSource.connect(subFilter).connect(subGain).connect(atmoMuffleFilter);

    const midFilter = audioCtx.createBiquadFilter();
    midFilter.type = 'bandpass';
    midFilter.frequency.setValueAtTime(240, now);
    midFilter.Q.setValueAtTime(0.85, now);
    const midGain = audioCtx.createGain();
    midGain.gain.setValueAtTime(0, now);
    roarSource.connect(midFilter).connect(midGain).connect(atmoMuffleFilter);

    const crackleSource = audioCtx.createBufferSource();
    crackleSource.buffer = crackleBuffer;
    crackleSource.loop = true;
    const crackleFilter = audioCtx.createBiquadFilter();
    crackleFilter.type = 'bandpass';
    crackleFilter.frequency.setValueAtTime(2100, now);
    crackleFilter.Q.setValueAtTime(0.95, now);
    const crackleGain = audioCtx.createGain();
    crackleGain.gain.setValueAtTime(0, now);
    crackleSource.connect(crackleFilter).connect(crackleGain).connect(atmoMuffleFilter);

    const windSource = audioCtx.createBufferSource();
    windSource.buffer = windBuffer;
    windSource.loop = true;
    const windFilter = audioCtx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.setValueAtTime(320, now);
    windFilter.Q.setValueAtTime(0.9, now);
    const windGain = audioCtx.createGain();
    windGain.gain.setValueAtTime(0, now);
    windSource.connect(windFilter).connect(windGain).connect(flightBusGain);

    const buffetLfo = audioCtx.createOscillator();
    buffetLfo.type = 'sine';
    buffetLfo.frequency.setValueAtTime(6.5, now);
    const buffetLfoDepth = audioCtx.createGain();
    buffetLfoDepth.gain.setValueAtTime(0, now);
    buffetLfo.connect(buffetLfoDepth).connect(windFilter.frequency);

    roarSource.start(now);
    crackleSource.start(now);
    windSource.start(now);
    buffetLfo.start(now);

    nodes = {
      roarBuffer, crackleBuffer, windBuffer,
      masterGain, compressor, flightBusGain, atmoMuffleFilter,
      subFilter, subGain, midFilter, midGain, crackleFilter, crackleGain,
      windFilter, windGain, buffetLfoDepth,
      sources: [roarSource, crackleSource, windSource, buffetLfo],
    };
  }

  function unlock() {
    if (!ctx) {
      const Ctor = AudioContextCtor ?? targetWindow?.AudioContext ?? targetWindow?.webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
      buildGraph(ctx);
    }
    if (ctx.state === 'suspended') {
      Promise.resolve(ctx.resume()).catch(() => {});
    }
  }

  if (targetWindow?.addEventListener) {
    targetWindow.addEventListener('click', unlock, { capture: true, passive: true });
    targetWindow.addEventListener('keydown', unlock, { capture: true, passive: true });
  }

  function fadeOutContinuousAndCues() {
    if (!ctx || !nodes || ctx.state === 'closed') return;
    const now = ctx.currentTime;
    smooth(nodes.flightBusGain.gain, 0, now, 0.015);
    smooth(nodes.subGain.gain, 0, now, 0.015);
    smooth(nodes.midGain.gain, 0, now, 0.015);
    smooth(nodes.crackleGain.gain, 0, now, 0.015);
    smooth(nodes.windGain.gain, 0, now, 0.015);
    smooth(nodes.buffetLfoDepth.gain, 0, now, 0.015);
    for (const cue of activeCues) cue.fadeOut(now);
  }

  function reset() {
    prevChute = 'packed';
    prevStage = 0;
    prevLiquidThrust = 0;
    prevSolidLit = false;
    resyncOnResume = false;
    lastThumpAt = -1;
    fadeOutContinuousAndCues();
  }

  function silence() {
    resyncOnResume = true;
    fadeOutContinuousAndCues();
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (!ctx || !nodes || ctx.state === 'closed') return muted;
    if (!muted && ctx.state === 'suspended') {
      Promise.resolve(ctx.resume()).catch(() => {});
    }
    smooth(nodes.masterGain.gain, muted ? 0 : 1, ctx.currentTime, 0.018);
    return muted;
  }

  function syncCueState(stageIndex, liquidThrust, isSolidLit) {
    prevStage = stageIndex;
    prevLiquidThrust = liquidThrust;
    prevSolidLit = isSolidLit;
  }

  function update(snapshot, options = {}) {
    const chute = snapshot?.chute?.phase;
    const opening = chute !== prevChute && (chute === 'drogue' || chute === 'main');
    prevChute = chute;
    const params = computeAudioParams(snapshot, { ...options, muted });
    const currentStage = snapshot?.debris?.length ?? snapshot?.activeStage ?? 0;
    const solidLit = Boolean(snapshot?.solidLit && params.solidThrust > 0);

    if (!ctx || !nodes || ctx.state === 'suspended' || ctx.state === 'closed') {
      if (!ctx || params.silenced) syncCueState(currentStage, params.liquidThrust, solidLit);
      return params;
    }

    const now = ctx.currentTime;
    smooth(nodes.masterGain.gain, muted ? 0 : 1, now, 0.02);
    smooth(nodes.flightBusGain.gain, params.flightBusGain, now, params.silenced ? 0.02 : 0.035);
    smooth(nodes.atmoMuffleFilter.frequency, params.lowpassHz, now, 0.06);
    smooth(nodes.subFilter.frequency, params.subHz, now, 0.05);
    smooth(nodes.subGain.gain, params.subGain, now, 0.045);
    smooth(nodes.midFilter.frequency, params.midHz, now, 0.05);
    smooth(nodes.midGain.gain, params.midGain, now, 0.045);
    smooth(nodes.crackleFilter.frequency, params.crackleHz, now, 0.05);
    smooth(nodes.crackleFilter.Q, params.crackleQ, now, 0.06);
    smooth(nodes.crackleGain.gain, params.crackleGain, now, 0.04);
    smooth(nodes.windFilter.frequency, params.windHz, now, 0.07);
    smooth(nodes.windGain.gain, params.windGain, now, 0.08);
    smooth(nodes.buffetLfoDepth.gain, params.buffetDepthHz, now, 0.08);

    if (params.silenced) {
      for (const cue of activeCues) cue.fadeOut(now);
      syncCueState(currentStage, params.liquidThrust, solidLit);
      return params;
    }

    if (resyncOnResume) {
      resyncOnResume = false;
      syncCueState(currentStage, params.liquidThrust, solidLit);
      return params;
    }

    if (opening) playCanopyInflation(ctx, nodes.flightBusGain, nodes.windBuffer, activeCues);
    const stageChanged = currentStage > prevStage;
    if (stageChanged) {
      playStageClunk(ctx, nodes.flightBusGain, nodes.crackleBuffer, activeCues);
    }

    const liquidIgnited = params.liquidThrust > 0 && (prevLiquidThrust <= 0 || (stageChanged && !params.solidThrust && !prevSolidLit));
    const solidIgnited = solidLit && (!prevSolidLit || stageChanged);
    if ((liquidIgnited || solidIgnited) && (lastThumpAt < 0 || now - lastThumpAt > 0.08)) {
      lastThumpAt = now;
      playIgnitionThump(ctx, nodes.flightBusGain, nodes.roarBuffer, activeCues, {
        densityRatio: params.densityRatio,
        thrustScale: params.thrustScale,
      });
    }

    syncCueState(currentStage, params.liquidThrust, solidLit);
    return params;
  }

  function dispose() {
    if (targetWindow?.removeEventListener) {
      targetWindow.removeEventListener('click', unlock, { capture: true });
      targetWindow.removeEventListener('keydown', unlock, { capture: true });
    }
    if (nodes) {
      for (const source of nodes.sources) {
        try { source.stop(); } catch { /* ignore */ }
      }
    }
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
      Promise.resolve(ctx.close()).catch(() => {});
    }
    ctx = null;
    nodes = null;
  }

  return {
    update,
    reset,
    silence,
    setMuted,
    isMuted: () => muted,
    getContext: () => ctx,
    dispose,
  };
}
