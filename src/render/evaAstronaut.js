import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Quaternion, SphereGeometry, SpotLight, Vector3 } from 'three';

export function createEvaAstronaut(scene) {
  const root = new Group(), torso = new Group(), head = new Group();
  root.add(torso); torso.add(head); scene.add(root); root.visible = false;
  const shell = new MeshStandardMaterial({ color: 0xe5e8dc, roughness: 0.52 });
  const trim = new MeshStandardMaterial({ color: 0x364852 });
  const badge = new MeshStandardMaterial({ color: 0xf47936 });
  const visor = new MeshStandardMaterial({ color: 0xe8b059, metalness: 0.42, roughness: 0.15 });
  const lamp = new MeshBasicMaterial({ color: 0xeefaff });
  const ball = new SphereGeometry(1, 16, 12), box = new BoxGeometry(), tube = new CylinderGeometry(1, 0.78, 1, 10);
  const plume = new ConeGeometry(1, 1, 8);
  function part(parent, shape, mat, x, y, z, sx, sy, sz) {
    const mesh = new Mesh(shape, mat);
    mesh.position.set(x,y,z); mesh.scale.set(sx,sy,sz); parent.add(mesh); return mesh;
  }
  part(torso, ball, shell, 0,.74,0,.32,.37,.24);
  part(torso, box, badge, 0,.81,.226,.21,.14,.04);
  head.position.y = 1.32;
  part(head, ball, shell, 0,0,0,.48,.43,.42);
  part(head, ball, visor, 0,.005,.205,.427,.326,.255);
  const lens = part(head, box, lamp, 0,.34,.25,.19,.075,.09);
  const light = new SpotLight(0xf3faff, 85, 32, .57, .42);
  head.add(light, light.target); light.position.copy(lens.position); light.target.position.set(0,-.8,5);
  part(torso, box, trim, 0,.78,-.30,.54,.64,.29);
  const arms = [], legs = [], jets = [];
  for (const side of [-1,1]) {
    const arm = new Group(), leg = new Group();
    arm.position.set(side*.32,.95,0); leg.position.set(side*.155,.49,0);
    torso.add(arm); root.add(leg); arms.push(arm); legs.push(leg);
    part(arm, ball, shell, side*.04,-.18,0,.107,.235,.115);
    part(arm, ball, trim, side*.05,-.38,.02,.091,.105,.095);
    part(leg, tube, shell, 0,-.18,0,.125,.37,.13);
    part(leg, box, trim, 0,-.42,.04,.24,.14,.34);
    part(torso, tube, trim, side*.2,.43,-.3,.085,.19,.085);
    const jet = part(torso, plume, lamp, side*.2,.19,-.3,.058,.32,.058);
    jet.rotation.z = Math.PI; jets.push(jet);
  }
  const localY = new Vector3(0,1,0), exhaust = new Vector3(), inverse = new Quaternion();
  const up = new Vector3(), forward = new Vector3(), right = new Vector3(), basis = new Matrix4();
  let phase = 0, swing = 0;
  return (snapshot, origin, delta, quality) => {
    const e = snapshot.eva;
    root.visible = Boolean(e);
    if (!e) return;
    up.copy(e.up); forward.copy(e.facing); right.crossVectors(up, forward).normalize();
    root.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, forward));
    root.position.subVectors(snapshot.position, origin).add(e.position).sub(snapshot.relative.position);
    if (e.body !== 'earth' && quality.atmosphereRim) root.position.addScaledVector(up,.08);
    if (e.firing) exhaust.copy(e.thrustDirection).negate().applyQuaternion(inverse.copy(root.quaternion).invert());
    phase += Math.min(6,e.speed) * delta * 3;
    swing += ((e.grounded ? Math.min(1,e.speed/3) : 0) - swing) * (1 - Math.exp(-12*delta));
    for (let i = 0; i < 2; i++) {
      const step = Math.sin(phase + i*Math.PI) * swing;
      legs[i].rotation.x = e.grounded ? step*.58 : -.28-i*.16;
      arms[i].rotation.x = e.grounded ? -step*.58 : -.42;
      arms[i].rotation.z = (i ? 1 : -1)*(e.grounded ? .09 : .38);
      jets[i].visible = e.firing > 0;
      if (e.firing) {
        const jet = jets[i], size = .25 + .09*Math.sin(snapshot.time*71);
        jet.scale.y = size;
        jet.quaternion.setFromUnitVectors(localY,exhaust);
        jet.position.set(i ? .2 : -.2,.34,-.3).addScaledVector(exhaust,size/2);
      }
    }
    torso.position.y = .025*Math.abs(Math.sin(phase))*swing;
    lens.visible = e.light;
    light.visible = e.light && quality.atmosphereRim !== false;
  };
}
