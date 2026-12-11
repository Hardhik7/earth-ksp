import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { createFallbackTexture } from './planetaryTextures.js';

// RGB endpoints for dark belts and bright cloud zones.
const belts = {
  jupiter: [[156, 93, 63], [244, 224, 187]],
  saturn: [[195, 156, 105], [241, 220, 169]],
  uranus: [[139, 205, 206], [174, 228, 222]],
  neptune: [[37, 67, 153], [74, 127, 203]],
};

export function giantTexture(id, width) {
  const [dark, light] = belts[id];
  if (typeof document === 'undefined') return createFallbackTexture(...light, 255, true);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    const lat = Math.PI * (0.5 - (y + 0.5) / canvas.height);
    for (let x = 0; x < width; x++) {
      const lon = 2 * Math.PI * x / width;
      const curl = Math.sin(4 * lon + 9 * lat + Math.sin(7 * lon - 13 * lat));
      const flow = lat + (id === 'jupiter' ? 0.023 : 0.008) * curl;
      let zone = 0.52 + 0.29 * Math.cos(21 * flow) + 0.13 * Math.sin(46 * flow) + 0.06 * Math.cos(93 * flow);
      if (id === 'uranus') zone = 0.5 + 0.3 * Math.cos(lat) + 0.13 * zone;
      const oval = ((lon - 3.8) / 0.23) ** 2 + ((lat + 0.38) / 0.085) ** 2;
      const spot = id === 'jupiter' ? Math.exp(-oval * oval) : 0;
      const streak = id === 'neptune' ? Math.max(0, Math.sin(58 * flow + curl) - 0.84) *
        Math.max(0, Math.cos(lon * 3 + lat * 14)) : 0;
      const i = 4 * (y * width + x);
      for (let c = 0; c < 3; c++) {
        const band = dark[c] + zone * (light[c] - dark[c]);
        pixels.data[i + c] = band + spot * ([186, 97, 69][c] - band) + streak * 240;
      }
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  return map;
}
