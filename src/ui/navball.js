import { thrustAxis } from '../physics/attitude.js';
import { localFrame } from '../physics/earthFrame.js';
import { add, dot, length, rotate, scale, unit, vec } from '../physics/vectors.js';

const diameter = 192;
const radius = 92;
const center = diameter / 2;
const rad = Math.PI / 180;

function spherePixels(context) {
  const pixels = context.createImageData(diameter, diameter);
  const normals = [];
  for (let y = 0; y < diameter; y++) {
    for (let x = 0; x < diameter; x++) {
      const u = (x - center + 0.5) / radius;
      const v = (center - y - 0.5) / radius;
      if (u * u + v * v > 1) continue;
      const w = Math.sqrt(1 - u * u - v * v);
      const light = 0.69 + 0.29 * Math.max(0, -0.25 * u + 0.42 * v + 0.86 * w);
      normals.push([u, v, w, light, (y * diameter + x) * 4]);
    }
  }
  return ([u, v, w]) => {
    const data = pixels.data;
    for (const [x, y, z, light, i] of normals) {
      const height = x * u + y * v + z * w;
      const sky = height >= 0;
      const horizon = Math.max(0, 1 - Math.abs(height) * 10) * 29;
      data[i] = (sky ? 39 : 156) * light + horizon;
      data[i + 1] = (sky ? 118 : 102) * light + horizon;
      data[i + 2] = (sky ? 180 : 59) * light + horizon;
      data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
  };
}

export function createNavball(canvas) {
  canvas.width = canvas.height = diameter;
  const ctx = canvas.getContext('2d');
  const paintSphere = spherePixels(ctx);
  const headingOutput = document.getElementById('heading');
  const speedOutput = document.getElementById('nav-speed');
  const modeOutput = document.getElementById('nav-mode');

  function textAt(label, x, y, color) {
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }

  function marker(vector, sign, basis, maneuver = false) {
    const [right, top, forward] = basis;
    const direction = scale(unit(vector), sign);
    const x = dot(direction, right);
    const y = dot(direction, top);
    const rear = dot(direction, forward) < 0;
    const factor = rear ? 0.88 / (Math.hypot(x, y) || 1) : 1;
    const px = rear && Math.hypot(x, y) < 1e-5 ? center : center + x * radius * factor;
    const py = rear && Math.hypot(x, y) < 1e-5 ? center + radius * 0.88 : center - y * radius * factor;
    ctx.save();
    ctx.translate(px, py);
    if (rear) ctx.globalAlpha = 0.62;
    ctx.strokeStyle = maneuver ? '#7bddff' : '#dafa80';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    if (maneuver) {
      ctx.lineWidth = 2.6;
      ctx.moveTo(0, -9);
      ctx.lineTo(8, 0);
      ctx.lineTo(0, 9);
      ctx.lineTo(-8, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      return;
    }
    ctx.arc(0, 0, 7, 0, 2 * Math.PI);
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3 - Math.PI / 2 + (sign > 0 ? 0 : Math.PI);
      ctx.moveTo(7 * Math.cos(a), 7 * Math.sin(a));
      ctx.lineTo(12 * Math.cos(a), 12 * Math.sin(a));
    }
    if (sign < 0) {
      ctx.moveTo(-3, -3); ctx.lineTo(3, 3);
      ctx.moveTo(-3, 3); ctx.lineTo(3, -3);
    } else {
      ctx.moveTo(-2, 0); ctx.lineTo(2, 0);
    }
    ctx.stroke();
    ctx.restore();
  }

  return snapshot => {
    const { up, north, east } = localFrame(snapshot.position);
    const right = rotate(vec(1, 0, 0), snapshot.attitude);
    const top = rotate(vec(0, 0, 1), snapshot.attitude);
    const forward = rotate(thrustAxis, snapshot.attitude);
    const aim = Math.abs(dot(up, forward)) < 0.999999 ? forward : top;
    const heading = (Math.atan2(dot(aim, east), dot(aim, north)) / rad + 360) % 360;
    const { referenceVelocity, velocityMode } = snapshot.telemetry;
    headingOutput.textContent = `${String(Math.round(heading) % 360).padStart(3, '0')}°`;
    speedOutput.textContent = `${Math.round(length(referenceVelocity))} m/s`;
    modeOutput.textContent = velocityMode === 'surface' ? 'Surface' : 'Orbit';

    paintSphere([dot(up, right), dot(up, top), dot(up, forward)]);
    const point = (pitch, azimuth) => {
      const horizontal = add(scale(north, Math.cos(azimuth)), scale(east, Math.sin(azimuth)));
      const world = add(scale(up, Math.sin(pitch)), scale(horizontal, Math.cos(pitch)));
      return { x: center + radius * dot(world, right), y: center - radius * dot(world, top), z: dot(world, forward) };
    };
    ctx.font = '650 10px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let pitch = -75; pitch <= 75; pitch += 15) {
      ctx.beginPath();
      let visible = false;
      for (let az = 0; az <= 360; az += 3) {
        const p = point(pitch * rad, az * rad);
        if (p.z >= 0) {
          if (visible) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
        }
        visible = p.z >= 0;
      }
      ctx.strokeStyle = pitch === 0 ? '#fff6da' : '#f6ffff80';
      ctx.lineWidth = pitch === 0 ? 1.7 : 0.8;
      ctx.stroke();
      if (pitch === 0) for (const az of [0, 90, 180, 270]) {
        const p = point(pitch * rad, az * rad);
        if (p.z > 0.23) textAt(['N', 'E', 'S', 'W'][az / 90], p.x, p.y - 6, '#fff');
      }
      if (pitch !== 0) {
        const label = point(pitch * rad, (heading - 16) * rad);
        if (label.z > 0.35 && Math.hypot(label.x - center, label.y - center) > 17) {
          textAt(String(pitch), label.x, label.y - 5, '#fff');
        }
      }
    }
    ctx.beginPath();
    ctx.arc(center, center, radius - 1, 0, 2 * Math.PI);
    ctx.strokeStyle = '#c6d5d8b0';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (length(referenceVelocity) > 0.1) {
      marker(referenceVelocity, -1, [right, top, forward]);
      marker(referenceVelocity, 1, [right, top, forward]);
    }
    if (snapshot.burn?.remaining > 1e-8) marker(snapshot.maneuver.remaining, 1, [right, top, forward], true);
    ctx.strokeStyle = '#ffd185';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(center - 24, center); ctx.lineTo(center - 9, center); ctx.lineTo(center - 5, center + 4);
    ctx.moveTo(center + 24, center); ctx.lineTo(center + 9, center); ctx.lineTo(center + 5, center + 4);
    ctx.arc(center, center, 2, 0, 2 * Math.PI);
    ctx.stroke();
  };
}
