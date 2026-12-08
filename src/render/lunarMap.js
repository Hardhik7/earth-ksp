import { BackSide, BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineLoop,
  Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { moonAt } from '../physics/bodies.js';
import { MOON_MEAN_MOTION, MOON_SOI } from '../physics/constants.js';
import { placeRelative } from './floatingOrigin.js';

// Sample the orbital ring directly from the Moon ephemeris in double precision
// and upload only vertices relative to this frame's floating origin.
export function createLunarMap(scene) {
  const period = 2 * Math.PI / MOON_MEAN_MOTION;
  const samples = Array.from({ length: 512 }, (_, i) => moonAt(period * i / 512).position);
  const points = new BufferAttribute(new Float32Array(samples.length * 3), 3).setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', points);
  const ring = new LineLoop(geometry, new LineBasicMaterial({
    color: 0x91a7c7, transparent: true, opacity: 0.38, depthWrite: false,
  }));
  ring.frustumCulled = false;
  const sphere = new Mesh(new SphereGeometry(MOON_SOI, 64, 40), new MeshBasicMaterial({
    color: 0x88c4ff, transparent: true, opacity: 0.065, side: BackSide, depthWrite: false,
  }));
  scene.add(ring, sphere);
  return (map, origin) => {
    ring.visible = sphere.visible = map.active;
    if (!map.active) return;
    samples.forEach((point, i) => points.setXYZ(i, point.x - origin.x, point.y - origin.y, point.z - origin.z));
    points.needsUpdate = true;
    placeRelative(sphere, map.moon.position, origin);
  };
}
