import { Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { createMapRing } from './planetRings.js';
import { bodies } from '../physics/solarSystem.js';

export const bodyColors = {
  jupiter: 0xd8ab86, saturn: 0xe5ca93, uranus: 0x98d6d9, neptune: 0x527dbd,
  earth: 0x487bad, moon: 0xa9a7a4, mars: 0xad6244, venus: 0xd9bc87, sun: 0xffdc84,
};

export function ownsSurface(id, soi) {
  return id === soi || (['earth', 'moon'].includes(id) && ['earth', 'moon'].includes(soi));
}

export function distantBody(scene, id) {
  const mesh = new Mesh(new SphereGeometry(bodies[id].radius, 20, 12),
    new MeshBasicMaterial({ color: bodyColors[id] }));
  const mapRing = id === 'saturn' ? createMapRing(bodies[id].radius) : null;
  if (mapRing) mesh.add(mapRing);
  mesh.visible = false;
  scene.add(mesh);
  return (visible, center, origin, map = false) => {
    if (mapRing) mapRing.visible = map;
    mesh.visible = visible;
    if (visible) mesh.position.subVectors(center, origin);
  };
}

export function createEarthSystem(scene, makeEarth, makeMoon) {
  const distantEarth = distantBody(scene, 'earth');
  const distantMoon = distantBody(scene, 'moon');
  let earth, moon;
  return {
    update(soi, origin, moonPosition) {
      const active = ownsSurface('earth', soi);
      distantEarth(!active, { x: 0, y: 0, z: 0 }, origin);
      distantMoon(!active, moonPosition, origin);
      if (active) {
        earth ??= makeEarth();
        moon ??= makeMoon();
      } else if (earth) {
        earth.dispose();
        moon.dispose();
        earth = moon = null;
      }
    },
    get earth() { return earth; },
    get moon() { return moon; },
  };
}
