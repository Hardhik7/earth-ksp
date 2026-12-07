import assert from 'node:assert/strict';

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

export function createMockAudioContext(initialState = 'running') {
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

export function createMockWindow() {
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
