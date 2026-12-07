import { dryMass } from './vehicle.js';
import { add, rotate, scale, vec } from '../physics/vectors.js';

export function separate(state) {
  const i = state.activeStage;
  const stage = state.vehicle[i];
  if (i >= state.vehicle.length - 1 || state.crashed || !stage.decoupler) return;
  state.debris.push({
    stage: i,
    position: state.position,
    velocity: state.velocity,
    attitude: state.attitude,
    dryMass: dryMass(stage),
    fuel: state.fuel[i] + state.solids[i],
    landed: state.landed,
  });
  state.position = add(state.position, scale(rotate(vec(0, 1, 0), state.attitude), stage.height));
  state.fuel[i] = state.solids[i] = 0;
  state.solidLit = false;
  state.activeStage += 1;
  state.landed = false;
}
