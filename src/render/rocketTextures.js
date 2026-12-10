import { CanvasTexture, DoubleSide, FrontSide, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';

const recipes = {
  kerolox: ['#e5e5df', .22, .76], methalox: ['#aab5b7', .73, .5],
  srb: ['#ddd9c9', .34, .7], shield: ['#413631', .08, .94],
  pod: ['#dadfdc', .35, .55], collar: ['#38404a', .55, .64],
  bell: ['#58606a', .68, .55], foil: ['#dca34a', .76, .46],
};

function makeMap(kind, channel) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const color = channel === 'map';
  const bump = channel === 'bumpMap';
  function rect(x, y, w, h, ink, relief = 100, rough = 175) {
    const grey = bump ? relief : rough;
    ctx.fillStyle = color ? ink : 'rgb(' + [grey, grey, grey].join(',') + ')';
    ctx.fillRect(x, y, w, h);
  }
  rect(0, 0, 1024, 512, recipes[kind][0], 128, 228);
  let seed = 715;
  const rand = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  if (kind === 'methalox') {
    for (let y = 0; y < 512; y++) {
      const n = rand();
      rect(rand()*980,y,40+rand()*400,1,'rgba(50,65,70,' + n*.18 + ')',120+n*16,145+n*80);
    }
    for (const y of [45,52]) rect(0,y,1024,4,'#287e82');
  }
  if (['kerolox','methalox','srb','pod','shield'].includes(kind)) {
    const step = kind === 'shield' ? 32 : 96;
    for (let y = 0; y < 512; y += step) {
      rect(0,y,1024,2,'#747573',88);
      for (let x = (y/step%2)*step-2*step; x < 1024; x += 2*step) {
        rect(x,y,2,step,'#777c7c',85);
        if (kind !== 'shield') for (let i=6;i<2*step;i+=12) rect(x+i,y+3,2,2,'#969c9c',166);
      }
    }
  }
  if (kind === 'kerolox') {
    for(let x=0;x<1024;x+=256) rect(x,32,128,70,'#25292c');
    for(let i=0;i<1400;i++) rect(rand()*1024,512-55*rand()**2,2,rand()*12,'rgba(76,65,55,.09)');
  }
  if (kind === 'srb') for(const y of [84,374]) {
    rect(0,y,1024,16,'#d99a39');
    for(let i=0;i<16;i++) for(let x=-32;x<1024;x+=32) rect(x+i,y+i,15,1,'#292b2a');
  }
  if (kind === 'pod') for(let x=40;x<1024;x+=256) {
    rect(x,240,24,14,'#5d6160'); rect(x+3,243,7,8,'#21272b'); rect(x+14,243,7,8,'#21272b');
  }
  if (kind === 'bell' || kind === 'collar') {
    if(kind==='bell') rect(0,0,1024,90,'#695950');
    for(let x=0;x<1024;x+=8) rect(x,0,2,512,'rgba(10,17,23,.44)',75,140);
  }
  if(kind==='foil') for(let i=0;i<4200;i++) {
    ctx.save(); ctx.translate(rand()*1024,rand()*512); ctx.rotate(rand()*6);
    rect(0,0,rand()*40,2,rand()>.5?'#b47a32':'#ebc472',rand()*180+40,rand()*140+80); ctx.restore();
  }
  const texture = new CanvasTexture(canvas);
  if(color) texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

// One palette owns these canvas maps for the lifetime of the shared renderers.
export const rocketFinishes = Object.fromEntries(Object.entries(recipes).map(([kind,[color,metalness,roughness]]) => {
  const maps = {};
  if (typeof document !== 'undefined' && document.createElement) {
    for (const key of ['map','roughnessMap','bumpMap']) maps[key] = makeMap(kind,key);
  }
  return [kind,new MeshStandardMaterial({ color: maps.map ? 'white' : color, metalness, roughness,
    ...maps, bumpScale: .012, side: kind==='bell' ? DoubleSide : FrontSide })];
}));

