import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';

const continents = [
  [[-169,65],[-146,71],[-126,70],[-115,73],[-95,78],[-78,72],[-62,57],[-52,52],
    [-65,45],[-76,36],[-81,26],[-95,19],[-87,15],[-77,8],[-82,8],[-99,19],
    [-108,23],[-116,33],[-126,49],[-132,55],[-153,58]],
  [[-80,9],[-70,12],[-57,7],[-48,0],[-35,-7],[-43,-22],[-53,-32],[-65,-55],
    [-74,-50],[-73,-38],[-71,-18],[-81,-5]],
  [[-74,61],[-62,76],[-43,84],[-20,79],[-23,68],[-44,60]],
  [[-10,36],[-10,44],[-2,49],[7,55],[20,71],[35,71],[43,66],[59,70],[80,73],
    [106,77],[127,73],[152,71],[179,68],[179,59],[163,59],[153,51],[140,45],[125,39],
    [121,24],[110,19],[104,4],[96,6],[92,21],[85,22],[78,7],[71,20],[62,26],[56,25],
    [51,16],[44,13],[41,24],[34,30],[27,37],[17,36],[11,42],[5,44],[1,36]],
  [[-17,15],[-14,30],[-5,36],[11,37],[23,32],[33,31],[39,17],[51,10],
    [42,-5],[39,-17],[31,-29],[19,-35],[13,-27],[11,-16],[7,4],[-5,5],[-12,9]],
  [[113,-21],[123,-15],[132,-12],[141,-17],[145,-11],[152,-23],[154,-29],
    [146,-39],[137,-36],[130,-31],[115,-36]],
  [[95,5],[101,2],[107,-5],[115,-7],[125,-8],[137,-7],[148,-5],
    [151,-10],[142,-10],[129,-11],[112,-10],[103,-7]],
  [[137,35],[140,42],[146,44],[144,39],[141,33],[135,32]],
  [[43,-13],[50,-12],[49,-21],[45,-26],[43,-23]],
  [[167,-45],[174,-40],[176,-36],[179,-38],[173,-45]],
  [[-10,50],[-7,58],[-2,59],[1,52]],
  [[-83,22],[-75,22],[-73,19],[-81,19]],
];

function randomField(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7 + 17.4) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return (
    (randomField(ix, iy) * (1 - u) + randomField(ix + 1, iy) * u) * (1 - v) +
    (randomField(ix, iy + 1) * (1 - u) + randomField(ix + 1, iy + 1) * u) * v
  );
}

export function terrainTexture() {
  const width = 2048;
  const height = 1024;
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
    for (let x = 0; x < width; x++) {
      const longitude = x * 360 / width - 180;
      const broad = noise(x / 78, y / 68);
      const detail = noise(x / 17, y / 13);
      const grain = noise(x / 3, y / 3);
      const sx = Math.round(x + (detail - 0.5) * 11 + (grain - 0.5) * 3);
      const sy = Math.max(0, Math.min(height - 1, Math.round(y + (broad - 0.5) * 13)));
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
