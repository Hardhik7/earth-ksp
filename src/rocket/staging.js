import { section } from './assembly.js';
import { actionOf, pendingStages } from './stagePlan.js';
import { attachedParts, syncTotals } from './feeds.js';
import { massProperties } from './massProperties.js';
import { add, cross, rotate, scale, vec } from '../physics/vectors.js';

function deltaAt(state, local) {
  return { position: add(state.position, rotate(local, state.attitude)),
    velocity: add(state.velocity, rotate(cross(state.angularVelocity, local), state.attitude)) };
}

function eject(state, parts, radial, datum) {
  const dryMass = parts.reduce((sum, p) => sum + p.dryMass, 0);
  const props = massProperties(state, parts, 0);
  const x = parts.reduce((n, p) => n + p.x * (p.dryMass + (state.propellant[p.key] ?? 0)), 0) / props.wetMass;
  const z = parts.reduce((n, p) => n + p.z * (p.dryMass + (state.propellant[p.key] ?? 0)), 0) / props.wetMass;
  // Preserve the inherited reference frame for the original grouped-stage release API.
  const pivot = radial || !state.groupedLaunch ? vec(x, props.comY, z) : vec(0, datum, 0);
  const motion = deltaAt(state, vec(pivot.x, pivot.y - datum, pivot.z));
  const outward = radial?.outward;
  const fuel = parts.reduce((n, p) => n + (state.propellant[p.key] ?? 0), 0);
  const speed = radial ? (radial.separationImpulse ?? 4500) / props.wetMass : 0;
  const angularVelocity = outward ? add(state.angularVelocity, vec(outward.z * 0.16, 0, -outward.x * 0.16)) : state.angularVelocity;
  state.debris.push({ stage: parts[0].section, nodes: parts, pivot, dominantBody: state.dominantBody,
    position: motion.position, velocity: outward ? add(motion.velocity, rotate(scale(outward, speed), state.attitude)) : motion.velocity,
    attitude: state.attitude, angularVelocity, dryMass, fuel, legsDeployed: state.legsDeployed,
    ablator: parts.reduce((sum, p) => sum + (p.type === 'shield' ? state.ablator[p.section] : 0), 0),
    diameter: Math.max(...parts.map(p => p.diameter)), landed: state.landed && !radial });
  for (const p of parts) {
    delete state.ignited[p.key];
    delete state.propellant[p.key];
  }
}

function lowerAssembly(parts, cut) {
  const lower = new Set();
  for (const p of parts) {
    if (!p.branch) lower.add(p.key);
    if (p === cut) break;
  }
  for (const p of parts) if (p.branch && lower.has(p.parent)) lower.add(p.key);
  return parts.filter(p => lower.has(p.key));
}

function fire(state, index, grouped = false) {
  const parts = attachedParts(state);
  const actions = parts.filter(p => actionOf(state, p) === index);
  const datum = state.vehicle[state.activeStage].base + state.comY;
  const dropped = new Set();
  const mark = nodes => nodes.forEach(p => dropped.add(p));
  const cuts = actions.filter(p => p.type === 'stack_decoupler');
  for (const mount of actions.filter(p => p.type === 'radial_decoupler')) {
    if (grouped && cuts.some(p => p.section >= mount.section)) continue;
    const branch = parts.filter(p => p.branch === mount.key);
    eject(state, branch, mount, datum);
    mark(branch);
  }
  for (const cut of cuts) {
    const nodes = lowerAssembly(parts, cut).filter(p => !dropped.has(p));
    if (nodes.length === parts.length - dropped.size) continue;
    eject(state, nodes, null, datum);
    mark(nodes);
  }
  for (const p of actions.filter(p => !dropped.has(p))) {
    if (p.type === 'engine' || p.type === 'srb') state.ignited[p.key] = true;
    if (p.type === 'chutes' && state.chute.phase === 'packed') state.chute.phase = 'armed';
    if (p.type === 'shield') state.deployedShields = { ...state.deployedShields, [p.key]: true };
  }
  state.actionIndex = index;
  if (dropped.size) {
    const removedKeys = new Set([...dropped].map(p => p.key));
    const vehicle = [...state.vehicle];
    for (let i = state.activeStage; i < vehicle.length; i++) {
      const original = vehicle[i], kept = original.nodes.filter(p => !dropped.has(p));
      if (original.nodes.length === kept.length) continue;
      if (!kept.length) {
        state.activeStage = i + 1;
        state.ablator[i] = 0;
      } else if (cuts.some(p => p.section === i && p.id === 'capsule-mount')) {
        const cut = cuts.find(p => p.section === i && p.id === 'capsule-mount');
        vehicle[i] = section(original.nodes.filter(p => dropped.has(p)), original.base);
        const upper = kept.map(p => ({ ...p, section: i + 1 }));
        vehicle.splice(i + 1, 0, section(upper, cut.y));
        state.activeStage = i + 1;
        state.fuel.push(0);
        state.solids.push(0);
        state.ablator.push(state.ablator[i]);
        state.ablator[i] = 0;
        state.skinTemperature.push(state.skinTemperature[i]);
        break;
      } else vehicle[i] = section(kept, original.base);
    }
    for (let i = state.activeStage; i < vehicle.length; i++) {
      const stage = vehicle[i];
      if (stage.nodes.some(p => removedKeys.has(p.parent))) vehicle[i] = { ...stage,
        nodes: stage.nodes.map(p => removedKeys.has(p.parent) ? { ...p, parent: null } : p) };
    }
    state.vehicle = vehicle;
    Object.assign(state, massProperties(state));
    const center = vehicle[state.activeStage].base + state.comY;
    Object.assign(state, deltaAt(state, vec(0, center - datum, 0)));
    if (cuts.length) state.landed = false;
  }
  syncTotals(state);
}

export function fireNext(state) {
  if (state.crashed || state.mission.result) return;
  const parts = attachedParts(state);
  const pending = parts.filter(p => actionOf(state, p) > state.actionIndex);
  let [index] = pendingStages(state, parts);
  // Old grouped VAB callers used throttle to ignite and one release for an entire stage.
  if (state.groupedLaunch && pending.some(p => p.stageIndex === index && p.type === 'radial_decoupler')) {
    const cut = pending.find(p => p.section === state.activeStage && p.type === 'stack_decoupler');
    if (cut) index = cut.stageIndex;
  }
  if (Number.isFinite(index)) fire(state, index, state.groupedLaunch);
}

export function igniteOnThrottle(state) {
  if (state.actionIndex >= 0 || !state.throttle || state.stageLocked || state.manualStaging) return;
  state.groupedLaunch = Boolean(state.vehicle[0].legacyThrottleStaging);
  fireNext(state);
}

// Legacy direct release API.
export function separate(state) {
  if (state.actionIndex < 0) fireNext(state);
  fireNext(state);
}
