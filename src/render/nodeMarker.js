import { CanvasTexture, Sprite, SpriteMaterial } from 'three';

export function createNodeMarker(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
  glow.addColorStop(0, '#81caff');
  glow.addColorStop(0.48, '#328dff88');
  glow.addColorStop(1, '#157aff00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  ctx.translate(32, 32);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = '#dcf5ff';
  ctx.lineWidth = 3;
  ctx.strokeRect(-9, -9, 18, 18);
  const marker = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas),
    sizeAttenuation: false, depthTest: false, depthWrite: false }));
  marker.renderOrder = 4.2;
  scene.add(marker);
  return (node, origin, scale) => {
    marker.visible = Boolean(node);
    if (!node) return;
    const p = node.position;
    marker.position.set(p.x - origin.x, p.y - origin.y, p.z - origin.z);
    marker.scale.setScalar(scale);
  };
}
