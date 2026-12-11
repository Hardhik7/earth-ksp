import { missionDefs } from './missionDefs.js';

const key = 'earth-flight.missions.v1';
function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function createMissionTracker(storage = browserStorage()) {
  let progress = {}, pinned = null, flight = {}, fromPad = false;
  try {
    const saved = JSON.parse(storage?.getItem(key) || '{}');
    for (const m of missionDefs) {
      const row = saved.progress?.[m.id];
      if (Number.isInteger(row?.count) && row.count > 0 && row.count <= m.objectives.length)
        progress[m.id] = { count: row.count, fromPad: row.count === m.objectives.length && row.fromPad === true };
    }
    if (missionDefs.some(m => m.id === saved.pinned)) pinned = saved.pinned;
  } catch { /* Start with an empty log when storage is unavailable. */ }
  function persist() {
    try { storage?.setItem(key, JSON.stringify({ progress, pinned })); } catch { /* Keep playing in memory. */ }
  }
  function status(m) {
    const count = progress[m.id]?.count ?? 0;
    return { count, done: count === m.objectives.length, fromPad: !!progress[m.id]?.fromPad };
  }
  function evaluate(snapshot) {
    const events = [];
    if (snapshot.crashed) return events;
    for (const m of missionDefs) {
      const prior = status(m);
      if (prior.done && (!fromPad || prior.fromPad)) continue;
      let count = flight[m.id] ?? 0;
      while (m.objectives[count]?.test(snapshot)) count++;
      flight[m.id] = count;
      const padComplete = fromPad && count === m.objectives.length;
      // Recovery must follow the crossing in this flight. Other logbook steps can span flights.
      if (m.id !== 'karman') {
        count = Math.max(count, prior.count);
        while (m.objectives[count]?.test(snapshot)) count++;
      }
      const done = count === m.objectives.length;
      if (count <= prior.count && !(padComplete && !prior.fromPad)) continue;
      progress[m.id] = { count, fromPad: padComplete };
      events.push({ mission: m, label: m.objectives[count-1].label, done });
    }
    if (events.length) persist();
    return events;
  }
  return {
    status, evaluate,
    get pinned() { return missionDefs.find(m => m.id === pinned); },
    get active() { return missionDefs.find(m => m.id === pinned) ?? missionDefs.find(m => !status(m).done) ?? missionDefs.at(-1); },
    pin(id) { if (missionDefs.some(m => m.id === id)) { pinned = id; persist(); } },
    beginFlight(pad) { fromPad = pad === true; flight = {}; },
    recordFlagPlanted(bodyId) { return evaluate({ flag: bodyId }); },
    recordDocking() { return evaluate({ docked: true }); },
    reset() { progress = {}; flight = {}; pinned = null; persist(); },
  };
}
