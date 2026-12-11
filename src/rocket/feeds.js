import { engineOutput } from './propulsion.js';
import { actionOf } from './stagePlan.js';

// Staging installs a new vehicle when its topology changes. Fuel and ignition
// remain live state and are deliberately excluded from this topology cache.
const sections = new WeakMap();
export function attachedParts({ vehicle, activeStage }) {
  let stages = sections.get(vehicle);
  if (!stages) {
    stages = [];
    sections.set(vehicle, stages);
  }
  return stages[activeStage] ??= vehicle.slice(activeStage).flatMap(stage => stage.nodes);
}

export function initFeeds(state) {
  state.propellant = {};
  state.ignited = {};
  const bottom = state.vehicle[state.activeStage].nodes.find(p => !p.branch && p.height > 0);
  state.deployedShields = bottom?.type === 'shield' ? { [bottom.key]: true } : {};
  state.actionIndex = -1;
  state.emptyStages = state.vehicle[0]?.emptyStages ?? [];
  for (const p of attachedParts(state)) if (p.capacity || p.monoCapacity) state.propellant[p.key] = p.capacity || p.monoCapacity;
}

export function syncTotals(state) {
  state.fuel.fill(0);
  state.solids.fill(0);
  state.solidLit = false;
  for (const p of attachedParts(state)) {
    if (!p.capacity) continue;
    const solid = p.type === 'srb';
    (solid ? state.solids : state.fuel)[p.section] += state.propellant[p.key] ?? 0;
    if (solid && state.ignited[p.key] && state.propellant[p.key] > 0) state.solidLit = true;
  }
}

// Import aggregate fuel edits made through the original save/cheat API.
export function importTotals(state) {
  for (let i = state.activeStage; i < state.vehicle.length; i++) {
    for (const [type, target] of [['srb', state.solids[i]], ['tank', state.fuel[i]]]) {
      const tanks = state.vehicle[i].nodes.filter(p => p.type === type);
      const sum = tanks.reduce((n, p) => n + state.propellant[p.key], 0);
      if (sum === target) continue;
      const capacity = tanks.reduce((n, p) => n + p.capacity, 0);
      for (const p of tanks) state.propellant[p.key] = target * (sum ? state.propellant[p.key] / sum : p.capacity / capacity);
    }
  }
}

function feedFor(engine, tanks, all) {
  if (engine.type === 'srb') return [engine];
  const local = tanks.filter(p => p.section === engine.section);
  const own = local.filter(p => p.branch === engine.branch);
  const fuelType = engine.fuelType ?? all.find(p => p.type === 'tank' && p.section === engine.section && p.branch === engine.branch)?.fuelType;
  const compatible = p => !fuelType || (p.fuelType ?? p.id.split('-')[0]) === fuelType;
  if (engine.branch) {
    if (own.length || !engine.crossfeed) return own.filter(compatible);
    return local.filter(p => !p.branch && compatible(p));
  }
  const side = local.filter(p => p.branch && p.crossfeed && compatible(p));
  return side.length ? side : own.filter(compatible);
}

// Include depleted sibling tanks in the denominator. Shared crossfeed tanks
// count once even when several motors are drawing from the same manifold.
export function feedGauge(state, engines) {
  const all = attachedParts(state);
  const tanks = all.filter(p => p.type === 'tank');
  const wet = tanks.filter(p => state.propellant[p.key] > 0);
  const sources = new Set();
  for (const engine of engines) {
    const selected = feedFor(engine, wet, all);
    const radial = Boolean(selected[0]?.branch);
    const pool = selected.length ? tanks.filter(p => Boolean(p.branch) === radial) : tanks;
    for (const tank of feedFor(engine, pool, all)) sources.add(tank);
  }
  let remaining = 0, capacity = 0;
  for (const tank of sources) {
    remaining += state.propellant[tank.key] ?? 0;
    capacity += tank.capacity;
  }
  return { remaining, capacity };
}

export function poweredSegment(state, throttle, limit = Infinity, preview = false, infiniteFuel = false) {
  const all = attachedParts(state);
  const tanks = all.filter(p => p.type === 'tank' && state.propellant[p.key] > 0);
  const rates = {}, engines = [];
  let liquidThrust = 0, solidThrust = 0, flow = 0;
  for (const p of all) {
    if (p.type !== 'engine' && p.type !== 'srb') continue;
    if (!state.ignited[p.key] && !(preview && actionOf(state, p) === 0 && state.actionIndex < 0)) continue;
    const feed = feedFor(p, tanks, all);
    const available = feed.reduce((sum, tank) => sum + state.propellant[tank.key], 0);
    if (!available) continue;
    const { thrust, flow: rate } = engineOutput(p, p.type === 'srb' ? 1 : throttle, available);
    if (!thrust) continue;
    for (const tank of feed) rates[tank.key] = (rates[tank.key] ?? 0) + rate * state.propellant[tank.key] / available;
    engines.push({ part: p, thrust });
    if (p.type === 'srb') solidThrust += thrust;
    else liquidThrust += thrust;
    flow += rate;
  }
  let duration = limit;
  const ends = {};
  for (const key in rates) {
    ends[key] = state.propellant[key] / rates[key];
    if (!infiniteFuel) duration = Math.min(duration, ends[key]);
  }
  return { duration, engines, thrust: liquidThrust + solidThrust, liquidThrust, solidThrust, flow,
    consume(dt) {
      for (const key in ends) state.propellant[key] = dt >= ends[key] ? 0 : Math.max(0, state.propellant[key] - dt * rates[key]);
      syncTotals(state);
    },
  };
}
