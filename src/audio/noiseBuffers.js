function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLoopable(samples, fadeSamples) {
  const length = samples.length - fadeSamples;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = samples[i];
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const angle = t * Math.PI * 0.5;
    out[i] = out[i] * Math.sin(angle) + samples[length + i] * Math.cos(angle);
  }
  return out;
}

function normalizeAndRemoveDc(samples, peakTarget = 0.86) {
  let mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i];
  mean /= samples.length || 1;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] -= mean;
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  const scale = peak > 0 ? peakTarget / peak : 1;
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
}

function fillAudioBuffer(ctx, samples) {
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

export function createRoarBuffer(ctx, durationSeconds = 3.7, seed = 0x517cc1b7) {
  const rate = ctx.sampleRate;
  const fade = Math.min(Math.floor(rate * 0.15), Math.floor(rate * durationSeconds * 0.25));
  const total = Math.floor(rate * durationSeconds) + fade;
  const raw = new Float32Array(total);
  const rand = createRng(seed);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let brown = 0;
  for (let i = 0; i < total; i++) {
    const white = rand() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    brown = brown * 0.992 + white * 0.045;
    raw[i] = pink * 0.68 + brown * 0.45;
  }
  const looped = makeLoopable(raw, fade);
  normalizeAndRemoveDc(looped, 0.86);
  return fillAudioBuffer(ctx, looped);
}

export function createCrackleBuffer(ctx, durationSeconds = 3.1, seed = 0x9e3779b9) {
  const rate = ctx.sampleRate;
  const fade = Math.min(Math.floor(rate * 0.12), Math.floor(rate * durationSeconds * 0.25));
  const total = Math.floor(rate * durationSeconds) + fade;
  const raw = new Float32Array(total);
  const rand = createRng(seed);

  let shock = 0;
  let prevIn = 0;
  let dcPrev = 0;
  const decay = Math.exp(-1 / (rate * 0.00075));
  const triggerProb = 230 / rate;

  for (let i = 0; i < total; i++) {
    const white = rand() * 2 - 1;
    if (rand() < triggerProb) {
      const polarity = rand() < 0.72 ? 1 : -0.65;
      shock += polarity * (0.45 + rand() * 1.15);
    }
    shock *= decay;
    const sample = Math.tanh(white * 0.28 + shock * 0.95);
    const filtered = sample - prevIn + 0.992 * dcPrev;
    prevIn = sample;
    dcPrev = filtered;
    raw[i] = filtered;
  }
  const looped = makeLoopable(raw, fade);
  normalizeAndRemoveDc(looped, 0.88);
  return fillAudioBuffer(ctx, looped);
}

export function createWindBuffer(ctx, durationSeconds = 4.3, seed = 0x85ebca6b) {
  const rate = ctx.sampleRate;
  const fade = Math.min(Math.floor(rate * 0.18), Math.floor(rate * durationSeconds * 0.25));
  const total = Math.floor(rate * durationSeconds) + fade;
  const raw = new Float32Array(total);
  const rand = createRng(seed);

  let p0 = 0, p1 = 0, p2 = 0, gust = 0;
  for (let i = 0; i < total; i++) {
    const white = rand() * 2 - 1;
    p0 = 0.997 * p0 + white * 0.038;
    p1 = 0.985 * p1 + white * 0.092;
    p2 = 0.920 * p2 + white * 0.190;
    gust = gust * 0.9994 + (rand() * 2 - 1) * 0.015;
    const mod = 0.78 + 0.22 * Math.tanh(gust * 4);
    raw[i] = (p0 + p1 + p2 + white * 0.08) * mod;
  }
  const looped = makeLoopable(raw, fade);
  normalizeAndRemoveDc(looped, 0.84);
  return fillAudioBuffer(ctx, looped);
}
