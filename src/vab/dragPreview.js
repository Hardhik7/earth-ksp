import { AmbientLight, Box3, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { placementGhost } from './overlays.js';

// The hangar canvas clips at its frame. Continue the same geometry over the palette.
export function outsidePreview() {
  let renderer, ghost;
  const scene = new Scene(), camera = new PerspectiveCamera(36, 1, 0.05, 2000);
  const center = new Vector3(), bounds = new Box3(), direction = new Vector3();
  const origin = new Vector3();
  scene.add(new AmbientLight(0xffffff, 1.4));
  return {
    hide() { if (renderer) renderer.domElement.hidden = true; },
    clear() { this.hide(); ghost?.dispose(); ghost = null; },
    show(placement, options, event, hangarCamera) {
      if (!renderer) {
        renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, alpha: true });
        renderer.setSize(120, 120);
        renderer.domElement.className = 'vab-drag-preview';
        document.body.append(renderer.domElement);
      }
      ghost ??= placementGhost(scene);
      const parts = placement.radial ? placement.radialPreview(null, options) : placement.stackParts;
      ghost.show(parts, placement.id + '/' + options.symmetry, origin, false);
      bounds.setFromObject(scene);
      bounds.getCenter(center);
      const distance = Math.max(1, bounds.getSize(direction).length()) * 1.8;
      hangarCamera.getWorldDirection(direction);
      camera.position.copy(center).addScaledVector(direction, -distance);
      camera.lookAt(center);
      const canvas = renderer.domElement;
      canvas.hidden = false;
      canvas.style.left = event.clientX + 'px';
      canvas.style.top = event.clientY + 'px';
      renderer.render(scene, camera);
    },
  };
}
