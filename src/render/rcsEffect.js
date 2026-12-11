import { Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';
import { graphics } from './graphicsSettings.js';

const directions = [['x', 1], ['x', -1], ['y', 1], ['y', -1], ['z', 1], ['z', -1]];
export function createRcsEffect(vehicle) {
  const group = new Group(), jets = [];
  const geometry = new SphereGeometry(1, 8, 6);
  const material = new MeshBasicMaterial({ color: 0xf1f7ff, transparent: true, opacity: 0.42, depthWrite: false });
  for (const stage of vehicle) for (const part of stage.nodes) {
    if (!part.rcsThrust) continue;
    for (const [axis, sign] of directions) {
      const puff = new Mesh(geometry, material);
      const exhaust = new Vector3();
      exhaust[axis] = -sign;
      puff.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), exhaust);
      group.add(puff);
      jets.push({ puff, axis, sign, part });
    }
  }
  function update(state, map) {
    group.visible = !!state.rcsFiring && !state.crashed && !map && graphics.id !== 'very-low';
    if (!group.visible) return;
    group.quaternion.copy(state.attitude);
    const datum = vehicle[state.activeStage].base + state.comY;
    for (let i = 0; i < jets.length; i++) {
      const { puff, axis, sign, part } = jets[i];
      const level = sign * state.rcsFiring[axis];
      puff.visible = level > 0 && part.section >= state.activeStage && state.propellant[part.key] > 0;
      if (!puff.visible) continue;
      const phase = (state.time * 11 + i * 0.37) % 1;
      const width = (0.07 + 0.14 * phase) * Math.sqrt(level);
      puff.scale.set(width, (0.2 + 0.24 * phase) * level, width);
      puff.position.set(axis === 'y' ? part.diameter * 0.49 : 0, part.y - datum, 0);
      puff.position[axis] -= sign * ((axis === 'y' ? part.height : part.diameter) / 2 + (0.22 + phase * 1.3) * level);
    }
  }
  return { group, update, dispose() { group.removeFromParent(); geometry.dispose(); material.dispose(); } };
}
