import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

export function stationMesh() {
  const root = new Group();
  root.userData.legs = [];
  const hull = new MeshStandardMaterial({color:0xdadce0,metalness:0.4,roughness:0.5});
  const panel = new MeshStandardMaterial({color:0x344c94,metalness:0.25,roughness:0.45});
  root.add(new Mesh(new CylinderGeometry(2.2,2.2,16,20),hull));
  for (const y of [-5,5]) {
    const beam = new Mesh(new BoxGeometry(31,0.45,0.45),hull);
    beam.position.y = y;
    root.add(beam);
    for (const x of [-10,10]) {
      const wing = new Mesh(new BoxGeometry(12,4,0.2),panel);
      wing.position.set(x,y,0);
      root.add(wing);
    }
  }
  root.userData.dispose = () => { hull.dispose(); panel.dispose(); };
  return root;
}
