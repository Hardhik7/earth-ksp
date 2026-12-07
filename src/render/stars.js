import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Points, PointsMaterial } from 'three';
import { vec } from '../physics/vectors.js';
import { placeRelative } from './floatingOrigin.js';

export function createStars(scene) {
  let seed = 9137;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.27, '#fff9');
  glow.addColorStop(1, '#fff0');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 32, 32);
  const material = new PointsMaterial({
    map: new CanvasTexture(canvas), size: 3, sizeAttenuation: false, transparent: true, depthWrite: false,
    vertexColors: true,
  });
  const positions = [];
  const colors = [];
  for (let i = 0; i < 4200; i++) {
    const y = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const radius = 95_000_000;
    const side = radius * Math.sqrt(1 - y * y);
    positions.push(side * Math.cos(angle), radius * y, side * Math.sin(angle));
    const value = random() ** 2 * 0.76 + 0.24;
    colors.push(value * (0.78 + random() * 0.22), value * 0.91, value);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const stars = new Points(geometry, material);
  const anchor = vec();
  scene.add(stars);
  return (origin, darkness) => {
    placeRelative(stars, anchor, origin);
    stars.visible = darkness > 0.015;
    material.opacity = darkness;
  };
}
