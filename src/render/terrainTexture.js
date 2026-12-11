import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';
import { continents } from '../physics/coastlines.js';
import { createFallbackTexture } from './planetaryTextures.js';

function randomField(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7 + 17.4) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  return (
    (randomField(ix, iy) * (1 - u) + randomField(ix + 1, iy) * u) * (1 - v) +
    (randomField(ix, iy + 1) * (1 - u) + randomField(ix + 1, iy + 1) * u) * v
  );
}

export function terrainTexture(width = 2048) {
  if (typeof document === 'undefined') {
    return createFallbackTexture(18, 62, 108, 255, true);
  }
  const height = Math.max(1, Math.round(width / 2));
  const scaleX = 2048 / width;
  const scaleY = 1024 / height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = 'white';
  for (const coast of continents) {
    context.beginPath();
    for (const [longitude, latitude] of coast) {
      context.lineTo((longitude + 180) * width / 360, (90 - latitude) * height / 180);
    }
    context.closePath();
    context.fill();
  }
  const mask = context.getImageData(0, 0, width, height).data;
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const latitude = 90 - y * 180 / height;
    const ny = y * scaleY;
    for (let x = 0; x < width; x++) {
      const longitude = x * 360 / width - 180;
      const nx = x * scaleX;
      const broad = noise(nx / 78, ny / 68);
      const detail = noise((nx * 0.8 + ny * 0.6) / 17, (-nx * 0.6 + ny * 0.8) / 13);
      const grain = noise((nx * 0.6 - ny * 0.8) / 3, (nx * 0.8 + ny * 0.6) / 3);
      const sx = Math.round(x + ((detail - 0.5) * 11 + (grain - 0.5) * 3) / scaleX);
      const sy = Math.max(0, Math.min(height - 1, Math.round(y + ((broad - 0.5) * 13) / scaleY)));
      const land = mask[(sy * width + (sx + width) % width) * 4 + 3] > 100;
      const climate = Math.abs(latitude) + (broad - 0.5) * 16;
      const arid = latitude > 13 && latitude < 35 && longitude > -18 && longitude < 65;
      const ice = latitude < -69 + 7 * broad || latitude > 83 + 3 * detail || (land && climate > 72);
      const relief = broad * 0.54 + detail * 0.33 + grain * 0.13;
      let color;
      if (ice) color = [183 + relief * 59, 207 + relief * 39, 220 + relief * 31];
      else if (arid && land) color = [132 + 64 * relief, 103 + 54 * relief, 64 + 47 * relief];
      else if (land) color = [40 + 87 * relief, 66 + 81 * relief, 45 + 56 * relief];
      else color = [12 + 10 * relief, 45 + 25 * relief, 74 + 41 * relief];
      image.data.set([...color, 255], (y * width + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}
