import {
  BufferGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial,
  SphereGeometry, Vector3,
} from 'three';
import { surfaceVelocity } from '../physics/earthFrame.js';
import { canopyArea, packStageIndex } from '../physics/recovery.js';

export function createCanopy() {
  const group = new Group();
  const fabric = new Group();
  const colors = [0xe55a28, 0xffe9bf].map(color => new MeshStandardMaterial({ color, side: DoubleSide }));
  const linePoints = [];
  const panels = 16;
  for (let i = 0; i < panels; i++) {
    const angle = 2 * Math.PI * i / panels;
    const geometry = new SphereGeometry(1, 4, 10, angle, 2 * Math.PI / panels, 0, Math.PI / 2);
    const panel = new Mesh(geometry, colors[i % 2]);
    panel.position.y = 1.5;
    panel.scale.y = 0.52;
    panel.renderOrder = 4;
    fabric.add(panel);
    linePoints.push(new Vector3(), new Vector3(-Math.cos(angle), 1.5, Math.sin(angle)));
  }
  const lines = new LineSegments(new BufferGeometry().setFromPoints(linePoints), new LineBasicMaterial({ color: 0xe7dfc7 }));
  lines.renderOrder = 5;
  fabric.add(lines);
  group.add(fabric);
  group.visible = false;
  const up = new Vector3(0, 1, 0);
  const direction = new Vector3();
  return {
    group,
    update(state) {
      group.visible = Boolean(state.chute?.inflation > 0 && !state.mission?.result);
      if (!group.visible) return;
      const index = packStageIndex(state);
      const stage = state.vehicle[index];
      const mount = stage.nodes.find(p => p.type === 'chutes');
      const height = mount.y + mount.height / 2 - state.vehicle[state.activeStage].base - state.comY;
      const air = surfaceVelocity(state.relative ?? state);
      direction.set(-air.x, -air.y, -air.z).normalize();
      group.quaternion.setFromUnitVectors(up, direction);
      group.position.copy(up).applyQuaternion(state.attitude).multiplyScalar(height);
      const radius = Math.sqrt(canopyArea(stage, state.chute) / (1.5 * Math.PI));
      fabric.scale.setScalar(radius);
      fabric.rotation.z = 0.045 * Math.sin(1.3 * state.time);
      fabric.rotation.x = 0.03 * Math.sin(0.91 * state.time);
    },
    dispose() {
      group.removeFromParent();
      fabric.traverse(object => object.geometry?.dispose());
      colors.forEach(material => material.dispose());
      lines.material.dispose();
    },
  };
}
