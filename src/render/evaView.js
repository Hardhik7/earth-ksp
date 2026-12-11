import { createEvaAstronaut } from './evaAstronaut.js';
import { createEvaFlags } from './evaFlags.js';

export function createEvaView(scene, store, project) {
  const flags = createEvaFlags(scene, store);
  const label = document.createElement('span');
  label.className = 'eva-site'; label.hidden = true;
  document.getElementById('flight-interface').append(label);
  let astronaut;
  return (snapshot, origin, delta, quality, hidden) => {
    if (snapshot.eva) astronaut ??= createEvaAstronaut(scene);
    astronaut?.(snapshot,origin,delta,quality);
    const nearby = flags(snapshot,origin,quality.atmosphereRim !== false);
    const pin = !hidden && nearby && project(nearby.position,origin);
    label.hidden = !pin;
    if (pin) {
      label.textContent = nearby.site.name;
      label.title = nearby.site.plaque;
      label.style.left = pin.x+'%'; label.style.top = pin.y+'%';
    }
  };
}
