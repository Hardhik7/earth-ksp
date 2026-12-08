import { compileStack } from './builder.js';
import { dryMass } from './vehicle.js';
import { add, rotate, scale, vec } from '../physics/vectors.js';

export function separate(state) {
  if (state.crashed || state.mission.result) return;
  const i = state.activeStage;
  let stage = state.vehicle[i];
  // The recovery capsule mount releases the service section after the deorbit burn.
  if (i === state.vehicle.length - 1 && (stage.shield || stage.chutes) && stage.engine && stage.parts.some(p => p.type === 'pod')) {
    const serviceTypes = ['engine', 'tank', 'booster', 'legs'];
    const ids = service => stage.parts.filter(p => serviceTypes.includes(p.type) === service).map(p => p.id);
    const [service, capsule] = compileStack([ids(true), ids(false)]);
    state.vehicle = [...state.vehicle.slice(0, i), service, capsule];
    state.ablator.push(state.ablator[i]);
    state.ablator[i] = 0;
    state.skinTemperature.push(state.skinTemperature[i]);
    state.fuel.push(0);
    state.solids.push(0);
    stage = service;
  } else if (!stage.decoupler) return;
  if (i >= state.vehicle.length - 1) return;
  state.debris.push({
    stage: i,
    dominantBody: state.dominantBody,
    position: state.position,
    velocity: state.velocity,
    attitude: state.attitude,
    dryMass: dryMass(stage, 0),
    ablator: state.ablator[i],
    fuel: state.fuel[i] + state.solids[i],
    landed: state.landed,
  });
  state.position = add(state.position, scale(rotate(vec(0, 1, 0), state.attitude), stage.height));
  state.ablator[i] = 0;
  if (stage.chutes) state.chute = { phase: 'packed', inflation: 0 };
  state.fuel[i] = state.solids[i] = 0;
  state.solidLit = false;
  state.activeStage += 1;
  state.landed = false;
}
