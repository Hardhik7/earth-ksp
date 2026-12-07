import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { orbitalElements, trajectoryPoint } from '../physics/orbit.js';
import { length } from '../physics/vectors.js';

export function mapFrame(snapshot, active) {
  const orbit = active ? orbitalElements(snapshot) : null;
  const openRadius = Math.max(EARTH_RADIUS * 3, length(snapshot.position) * 1.16);
  const extent = orbit?.bound ? Math.max(EARTH_RADIUS, orbit.apo) : orbit ? openRadius : Math.max(EARTH_RADIUS, length(snapshot.position));
  return { active, orbit, openRadius, extent };
}

export function createTrajectory(scene) {
  const samples = 384;
  const geometry = new BufferGeometry();
  const vertices = new BufferAttribute(new Float32Array((samples + 1) * 3), 3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', vertices);
  const path = new Line(geometry, new LineBasicMaterial({ color: 0x83eadb, transparent: true, opacity: 0.95, depthWrite: false }));
  const obscured = new Line(geometry, new LineBasicMaterial({ color: 0x83eadb, transparent: true, opacity: 0.22,
    depthWrite: false, depthTest: false }));
  path.frustumCulled = obscured.frustumCulled = false;
  obscured.renderOrder = path.renderOrder = 4;
  scene.add(obscured, path);

  return ({ orbit, openRadius }, origin) => {
    path.visible = obscured.visible = Boolean(orbit);
    if (!orbit) return;
    for (let i = 0; i <= samples; i++) {
      const point = trajectoryPoint(orbit, i / samples, openRadius);
      vertices.setXYZ(i, point.x - origin.x, point.y - origin.y, point.z - origin.z);
    }
    vertices.needsUpdate = true;
  };
}
