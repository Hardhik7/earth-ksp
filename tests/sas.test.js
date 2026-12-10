import test from 'node:test';
import assert from 'node:assert/strict';
import { sasTargetVector, steeringRate } from '../src/physics/attitude.js';
import { createState } from '../src/physics/state.js';
import { length, dot, vec } from '../src/physics/vectors.js';

const ALL_MODES = [
  'stability', 'prograde', 'retrograde',
  'normal', 'antinormal', 'radialIn', 'radialOut',
  'target', 'antitarget', 'maneuver',
];

function isFiniteUnit(v) {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
    && Math.abs(length(v) - 1) < 1e-6;
}

test('all 10 SAS attitude hold modes compute valid unit target vectors without NaNs', () => {
  const state = createState(true);
  state.targetRelative = { position: vec(0, 100, -50), velocity: vec(0, 0, -1), distance: Math.hypot(100, 50) };
  state.maneuver = { remaining: vec(10, 20, -30) };

  const vectors = {};
  for (const mode of ALL_MODES) {
    state.sasMode = mode;
    const v = sasTargetVector(state);
    assert.ok(isFiniteUnit(v), `expected unit vector for mode ${mode}, got ${JSON.stringify(v)}`);
    const rate = steeringRate(state, {}, 1 / 60, []);
    assert.ok(Number.isFinite(rate.x) && Number.isFinite(rate.y) && Number.isFinite(rate.z));
    vectors[mode] = v;
  }

  assert.ok(dot(vectors.prograde, vectors.retrograde) < -0.999999);
  assert.ok(dot(vectors.normal, vectors.antinormal) < -0.999999);
  assert.ok(dot(vectors.radialIn, vectors.radialOut) < -0.999999);
  assert.ok(dot(vectors.target, vectors.antitarget) < -0.999999);
});

test('all SAS modes handle zero / near-zero speed and missing target/maneuver safely without NaNs', () => {
  const state = createState(true);
  state.velocity = vec(0, 0, 0);
  state.velocityMode = 'orbit';
  state.targetRelative = null;
  state.maneuver = null;

  for (const mode of ALL_MODES) {
    state.sasMode = mode;
    const v = sasTargetVector(state);
    assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
    const rate = steeringRate(state, {}, 1 / 60, []);
    assert.ok(Number.isFinite(rate.x) && Number.isFinite(rate.y) && Number.isFinite(rate.z));
  }
});
