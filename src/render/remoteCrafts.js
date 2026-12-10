import { BufferAttribute, BufferGeometry, ConeGeometry, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial } from 'three';
import { moonAt } from '../physics/bodies.js';
import { orbitalElements } from '../physics/orbit.js';
import { length, sub, vec } from '../physics/vectors.js';
import { partMeshes } from './partMeshes.js';
import { placeRelative } from './floatingOrigin.js';
import { createMapArc } from './mapArc.js';

import { stationMesh } from './stationMesh.js';
function createView(scene, layer, peer) {
  const root = new Group();
  const ship = peer.station ? stationMesh() : partMeshes(peer.parts, vec());
  root.add(ship);
  scene.add(root);
  const flameMaterial = new MeshBasicMaterial({color:0x82c5ff, transparent:true, opacity:0.65, depthWrite:false});
  const flames = new Map();
  for (const p of peer.parts.filter(p => p.type === 'engine' || p.type === 'srb')) {
    const glow = new Mesh(new ConeGeometry(p.diameter * 0.35, p.height, 10), flameMaterial);
    glow.rotation.z = Math.PI;
    glow.position.set(p.x, p.y - p.height, p.z);
    ship.add(glow);
    flames.set(p.key, glow);
  }
  const hue = Array.from(peer.peerId).reduce((h,c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  const color = 'hsl(' + hue + ',75%,72%)';
  const label = layer.ownerDocument.createElement('span');
  label.className = 'mp-tag';
  label.style.color = color;
  layer.append(label);
  let lastX, lastY;
  const geometry = new BufferGeometry();
  const points = new BufferAttribute(new Float32Array(129 * 3), 3);
  geometry.setAttribute('position', points);
  const line = new Line(geometry, new LineBasicMaterial({color, transparent:true, opacity:0.75, depthTest:true, depthWrite:false}));
  line.frustumCulled = false;
  scene.add(line);
  const sample = {position:vec()};
  const earthCenter = {position:vec(), velocity:vec()};
  function drawPath(p, origin, time) {
    const center = p.soi === 'moon' ? moonAt(time) : earthCenter;
    const state = {dominantBody:p.soi, position:sub(p.position, center.position), velocity:sub(p.velocity, center.velocity)};
    const orbit = orbitalElements(state);
    const arc = orbit && createMapArc(state, orbit, Math.max(1e9, length(state.position)*1.16), center.position);
    if (!arc) { line.visible = false; return; }
    for (let i = 0; i < points.count; i++) {
      const {position} = arc.sample(i / (points.count-1), sample);
      points.setXYZ(i, position.x - origin.x, position.y - origin.y, position.z - origin.z);
    }
    points.needsUpdate = true;
  }
  return {
    revision:peer.craftRevision,
    draw(p, s, origin, map, project, photo) {
      placeRelative(root, p.position, origin);
      root.visible = !map && (!p.station || Math.hypot(p.position.x-origin.x,p.position.y-origin.y,p.position.z-origin.z) < 50000);
      root.quaternion.set(p.attitude.x, p.attitude.y, p.attitude.z, p.attitude.w).normalize();
      ship.position.y = -p.comY;
      for (const hinge of ship.userData.legs) hinge.rotation.z = p.legsDeployed ? Math.acos(0.8) : 2.95;
      for (const [key, glow] of flames) glow.visible = p.activeEngines.includes(key);
      line.visible = map && !p.landed;
      if (line.visible) drawPath(p, origin, s.time);
      const pin = !photo && project(p.position, origin);
      if (label.hidden !== !pin) label.hidden = !pin;
      if (pin) {
        label.classList.toggle('map', map);
        const x = pin.x.toFixed(3), y = pin.y.toFixed(3);
        if (x !== lastX) { label.style.left = x + '%'; lastX = x; }
        if (y !== lastY) { label.style.top = y + '%'; lastY = y; }
        const range = Math.hypot(p.position.x - s.position.x, p.position.y - s.position.y, p.position.z - s.position.z);
        const text = p.callsign + ' • ' + (range < 1000 ? range.toFixed(1)+' m' : (range/1000).toFixed(1)+' km');
        if (label.textContent !== text) label.textContent = text;
      }
    },
    dispose() {
      ship.userData.dispose?.();
      ship.traverse(m => m.geometry?.dispose());
      root.removeFromParent();
      line.removeFromParent();
      geometry.dispose();
      line.material.dispose();
      flameMaterial.dispose();
      label.remove();
    },
  };
}

export function createRemoteCrafts(scene, layer) {
  const views = new Map();
  const visible = new Set();
  return (peers, s, origin, map, project, photo) => {
    visible.clear();
    for (const p of peers) {
      if (!p.synced || !p.parts || p.crashed) continue;
      visible.add(p.peerId);
      let view = views.get(p.peerId);
      if (view?.revision !== p.craftRevision) {
        view?.dispose();
        view = createView(scene, layer, p);
        views.set(p.peerId, view);
      }
      view.draw(p, s, origin, map, project, photo);
    }
    for (const [id, view] of views) if (!visible.has(id)) { view.dispose(); views.delete(id); }
  };
}
