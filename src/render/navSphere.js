import { BufferGeometry, CircleGeometry, DoubleSide, Group, LineBasicMaterial, LineLoop,
  Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { localFrame } from '../physics/earthFrame.js';
import { sasTargetVector, thrustAxis } from '../physics/attitude.js';
import { length, rotate, unit } from '../physics/vectors.js';
import { targetAngles, targetDirection } from '../physics/navSphereMath.js';
import { navSphereGestures } from './navSphereGestures.js';

const circle = Array.from({ length: 120 }, (_, i) => {
  const angle = i * Math.PI / 60;
  return new Vector3(Math.cos(angle), Math.sin(angle), 0);
});
const overlay = { depthTest: false, depthWrite: false, transparent: true, toneMapped: false };

export function createNavSphere(scene, camera, canvas, onAim, readout = () => {}) {
  const group = new Group();
  group.visible = false;
  group.renderOrder = 10000;
  scene.add(group);
  function ring(color) {
    const geometry = new BufferGeometry().setFromPoints(circle);
    const line = new LineLoop(geometry, new LineBasicMaterial({ ...overlay, color, opacity: 0.84 }));
    group.add(line);
    return line;
  }
  function marker(color, size, segments, order) {
    const mesh = new Mesh(new CircleGeometry(size, segments, Math.PI / 2),
      new MeshBasicMaterial({ ...overlay, side: DoubleSide, color }));
    mesh.renderOrder = order;
    group.add(mesh);
    return mesh;
  }
  const heading = ring(0xf59e0b), pitch = ring(0x60a5fa);
  const orange = marker(0xf59e0b, .094, 3, 2), blue = marker(0x60a5fa, .079, 3, 3);
  const nose = marker(0xffffff, .048, 3, 5);
  const pro = marker(0x54ef91, .06, 3, 4), retro = marker(0x54ef91, .035, 16, 4);
  const ticks = [-90,-45,0,45,90].map(() => marker(0x60a5fa, .018, 8, 1));
  const matrix = new Matrix4(), x = new Vector3(), y = new Vector3(), z = new Vector3();
  const billboardAxis = new Vector3(), inverseView = camera.quaternion.clone();
  let frame, velocity, angles = { headingRad: 0, pitchRad: 0 };
  function orient(line, a, b) {
    x.copy(a); y.copy(b);
    line.quaternion.setFromRotationMatrix(matrix.makeBasis(x, y, z.crossVectors(x, y)));
  }
  function position(mesh, dir) {
    mesh.position.copy(dir);
    mesh.quaternion.copy(camera.quaternion);
    billboardAxis.copy(dir).applyQuaternion(inverseView);
    mesh.rotateZ(Math.atan2(-billboardAxis.x, billboardAxis.y));
  }
  function placeTargets() {
    const horizontal = targetDirection(frame, angles.headingRad);
    orient(pitch, horizontal, frame.up);
    position(orange, horizontal);
    position(blue, targetDirection(frame, angles.headingRad, angles.pitchRad));
    ticks.forEach((tick, i) => position(tick, targetDirection(frame, angles.headingRad, (i - 2) * Math.PI / 4)));
    group.updateMatrixWorld(true);
  }
  function aim(next) {
    angles = next;
    placeTargets();
    onAim({ headingRad: angles.headingRad, pitchRad: angles.pitchRad });
    readout(next);
  }
  const gesture = navSphereGestures(canvas, camera, {
    group, circle, heading, pitch, orange, blue,
    state: () => ({ frame, velocity, angles }), aim, end: () => readout(null),
  });
  function hide() {
    group.visible = false;
    gesture.cancel();
  }
  function update(s, { mobile, hidden, map, builder, freeCamera, height = 0 }) {
    if (!mobile || hidden || map || builder || freeCamera || s.eva || s.dockingMode || s.crashed) return hide();
    group.visible = true;
    const dist = camera.position.length();
    group.scale.setScalar(Math.min(.33 * dist, Math.max(height * .55, .26 * dist)));
    inverseView.copy(camera.quaternion).invert();
    frame = localFrame(s.relative.position);
    const forward = rotate(thrustAxis, s.attitude);
    velocity = s.telemetry.referenceVelocity;
    if (s.sas && s.sasMode === 'navsphere' && s.navTarget) angles = s.navTarget;
    else {
      const locked = s.sas && sasTargetVector({ ...s, ...s.relative });
      angles = targetAngles(frame, locked && length(locked) > 1e-8 ? locked : forward, angles.headingRad);
    }
    orient(heading, frame.north, frame.east);
    position(nose, forward);
    pro.visible = retro.visible = length(velocity) > 1e-8;
    if (pro.visible) {
      position(pro, unit(velocity));
      position(retro, z.copy(pro.position).negate());
    }
    placeTargets();
  }
  return {
    group, update, hide, get dragging() { return gesture.active(); },
    dispose() {
      hide(); gesture.dispose(); group.removeFromParent();
      for (const object of group.children) { object.geometry.dispose(); object.material.dispose(); }
      group.clear();
    },
  };
}
