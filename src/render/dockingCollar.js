import { CylinderGeometry, Group, Mesh, MeshStandardMaterial, TorusGeometry } from 'three';

// Shared finishes, like the VAB part skins. Each view owns its geometry.
const alloy = new MeshStandardMaterial({ color: 0xb9c4c9, metalness: 0.76, roughness: 0.3 });
const hatch = new MeshStandardMaterial({ color: 0x49545c, metalness: 0.56, roughness: 0.56 });
const beacon = new MeshStandardMaterial({ color: 0xa6f3cc, emissive: 0x37bb82 });

export function dockingCollar(radius, height) {
  const group = new Group();
  const base = new Mesh(new CylinderGeometry(radius, radius, height * 0.72, 40), alloy);
  base.position.y = -height * 0.14;
  const door = new Mesh(new CylinderGeometry(radius * 0.7, radius * 0.7, height * 0.08, 32), hatch);
  door.position.y = height * 0.26;
  const tube = height * 0.2;
  const lip = new Mesh(new TorusGeometry(radius * 0.84, tube, 12, 48), alloy);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = height / 2 - tube;
  const lamp = new Mesh(new CylinderGeometry(radius * 0.075, radius * 0.075, height * 0.05, 12), beacon);
  lamp.position.set(radius * 0.48, height * 0.34, 0);
  group.add(base, door, lip, lamp);
  return group;
}
