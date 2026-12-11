import { Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { bodies } from '../physics/solarSystem.js';

const colors = { earth: 0x487bad, moon: 0xa9a7a4, mars: 0xad6244, venus: 0xd9bc87, sun: 0xffdc84 };

export function ownsSurface(id, soi) {
  return id === soi || (['earth', 'moon'].includes(id) && ['earth', 'moon'].includes(soi));
}

export function distantBody(scene, id) {
  const mesh = new Mesh(new SphereGeometry(bodies[id].radius, 20, 12),
    new MeshBasicMaterial({ color: colors[id] }));
  mesh.visible = false;
  scene.add(mesh);
  return (visible, center, origin) => {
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
