import { setProperty } from './dom.js';
import { graphics } from '../render/graphicsSettings.js';
import { thrustAxis } from '../physics/attitude.js';
import { localFrame } from '../physics/earthFrame.js';
import { add, dot, length, rotate, scale, sub, vec } from '../physics/vectors.js';
import { createNavballBezel } from './navballBezel.js';
import { createSpherePainter, drawMarker, drawReticle, drawRotatedLabel, smoothstep, strokeWorldArc } from './navballCanvas.js';

const SIZE = 200;
const CENTER = SIZE / 2;
const RADIUS = 97;
const RAD = Math.PI / 180;
const SECTORS = [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5];
const MAJOR_PITCHES = [-75, -60, -45, -30, -20, -10, 10, 20, 30, 45, 60, 75];
const MINOR_PITCHES = [-67.5, -52.5, -37.5, -25, -15, -5, 5, 15, 25, 37.5, 52.5, 67.5];
const HEADINGS = [[0, 'N'], [45, '45'], [90, '90'], [135, '135'], [180, '180'], [225, '225'], [270, '270'], [315, '315']];

export function createNavball(canvas) {
  let dpr = graphics.pixelRatio;
  canvas.width = canvas.height = Math.round(SIZE * dpr);
  const ctx = canvas.getContext('2d');
  const paintSphere = createSpherePainter();
  const bezelSvg = document.getElementById('navball-bezel');
  const updateBezel = bezelSvg ? createNavballBezel(bezelSvg) : null;
  const headingOutput = document.getElementById('heading');
  const speedOutput = document.getElementById('nav-speed');
  const modeOutput = document.getElementById('nav-mode');
  const refTag = document.getElementById('nav-ref-tag');
  const readoutBtn = document.getElementById('nav-readout');

  return snapshot => {
    if (dpr !== graphics.pixelRatio) {
      dpr = graphics.pixelRatio;
      canvas.width = canvas.height = Math.round(SIZE * dpr);
    }
    const { up, north, east } = localFrame(snapshot.relative.position);
    const right = rotate(vec(1, 0, 0), snapshot.attitude);
    const top = rotate(vec(0, 0, 1), snapshot.attitude);
    const forward = rotate(thrustAxis, snapshot.attitude);
    const aim = Math.abs(dot(up, forward)) < 0.999999 ? forward : top;
    const heading = (Math.atan2(dot(aim, east), dot(aim, north)) / RAD + 360) % 360;
    const { velocityMode, gForce = 0 } = snapshot.telemetry;

    const referenceVelocity = snapshot.telemetry.referenceVelocity;
    setProperty(headingOutput, 'textContent', `${String(Math.round(heading) % 360).padStart(3, '0')}°`);
    setProperty(speedOutput, 'textContent', `${length(referenceVelocity).toFixed(1)} m/s`);
    const target = velocityMode === 'target' && snapshot.target;
    if (target) {
      const range = snapshot.targetRelative.distance;
      setProperty(modeOutput, 'textContent', 'TARGET · ' + (range < 1000 ? range.toFixed(1) + ' m' : (range / 1000).toFixed(1) + ' km'));
    } else setProperty(modeOutput, 'textContent', velocityMode === 'surface' ? 'Surface' : 'Orbit');
    if (refTag) setProperty(refTag, 'hidden', !!target || snapshot.velocityMode !== 'auto');
    if (readoutBtn) {
      setProperty(readoutBtn, 'title', target ? 'Target relative velocity · ' + target.callsign : snapshot.velocityMode === 'auto'
        ? 'Velocity: Auto (Surface <= 40 km, Orbit > 40 km) — click to cycle'
        : `Velocity: ${modeOutput.textContent} (locked) — click to cycle`);
    }
    updateBezel?.(snapshot.throttle, gForce);

    const point = (pitchRad, azRad) => {
      const horiz = add(scale(north, Math.cos(azRad)), scale(east, Math.sin(azRad)));
      const world = add(scale(up, Math.sin(pitchRad)), scale(horiz, Math.cos(pitchRad)));
      return { x: CENTER + RADIUS * dot(world, right), y: CENTER - RADIUS * dot(world, top), z: dot(world, forward) };
    };
    const tangent = (pitchRad, azRad) => {
      const a = point(pitchRad, azRad - 0.04);
      const b = point(pitchRad, azRad + 0.04);
      return Math.atan2(b.y - a.y, b.x - a.x);
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(CENTER, CENTER, RADIUS, 0, 2 * Math.PI);
    ctx.clip();

    const sphereImg = paintSphere([dot(up, right), dot(up, top), dot(up, forward)]);
    ctx.drawImage(sphereImg, CENTER - RADIUS, CENTER - RADIUS, RADIUS * 2, RADIUS * 2);

    for (const pitch of [-60, -30, 30, 60]) strokeWorldArc(ctx, az => point(pitch * RAD, az * RAD), 0, 360, 4, 'rgba(255,255,255,0.22)', 0.8);
    for (const az of [45, 90, 135, 180, 225, 270, 315]) strokeWorldArc(ctx, p => point(p * RAD, az * RAD), -85, 85, 4, 'rgba(255,255,255,0.34)', 0.9);
    strokeWorldArc(ctx, p => point(p * RAD, 0), -89, 89, 3, '#f49b1a', 3.0);
    strokeWorldArc(ctx, az => point(0, az * RAD), 0, 360, 3, '#ffffff', 2.4);
    for (let az = 0; az < 360; az += 15) {
      if (az % 45 !== 0) strokeWorldArc(ctx, p => point(p * RAD, az * RAD), -2.4, 2.4, 2.4, 'rgba(255,255,255,0.8)', 1.2);
    }

    for (const [az, label] of HEADINGS) {
      const p = point(6.2 * RAD, az * RAD);
      if (p.z > 0.14) {
        drawRotatedLabel(ctx, label, p.x, p.y, tangent(6.2 * RAD, az * RAD), smoothstep(0.14, 0.34, p.z), az === 0 ? '#ffe5a8' : '#ffffff', '700 13px system-ui');
      }
    }
    for (const northPitch of [-52, 52]) {
      const p = point(northPitch * RAD, 0);
      if (p.z > 0.28) {
        drawRotatedLabel(ctx, 'N', p.x, p.y, tangent(northPitch * RAD, 0), smoothstep(0.28, 0.48, p.z), '#ffe5a8', '700 11px system-ui');
      }
    }

    for (const [idx, sectorAz] of SECTORS.entries()) {
      for (const pitch of MINOR_PITCHES) {
        const span = 3.0 / Math.max(0.3, Math.cos(pitch * RAD));
        const tickAz = sectorAz - 7.5;
        strokeWorldArc(ctx, az => point(pitch * RAD, az * RAD), tickAz - span, tickAz + span, span, 'rgba(255,255,255,0.72)', 1.1);
      }
      for (const pitch of MAJOR_PITCHES) {
        const cosP = Math.max(0.26, Math.cos(pitch * RAD));
        const tickAz = sectorAz - 7.5;
        const span = Math.min(15, 5.6 / cosP);
        strokeWorldArc(ctx, az => point(pitch * RAD, az * RAD), tickAz - span, tickAz + span, span, 'rgba(255,255,255,0.95)', 1.65);
        if (Math.abs(pitch) >= 60 && idx % 2 === 1) continue;
        const labelAz = sectorAz + Math.min(13, 7.2 / cosP);
        const p = point(pitch * RAD, labelAz * RAD);
        if (p.z > 0.20) {
          drawRotatedLabel(ctx, String(pitch), p.x, p.y, tangent(pitch * RAD, labelAz * RAD), smoothstep(0.20, 0.40, p.z), '#ffffff', '700 10.5px system-ui');
        }
      }
    }

    for (const pole of [89.99, -89.99]) {
      const p = point(pole * RAD, 0);
      if (p.z > 0.25) {
        ctx.save();
        ctx.globalAlpha = smoothstep(0.25, 0.5, p.z);
        ctx.strokeStyle = pole > 0 ? '#ffffffcc' : '#ffcf99cc';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x - 4, p.y); ctx.lineTo(p.x + 4, p.y);
        ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x, p.y + 4);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (length(referenceVelocity) > 0.1) {
      drawMarker(ctx, referenceVelocity, -1, [right, top, forward], CENTER, RADIUS);
      drawMarker(ctx, referenceVelocity, 1, [right, top, forward], CENTER, RADIUS);
    }
    if (snapshot.targetRelative?.distance > 0.001) {
      for (const sign of [-1, 1]) drawMarker(ctx, snapshot.targetRelative.position, sign,
        [right, top, forward], CENTER, RADIUS, 'target');
    }
    if (snapshot.burn?.remaining > 1e-8) drawMarker(ctx, snapshot.maneuver.remaining, 1, [right, top, forward], CENTER, RADIUS, true);
    drawReticle(ctx, CENTER);

    const gloss = ctx.createRadialGradient(CENTER - 26, CENTER - 28, 12, CENTER, CENTER, RADIUS);
    gloss.addColorStop(0, 'rgba(255,255,255,0.10)');
    gloss.addColorStop(0.55, 'rgba(255,255,255,0)');
    gloss.addColorStop(0.88, 'rgba(0,0,0,0.18)');
    gloss.addColorStop(1, 'rgba(0,0,0,0.52)');
    ctx.fillStyle = gloss;
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.restore();
  };
}
