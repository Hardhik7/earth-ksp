import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeAeroAudio,
  computeAudioParams,
  computeDensityMuffling,
  computeEngineAudio,
  isWarpMuted,
  MAX_LOWPASS_HZ,
  MIN_LOWPASS_HZ,
} from '../src/audio/audioParams.js';
import { createEngineAudio } from '../src/audio/engineAudio.js';
import { ATMOSPHERE_TOP, KARMAN_ALTITUDE } from '../src/physics/constants.js';
import { createSimulation } from '../src/physics/simulation.js';
import { compileStack, presets } from '../src/rocket/builder.js';

function createMockParam(initial = 0) {
  const calls = [];
  return {
    value: initial,
    calls,
    setValueAtTime(v, t) { this.value = v; calls.push({ fn: 'setValueAtTime', v, t }); },
    linearRampToValueAtTime(v, t) { this.value = v; calls.push({ fn: 'linearRampToValueAtTime', v, t }); },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(v > 0, 'exponentialRampToValueAtTime target must be strictly positive');
      this.value = v;
      calls.push({ fn: 'exponentialRampToValueAtTime', v, t });
    },
    setTargetAtTime(v, t, tau) { this.value = v; calls.push({ fn: 'setTargetAtTime', v, t, tau }); },
    cancelScheduledValues(t) { calls.push({ fn: 'cancelScheduledValues', t }); },
  };
}

function createMockAudioContext(initialState = 'running') {
  const instances = [];
  class MockAudioContext {
    constructor() {
      this.state = initialState;
      this.sampleRate = 48_000;
      this.currentTime = 1.0;
      this.destination = { kind: 'destination' };
      this.resumeCalls = 0;
      this.closed = false;
      this.nodes = [];
      this.buffers = [];
      instances.push(this);
    }
    _track(node) { this.nodes.push(node); return node; }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: ch => data[ch],
      };
      this.buffers.push(buf);
      return buf;
    }
    createGain() {
      return this._track({ kind: 'gain', gain: createMockParam(1), connect(d) { return d; }, disconnect() {} });
    }
    createBiquadFilter() {
      return this._track({
        kind: 'biquad',
        type: 'lowpass',
        frequency: createMockParam(350),
        Q: createMockParam(1),
        connect(d) { return d; },
      });
    }
    createDynamicsCompressor() {
      return this._track({
        kind: 'compressor',
        threshold: createMockParam(-24),
        knee: createMockParam(30),
        ratio: createMockParam(12),
        attack: createMockParam(0.003),
        release: createMockParam(0.25),
        connect(d) { return d; },
      });
    }
    createBufferSource() {
      return this._track({
        kind: 'bufferSource',
        buffer: null,
        loop: false,
        started: false,
        stopped: false,
        connect(d) { return d; },
        start() { this.started = true; },
        stop() { this.stopped = true; },
      });
    }
    createOscillator() {
      return this._track({
        kind: 'oscillator',
        type: 'sine',
        frequency: createMockParam(440),
        started: false,
        stopped: false,
        onended: null,
        connect(d) { return d; },
        start() { this.started = true; },
        stop() { this.stopped = true; },
      });
    }
    createScriptProcessor() {
      throw new Error('Deprecated ScriptProcessorNode must never be used');
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }
  }
  return { MockAudioContext, instances };
}

function createMockWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter(item => item !== fn));
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn({ type });
    },
  };
}

test('all audio modules stay under 300 lines, avoid ScriptProcessorNode, and HUD exposes role=switch', () => {
  const files = [
    'src/audio/audioParams.js',
    'src/audio/noiseBuffers.js',
    'src/audio/flightCues.js',
    'src/audio/engineAudio.js',
    'src/physics/atmosphere.js',
    'src/render/plasmaEffect.js',
    'src/ui/hud.js',
    'src/ui/styles.css',
    'src/main.js',
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const lines = text.trimEnd().split('\n').length;
    assert.ok(lines < 300, `${rel} has ${lines} lines (limit < 300)`);
    assert.ok(!text.includes('ScriptProcessor'), `${rel} must not reference ScriptProcessorNode`);
  }
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.match(html, /id="audio-toggle"[^>]*role="switch"/);
});

test('atmospheric density muffling rolls off above 30 km and leaves faint hull hum in vacuum', () => {
  const pad = computeDensityMuffling(0);
  const strato = computeDensityMuffling(30_000);
  const meso = computeDensityMuffling(60_000);
  const karman = computeDensityMuffling(KARMAN_ALTITUDE);
  const vacuum = computeDensityMuffling(ATMOSPHERE_TOP);

  assert.equal(pad.lowpassHz, MAX_LOWPASS_HZ);
  assert.equal(pad.transmission, 1);
  assert.ok(strato.lowpassHz < pad.lowpassHz && strato.lowpassHz > 800 && strato.lowpassHz < 2_500);
  assert.ok(meso.lowpassHz < strato.lowpassHz && meso.transmission < strato.transmission);
  assert.ok(karman.transmission < 0.01 && karman.lowpassHz < 100);
  assert.equal(vacuum.transmission, 0);
  assert.equal(vacuum.lowpassHz, MIN_LOWPASS_HZ);

  const sim = createSimulation(true);
  const burningOrbit = { ...sim.snapshot(), throttle: 1, liquidThrust: 1_280_000 };
  const spaceBurn = computeAudioParams(burningOrbit);
  assert.equal(spaceBurn.midGain, 0);
  assert.equal(spaceBurn.crackleGain, 0);
  assert.ok(spaceBurn.subGain > 0 && spaceBurn.subGain < 0.1, `Expected faint hull hum, got ${spaceBurn.subGain}`);

  const spaceCoast = computeAudioParams({ ...burningOrbit, throttle: 0, liquidThrust: 0 });
  assert.equal(spaceCoast.subGain, 0);
});

test('throttle, thrust scaling, SRB crackle mix, and aerodynamic/reentry wind scale smoothly', () => {
  const heavy = compileStack(presets[2].stack);
  const hopper = compileStack(presets[0].stack);
  const simHeavy = createSimulation(false, heavy);
  const baseSnap = simHeavy.snapshot();

  const idle = computeEngineAudio({ ...baseSnap, throttle: 0, liquidThrust: 0, solidThrust: 0 }, 1);
  const halfLiquid = computeEngineAudio({ ...baseSnap, throttle: 0.5, liquidThrust: 1_710_000, solidThrust: 0 }, 1);
  const fullLiquid = computeEngineAudio({ ...baseSnap, throttle: 1, liquidThrust: 3_420_000, solidThrust: 0 }, 1);
  const liquidPlusSrb = computeEngineAudio({ ...baseSnap, throttle: 1, liquidThrust: 3_420_000, solidThrust: 1_600_000 }, 1);
  const srbOnlyCut = computeEngineAudio({ ...baseSnap, throttle: 0, liquidThrust: 0, solidThrust: 1_600_000 }, 1);

  assert.equal(idle.subGain, 0);
  assert.ok(halfLiquid.midGain > 0 && halfLiquid.midGain < fullLiquid.midGain);
  assert.ok(liquidPlusSrb.crackleGain > fullLiquid.crackleGain * 1.5, 'SRBs should deliver punchier exhaust crackle');
  assert.ok(liquidPlusSrb.srbMix > 0.25 && srbOnlyCut.srbMix === 1 && srbOnlyCut.crackleGain > 0.2);

  const simHopper = createSimulation(false, hopper);
  const hopperFull = computeEngineAudio({ ...simHopper.snapshot(), throttle: 1, liquidThrust: 225_000 }, 1);
  assert.ok(hopperFull.midGain < fullLiquid.midGain);

  const partialWithSrb = computeEngineAudio({ ...baseSnap, throttle: 0.2, liquidThrust: 684_000, solidThrust: 1_600_000 }, 1);
  assert.ok(partialWithSrb.subGain > srbOnlyCut.subGain && partialWithSrb.subGain < liquidPlusSrb.subGain);

  const padWind = computeAeroAudio({ telemetry: { dynamicPressure: 0, surfaceSpeed: 0 } });
  const maxQWind = computeAeroAudio({ telemetry: { dynamicPressure: 42_000, surfaceSpeed: 520 } });
  const reentryWind = computeAeroAudio({ telemetry: { dynamicPressure: 32_000, surfaceSpeed: 6_450 } });
  assert.equal(padWind.windGain, 0);
  assert.ok(maxQWind.windGain > 0.1 && maxQWind.windHz > padWind.windHz);
  assert.ok(reentryWind.windGain > maxQWind.windGain * 0.9 && reentryWind.windHz > maxQWind.windHz);
});

test('warp muting, VAB Lite, and manual mute silence flight audio', () => {
  assert.equal(isWarpMuted(1), false);
  assert.equal(isWarpMuted(4), false);
  assert.equal(isWarpMuted(10), true);
  assert.equal(isWarpMuted(1000), true);

  const sim = createSimulation(false);
  const hotSnap = {
    ...sim.snapshot(),
    throttle: 1,
    liquidThrust: 3_420_000,
    telemetry: { altitude: 5_000, dynamicPressure: 30_000, surfaceSpeed: 400 },
  };

  const active = computeAudioParams(hotSnap, { warp: 4, inBuilder: false, muted: false });
  assert.equal(active.silenced, false);
  assert.equal(active.flightBusGain, 1);
  assert.ok(active.subGain > 0 && active.midGain > 0 && active.windGain > 0);

  for (const opts of [
    { warp: 10, inBuilder: false, muted: false },
    { warp: 1, inBuilder: true, muted: false },
    { warp: 1, inBuilder: false, muted: true },
  ]) {
    const silent = computeAudioParams(hotSnap, opts);
    assert.equal(silent.silenced, true);
    assert.equal(silent.flightBusGain, 0);
    assert.equal(silent.subGain, 0);
    assert.equal(silent.midGain, 0);
    assert.equal(silent.crackleGain, 0);
    assert.equal(silent.windGain, 0);
  }
});

test('autoplay safety, suspended guard, cue triggers, and clean reset work with Web Audio graph', () => {
  const { MockAudioContext, instances } = createMockAudioContext('suspended');
  const win = createMockWindow();
  const audio = createEngineAudio({ AudioContext: MockAudioContext, targetWindow: win });
  const sim = createSimulation(false);

  // Never constructs AudioContext before user gesture.
  audio.update(sim.snapshot(), { warp: 1, inBuilder: false });
  assert.equal(instances.length, 0);
  assert.equal(audio.getContext(), null);

  // First keydown creates a single shared AudioContext and resumes it when suspended.
  win.dispatch('keydown');
  assert.equal(instances.length, 1);
  const ctx = instances[0];
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(ctx.buffers.length, 3);
  for (const buf of ctx.buffers) {
    const ch = buf.getChannelData(0);
    assert.ok(ch.every(Number.isFinite));
  }

  // Subsequent gestures reuse the exact same AudioContext.
  win.dispatch('click');
  assert.equal(instances.length, 1);

  // If context is forced back to suspended, update checks state === 'suspended' and stays silent.
  ctx.state = 'suspended';
  const nodeCountBeforeSuspended = ctx.nodes.length;
  sim.step({ throttle: 1 });
  audio.update(sim.snapshot(), { warp: 1, inBuilder: false });
  assert.equal(ctx.nodes.length, nodeCountBeforeSuspended);

  // Once running, engine ignition fires a thump cue and staging fires a clunk cue.
  ctx.state = 'running';
  audio.update(sim.snapshot(), { warp: 1, inBuilder: false });
  const afterIgnitionNodes = ctx.nodes.length;
  assert.ok(afterIgnitionNodes > nodeCountBeforeSuspended, 'Ignition should spawn brief thump nodes');

  sim.step({ stage: true, throttle: 1 });
  audio.update(sim.snapshot(), { warp: 1, inBuilder: false });
  assert.ok(ctx.nodes.length > afterIgnitionNodes, 'Staging should spawn metallic/pneumatic clunk nodes');

  // Reset silences flight audio cleanly and does not trigger phantom cues.
  const beforeResetNodes = ctx.nodes.length;
  audio.reset();
  const freshSim = createSimulation(false);
  audio.update(freshSim.snapshot(), { warp: 1, inBuilder: false });
  assert.equal(ctx.nodes.length, beforeResetNodes);

  // Mute toggle updates state cleanly.
  assert.equal(audio.setMuted(true), true);
  assert.equal(audio.isMuted(), true);
  assert.equal(audio.setMuted(false), false);
  audio.dispose();
});
