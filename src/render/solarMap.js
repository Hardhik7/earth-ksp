import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineLoop } from 'three';
import { bodies, earthCenteredBody, planets } from '../physics/solarSystem.js';

import { bodyColors } from './scene.js';

export function createSolarRings(scene) {
  const rings = planets.map(id => {
    const samples = Array.from({ length: 256 }, (_, i) => {
      const angle = i * 2 * Math.PI / 256;
      return [bodies[id].a * Math.cos(angle), -bodies[id].a * Math.sin(angle)];
    });
    const points = new BufferAttribute(new Float32Array(samples.length * 3), 3);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', points);
    const line = new LineLoop(geometry, new LineBasicMaterial({
      color: bodyColors[id], transparent: true, opacity: 0.48, depthWrite: false,
    }));
    line.frustumCulled = false;
    scene.add(line);
    return { line, points, samples };
  });
  return (visible, time, origin) => {
    const center = earthCenteredBody('sun', time).position;
    for (const { line, points, samples } of rings) {
      line.visible = visible;
      if (!visible) continue;
      samples.forEach(([x,z], i) => points.setXYZ(i, center.x - origin.x + x, -origin.y, center.z - origin.z + z));
      points.needsUpdate = true;
    }
  };
}
