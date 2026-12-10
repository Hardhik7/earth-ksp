const RAD = Math.PI / 180;

export const clamp01 = v => Math.max(0, Math.min(1, v));
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function createSpherePainter(px = 184, rSphere = 90) {
  const offscreen = document.createElement('canvas');
  offscreen.width = offscreen.height = px;
  const octx = offscreen.getContext('2d');
  const pixels = octx.createImageData(px, px);
  const half = px / 2;
  const normals = [];
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const u = (x - half + 0.5) / rSphere;
      const v = (half - y - 0.5) / rSphere;
      const r2 = u * u + v * v;
      if (r2 > 1.01) continue;
      const w = Math.sqrt(Math.max(0, 1 - r2));
      const key = Math.max(0, -0.24 * u + 0.38 * v + 0.89 * w);
      const rim = 0.68 + 0.32 * Math.pow(w, 0.36);
      normals.push([u, v, w, (0.58 + 0.42 * key) * rim, 20 * Math.pow(key, 14), (y * px + x) * 4]);
    }
  }
  return ([ux, uy, uz]) => {
    const data = pixels.data;
    for (const [x, y, z, light, spec, i] of normals) {
      const sky = clamp01(0.5 + (x * ux + y * uy + z * uz) * 58);
      data[i] = Math.min(255, (158 + (45 - 158) * sky) * light + spec);
      data[i + 1] = Math.min(255, (89 + (166 - 89) * sky) * light + spec);
      data[i + 2] = Math.min(255, (28 + (226 - 28) * sky) * light + spec);
      data[i + 3] = 255;
    }
    octx.putImageData(pixels, 0, 0);
    return offscreen;
  };
}

export function strokeWorldArc(ctx, pointFn, start, end, step, color, width) {
  ctx.beginPath();
  let prev = null;
  let started = false;
  for (let t = start; t <= end + 1e-6; t += step) {
    const p = pointFn(Math.min(t, end));
    if (p.z >= 0) {
      if (!started) {
        if (prev && prev.z < 0) {
          const f = -prev.z / (p.z - prev.z);
          ctx.moveTo(prev.x + (p.x - prev.x) * f, prev.y + (p.y - prev.y) * f);
        } else ctx.moveTo(p.x, p.y);
        started = true;
      } else ctx.lineTo(p.x, p.y);
    } else if (started && prev) {
      const f = prev.z / (prev.z - p.z);
      ctx.lineTo(prev.x + (p.x - prev.x) * f, prev.y + (p.y - prev.y) * f);
      started = false;
    }
    prev = p;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function drawRotatedLabel(ctx, text, x, y, angle, alpha, color, font) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillText(text, 0.7, 0.9);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export function drawMarker(ctx, vector, sign, basis, center, radius, maneuver = false) {
  const [right, top, forward] = basis;
  const len = Math.hypot(vector.x, vector.y, vector.z) || 1;
  const dir = { x: sign * vector.x / len, y: sign * vector.y / len, z: sign * vector.z / len };
  const x = dir.x * right.x + dir.y * right.y + dir.z * right.z;
  const y = dir.x * top.x + dir.y * top.y + dir.z * top.z;
  const z = dir.x * forward.x + dir.y * forward.y + dir.z * forward.z;
  const rear = z < 0;
  const hyp = Math.hypot(x, y);
  const scaleOut = rear ? 0.88 / (hyp || 1) : 1;
  const px = rear && hyp < 1e-5 ? center : center + x * radius * scaleOut;
  const py = rear && hyp < 1e-5 ? center + radius * 0.88 : center - y * radius * scaleOut;

  ctx.save();
  ctx.translate(px, py);
  if (rear) ctx.globalAlpha = 0.56;
  const trace = () => {
    ctx.beginPath();
    if (maneuver === 'target') {
      ctx.rect(-5,-5,10,10);
      if (sign < 0) { ctx.moveTo(-5,-5); ctx.lineTo(5,5); ctx.moveTo(-5,5); ctx.lineTo(5,-5); }
    } else if (maneuver) {
      ctx.moveTo(0, -9); ctx.lineTo(8.5, 0); ctx.lineTo(0, 9); ctx.lineTo(-8.5, 0); ctx.closePath();
      ctx.moveTo(1.5, 0); ctx.arc(0, 0, 1.5, 0, 2 * Math.PI);
    } else {
      ctx.arc(0, 0, 6.2, 0, 2 * Math.PI);
      for (let i = 0; i < 3; i++) {
        const a = i * 120 * RAD - Math.PI / 2 + (sign > 0 ? 0 : Math.PI);
        ctx.moveTo(6.2 * Math.cos(a), 6.2 * Math.sin(a));
        ctx.lineTo(11.2 * Math.cos(a), 11.2 * Math.sin(a));
      }
      if (sign < 0) {
        ctx.moveTo(-2.8, -2.8); ctx.lineTo(2.8, 2.8);
        ctx.moveTo(-2.8, 2.8); ctx.lineTo(2.8, -2.8);
      } else {
        ctx.moveTo(-1.5, 0); ctx.lineTo(1.5, 0);
      }
    }
  };
  trace();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
  ctx.lineWidth = maneuver ? 4.8 : 4.2;
  ctx.stroke();
  trace();
  ctx.strokeStyle = maneuver === 'target' ? '#ff74df' : maneuver ? '#40cbff' : '#b8ff38';
  ctx.lineWidth = maneuver ? 2.5 : 2.1;
  ctx.stroke();
  ctx.restore();
}

export function drawReticle(ctx, center) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(center - 25, center);
    ctx.lineTo(center - 8.5, center);
    ctx.lineTo(center, center + 7);
    ctx.lineTo(center + 8.5, center);
    ctx.lineTo(center + 25, center);
  };
  trace();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.lineWidth = 4.8;
  ctx.stroke();
  trace();
  ctx.strokeStyle = '#ffa01a';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(center, center, 2.3, 0, 2 * Math.PI);
  ctx.fillStyle = '#ffa01a';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.stroke();
  ctx.restore();
}
