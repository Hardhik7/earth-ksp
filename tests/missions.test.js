import test from 'node:test';
import assert from 'node:assert/strict';
import { missionDefs } from '../src/physics/missionDefs.js';
import { createMissionTracker } from '../src/physics/missions.js';

const row = (tracker, id) => tracker.status(missionDefs.find(m => m.id === id));

test('Earth orbit requires both apsides in one closed Earth orbit', () => {
  const t = createMissionTracker(null);
  for (const [periapsis, apoapsis] of [[149999, 300000], [150000, Infinity], [150000, 149999]]) {
    t.evaluate({ soi: 'earth', periapsis, apoapsis });
    assert.equal(row(t, 'first-orbit').done, false);
  }
  t.evaluate({ soi: 'earth', periapsis: 150000, apoapsis: 150000 });
  assert.equal(row(t, 'first-orbit').done, true);
});

test('approach and hard dock advance even with a different mission pinned', () => {
  const t = createMissionTracker(null);
  t.pin('ares');
  t.evaluate({ distance: 50 });
  assert.equal(row(t, 'docking').count, 1);
  t.recordDocking();
  assert.equal(row(t, 'docking').done, true);
  assert.equal(t.active.id, 'ares');
});

for (const [soi,id] of [['mars','ares'], ['moon','tranquility']]) {
  test(id + ' tracks safe touchdown, EVA and a newly planted local flag', () => {
    const t = createMissionTracker(null);
    t.evaluate({ soi, landed: true, crashed: true });
    assert.equal(row(t,id).count, 0);
    t.evaluate({ soi, landed: true });
    assert.equal(row(t,id).count, 1);
    t.evaluate({ soi, eva: true });
    t.recordFlagPlanted('earth');
    assert.equal(row(t,id).count, 2);
    t.recordFlagPlanted(soi);
    assert.equal(row(t,id).done, true);
  });
}

for (const [id, soi, fail, pass] of [
  ['venera', 'venus', { landed: false }, { landed: true }],
  ['jovian', 'jupiter', { altitude: 250000001 }, { altitude: 250000000 }],
  ['saturn', 'saturn', { periapsis: 4999999, apoapsis: 1e7 }, { periapsis: 5e6, apoapsis: 1e7 }],
  ['mars-orbit', 'mars', { periapsis: 5000, apoapsis: Infinity }, { periapsis: 5000, apoapsis: 6000 }],
  ['lunar-orbit', 'moon', { periapsis: 14999, apoapsis: 20000 }, { periapsis: 15000, apoapsis: 20000 }],
]) test(id + ' arrival and encounter criteria', () => {
  const t = createMissionTracker();
  t.evaluate({ soi, ...fail });
  assert.equal(row(t,id).count, 1);
  t.evaluate({ soi, ...pass });
  assert.equal(row(t,id).done, true);
});

for (const soi of ['uranus','neptune']) test(soi + ' satisfies Ice Giant Expedition', () => {
  const t = createMissionTracker(null);
  t.evaluate({ soi });
  assert.equal(row(t,'ice').done, true);
});

test('recovery and Pad credit require continuity, preset awards can be upgraded', () => {
  const t = createMissionTracker(null);
  const space = { soi: 'earth', altitude: 100000 }, land = { soi: 'earth', landed: true };
  t.evaluate(space);
  t.beginFlight(true);
  t.evaluate(land);
  assert.equal(row(t,'karman').done, false);
  t.beginFlight(false);
  t.evaluate(space);
  t.evaluate(land);
  assert.deepEqual(row(t,'karman'), { count: 2, done: true, fromPad: false });
  t.beginFlight(true);
  t.evaluate(land);
  assert.equal(row(t,'karman').fromPad, false);
  t.evaluate(space);
  t.evaluate(land);
  assert.equal(row(t,'karman').fromPad, true);
  assert.equal(t.active.id, 'first-orbit');
});

test('progress and pin survive storage round trip and reset', () => {
  let data;
  const storage = { getItem: () => data, setItem: (_,value) => { data = value; } };
  const t = createMissionTracker(storage);
  t.pin('ice');
  t.beginFlight(true);
  t.evaluate({ soi: 'neptune' });
  const restored = createMissionTracker(storage);
  assert.equal(restored.active.id, 'ice');
  assert.equal(row(restored,'ice').fromPad, true);
  restored.reset();
  const empty = createMissionTracker(storage);
  assert.equal(empty.active.id, 'karman');
  assert.equal(row(empty,'ice').done, false);
  assert.doesNotThrow(() => createMissionTracker().reset());
  assert.doesNotThrow(() => createMissionTracker({ setItem() { throw Error(); } }).recordDocking());
});

test('partial logbook progress carries over without mixing flights for Pad credit', () => {
  const t = createMissionTracker(null);
  t.evaluate({ soi: 'moon', landed: true, eva: true });
  t.beginFlight(true);
  t.recordFlagPlanted('moon');
  assert.deepEqual(row(t, 'tranquility'), { count: 3, done: true, fromPad: false });
});
