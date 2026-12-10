import { setAttribute } from './dom.js';
const SVG_NS = 'http://www.w3.org/2000/svg';
const CX = 140;
const CY = 126;
const DEG = Math.PI / 180;

const polar = (r, deg) => [CX + r * Math.cos(deg * DEG), CY + r * Math.sin(deg * DEG)];
const fmt = n => n.toFixed(2);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function el(tag, attrs = {}, text = '') {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}

function arcBand(rIn, rOut, startDeg, endDeg) {
  const sweep = endDeg > startDeg ? 1 : 0;
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const [x0, y0] = polar(rOut, startDeg);
  const [x1, y1] = polar(rOut, endDeg);
  const [x2, y2] = polar(rIn, endDeg);
  const [x3, y3] = polar(rIn, startDeg);
  return `M${fmt(x0)} ${fmt(y0)} A${rOut} ${rOut} 0 ${large} ${sweep} ${fmt(x1)} ${fmt(y1)} ` +
    `L${fmt(x2)} ${fmt(y2)} A${rIn} ${rIn} 0 ${large} ${1 - sweep} ${fmt(x3)} ${fmt(y3)} Z`;
}

function stackedLabel(parent, letters, radius, startDeg, endDeg, attrs = {}) {
  const count = Math.max(1, letters.length - 1);
  letters.forEach((ch, i) => {
    if (ch === ' ') return;
    const deg = startDeg + (endDeg - startDeg) * (i / count);
    const [x, y] = polar(radius, deg);
    parent.append(el('text', {
      x: fmt(x), y: fmt(y), 'text-anchor': 'middle', 'dominant-baseline': 'central',
      fill: '#eef4f7', 'font-size': '6.8', 'font-weight': '750', 'font-family': 'system-ui, sans-serif', ...attrs,
    }, ch));
  });
}

function addTicks(parent, values, mapDeg, rIn, majorTest, majorLen = 8, minorLen = 4.5) {
  for (const v of values) {
    const deg = mapDeg(v);
    const len = majorTest(v) ? majorLen : minorLen;
    const [x0, y0] = polar(rIn, deg);
    const [x1, y1] = polar(rIn + len, deg);
    parent.append(el('line', {
      x1: fmt(x0), y1: fmt(y0), x2: fmt(x1), y2: fmt(y1),
      stroke: majorTest(v) ? '#eef4f7' : '#a9b6be', 'stroke-width': majorTest(v) ? 1.35 : 0.85,
    }));
  }
}

function addRivet(parent, x, y) {
  parent.append(
    el('circle', { cx: x, cy: y, r: 3.1, fill: '#22282d', stroke: '#7a848c', 'stroke-width': 0.7 }),
    el('line', { x1: x - 1.6, y1: y - 1.2, x2: x + 1.6, y2: y + 1.2, stroke: '#101417', 'stroke-width': 0.9 }),
  );
}

export function createNavballBezel(svg) {
  const defs = el('defs');
  defs.innerHTML = `
    <linearGradient id="nb-metal" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#879199"/>
      <stop offset="28%" stop-color="#586168"/>
      <stop offset="70%" stop-color="#3c4349"/>
      <stop offset="100%" stop-color="#282d32"/>
    </linearGradient>
    <linearGradient id="nb-hood" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#7a848c"/>
      <stop offset="50%" stop-color="#4e565d"/>
      <stop offset="100%" stop-color="#30363b"/>
    </linearGradient>
    <radialGradient id="nb-well" cx="50%" cy="50%" r="50%">
      <stop offset="86%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="96%" stop-color="#000000" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.72"/>
    </radialGradient>
    <linearGradient id="nb-ptr" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#9ca6ae"/>
    </linearGradient>`;
  svg.replaceChildren(defs);

  // Outer metallic casing ring (with circular cutout via evenodd)
  const ring = `M ${CX} ${CY - 115} A 115 115 0 1 0 ${CX} ${CY + 115} A 115 115 0 1 0 ${CX} ${CY - 115} Z ` +
    `M ${CX} ${CY - 82} A 82 82 0 1 1 ${CX} ${CY + 82} A 82 82 0 1 1 ${CX} ${CY - 82} Z`;
  svg.append(
    el('circle', { cx: CX, cy: CY, r: 82, fill: 'url(#nb-well)' }),
    el('path', { d: ring, fill: 'url(#nb-metal)', 'fill-rule': 'evenodd', stroke: '#1d2227', 'stroke-width': 1.5 }),
    el('circle', { cx: CX, cy: CY, r: 113.5, fill: 'none', stroke: '#aab4bc55', 'stroke-width': 1 }),
    el('circle', { cx: CX, cy: CY, r: 85.5, fill: 'none', stroke: '#191f24', 'stroke-width': 2.2 }),
    el('circle', { cx: CX, cy: CY, r: 82.4, fill: 'none', stroke: '#9aa5ad75', 'stroke-width': 1 }),
  );

  // Left curved Throttle gauge (0% at 132 deg -> 100% at 228 deg)
  const throttleDeg = v => 132 + clamp(v, 0, 1) * 96;
  svg.append(
    el('path', { d: arcBand(89, 102, 130, 230), fill: '#171c20', stroke: '#727c84', 'stroke-width': 0.9 }),
    el('path', { d: arcBand(90, 101, 208.8, 228.5), fill: '#b82a24' }),
    el('path', { d: arcBand(89.5, 92.5, 208.8, 228.5), fill: '#e0423b' }),
  );
  addTicks(svg, [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], throttleDeg, 89.5, v => Math.round(v * 10) % 5 === 0);
  const [tx100, ty100] = polar(99, 214);
  const [tx0, ty0] = polar(99, 137);
  svg.append(
    el('text', { x: fmt(tx100), y: fmt(ty100), 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#ffffff', 'font-size': '7.0', 'font-weight': '750' }, '100'),
    el('text', { x: fmt(tx0), y: fmt(ty0), 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#eef4f7', 'font-size': '7.0', 'font-weight': '750' }, '0'),
  );
  stackedLabel(svg, [...'THROTTLE'], 108.8, 204, 154);

  // Right curved G-Force gauge (-5 G at +48 deg -> +15 G at -48 deg)
  const gDeg = g => 48 - ((clamp(g, -5, 15) + 5) / 20) * 96;
  svg.append(
    el('path', { d: arcBand(89, 102, -50, 50), fill: '#171c20', stroke: '#727c84', 'stroke-width': 0.9 }),
    el('path', { d: arcBand(90, 101, gDeg(15), gDeg(7)), fill: '#b82a24' }),
    el('path', { d: arcBand(89.5, 92.5, gDeg(15), gDeg(7)), fill: '#e0423b' }),
    el('path', { d: arcBand(90, 98.5, gDeg(4), gDeg(0)), fill: '#279e33' }),
    el('path', { d: arcBand(89.5, 92.5, gDeg(4), gDeg(0)), fill: '#4cd958' }),
  );
  addTicks(svg, [-5, -2.5, 0, 2.5, 5, 7.5, 10, 12.5, 15], gDeg, 89.5, v => v % 5 === 0);
  for (const [label, val, r, color] of [['+15', 13.8, 98.5, '#ffffff'], ['G', 5, 98.2, '#eef4f7'], ['0', 0.2, 98.5, '#b6ffbc'], ['-5', -4.2, 98.5, '#eef4f7']]) {
    const [gx, gy] = polar(r, gDeg(val));
    svg.append(el('text', { x: fmt(gx), y: fmt(gy), 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: color, 'font-size': '6.9', 'font-weight': '750' }, label));
  }
  stackedLabel(svg, [...'G FORCE'], 108.8, -25, 27);

  // Top metallic LCD hood + small collapse-style bezel lug
  svg.append(
    el('path', { d: 'M167 5 L171 0 L189 0 L193 5 Z', fill: '#4c545b', stroke: '#1d2227', 'stroke-width': 1 }),
    el('polygon', { points: '177,1.8 183,1.8 180,4.5', fill: '#15191d' }),
    el('rect', { x: 84, y: 4, width: 112, height: 34, rx: 6, fill: 'url(#nb-hood)', stroke: '#1d2227', 'stroke-width': 1.4 }),
    el('rect', { x: 88, y: 7.5, width: 104, height: 27, rx: 3.5, fill: '#141a15', stroke: '#6c767e', 'stroke-width': 0.9 }),
  );

  // Bottom HDG bezel collar + rivets
  svg.append(
    el('rect', { x: 92, y: 210, width: 96, height: 33, rx: 6, fill: 'url(#nb-hood)', stroke: '#1d2227', 'stroke-width': 1.4 }),
    el('rect', { x: 132, y: 215.5, width: 50, height: 22, rx: 3, fill: '#141a15', stroke: '#6c767e', 'stroke-width': 0.9 }),
  );
  addRivet(svg, 83, 224);
  addRivet(svg, 197, 224);
  addRivet(svg, 78, 30);
  addRivet(svg, 202, 30);

  // Moving pointers (placed above tracks)
  const throttlePtr = el('g', { id: 'nav-throttle-ptr', transform: `rotate(${throttleDeg(0) - 180} ${CX} ${CY})` });
  throttlePtr.append(
    el('polygon', { points: `${CX - 87},${CY} ${CX - 99},${CY - 4.8} ${CX - 99},${CY + 4.8}`, fill: 'url(#nb-ptr)', stroke: '#14191d', 'stroke-width': 1.1 }),
    el('circle', { cx: CX - 95, cy: CY, r: 1.4, fill: '#ffad42' }),
  );
  const gPtr = el('g', { id: 'nav-g-ptr', transform: `rotate(${gDeg(1)} ${CX} ${CY})` });
  gPtr.append(
    el('polygon', { points: `${CX + 87},${CY} ${CX + 99},${CY - 4.8} ${CX + 99},${CY + 4.8}`, fill: 'url(#nb-ptr)', stroke: '#14191d', 'stroke-width': 1.1 }),
    el('circle', { cx: CX + 95, cy: CY, r: 1.4, fill: '#4de058' }),
  );
  svg.append(throttlePtr, gPtr);

  return (throttle, gForce) => {
    setAttribute(throttlePtr, 'transform', `rotate(${(throttleDeg(throttle) - 180).toFixed(2)} ${CX} ${CY})`);
    setAttribute(gPtr, 'transform', `rotate(${gDeg(gForce).toFixed(2)} ${CX} ${CY})`);
  };
}
