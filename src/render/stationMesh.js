import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { dockingCollar } from './dockingCollar.js';
import { STATION_FACE_Y } from '../physics/docking.js';
import { catalog } from '../rocket/catalog.js';

export function stationMesh() {
  const root = new Group();
  root.userData.legs = [];
  const hull = new MeshStandardMaterial({color:0xdadce0,metalness:0.4,roughness:0.5});
  const panel = new MeshStandardMaterial({color:0x344c94,metalness:0.25,roughness:0.45});
  const body = new Group();
  body.rotation.x = Math.PI / 2;
  root.add(body);
  body.add(new Mesh(new CylinderGeometry(2.2,2.2,16,20),hull));
  for (const y of [-5,5]) {
    const beam = new Mesh(new BoxGeometry(31,0.45,0.45),hull);
    beam.position.y = y;
    body.add(beam);
    for (const x of [-10,10]) {
      const wing = new Mesh(new BoxGeometry(12,4,0.2),panel);
      wing.position.set(x,y,0);
      body.add(wing);
    }
  }
  const { diameter, height } = catalog['docking-port'];
  const adapter = new Mesh(new CylinderGeometry(diameter / 2, 1.14, 0.6, 32), hull);
  adapter.position.y = STATION_FACE_Y - height - 0.3;
  const collar = dockingCollar(diameter / 2, height);
  collar.name = 'station-collar';
  collar.position.y = STATION_FACE_Y - height / 2;
  root.add(adapter, collar);
  root.userData.dispose = () => { hull.dispose(); panel.dispose(); };
  return root;
}
