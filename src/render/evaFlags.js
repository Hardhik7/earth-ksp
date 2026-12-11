import { BoxGeometry, CanvasTexture, CylinderGeometry, DataTexture, DoubleSide, Group, Mesh,
  MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';
import { spinRate } from '../physics/bodies.js';
import { rotateEarth } from '../physics/earthFrame.js';
import { surfaceRadius } from '../physics/eva.js';
import { add, length, scale, sub } from '../physics/vectors.js';

function emblem() {
  const canvas = globalThis.document?.createElement('canvas'), ctx = canvas?.getContext('2d');
  if (!ctx) {
    const tex = new DataTexture(new Uint8Array([32,126,153,255]),1,1);
    tex.needsUpdate = true; return tex;
  }
  canvas.width = 256; canvas.height = 152;
  ctx.fillStyle = '#16465d'; ctx.fillRect(0,0,256,152);
  ctx.fillStyle = '#ed804c'; ctx.fillRect(0,116,256,11);
  ctx.strokeStyle = '#bce7df'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(126,71,63,22,-.48,0,2*Math.PI); ctx.stroke();
  ctx.fillStyle = '#faf3d6'; ctx.beginPath(); ctx.arc(126,71,25,0,2*Math.PI); ctx.fill();
  ctx.beginPath(); ctx.arc(181,40,8,0,2*Math.PI); ctx.fill();
  const tex = new CanvasTexture(canvas); tex.colorSpace = SRGBColorSpace; return tex;
}

function mount(scene, site) {
  const group = new Group();
  const metal = new MeshStandardMaterial({ color: 0xb1bcc1, metalness: .52, roughness: .38 });
  const pole = new Mesh(new CylinderGeometry(.023,.03,2.1,8),metal);
  const bar = new Mesh(new BoxGeometry(1.23,.035,.035),metal);
  const tex = emblem(), fabric = new MeshStandardMaterial({ map: tex, side: DoubleSide });
  const flag = new Mesh(new PlaneGeometry(1.16,.69),fabric);
  pole.position.y = 1.05; bar.position.set(.59,2.08,0); flag.position.set(.60,1.72,0);
  group.add(pole,bar,flag); scene.add(group);
  return { site, group, dispose() {
    group.removeFromParent();
    for (const mesh of group.children) mesh.geometry.dispose();
    metal.dispose(); fabric.dispose(); tex.dispose();
  } };
}

export function createEvaFlags(scene, store) {
  let mounted = [], body, revision;
  const localUp = new Vector3(0,1,0), normal = new Vector3();
  function clear() { mounted.forEach(flag => flag.dispose()); mounted = []; }
  return (s, origin, relief = true) => {
    if (body !== s.dominantBody || revision !== store.revision) {
      clear(); body = s.dominantBody; revision = store.revision;
      mounted = store.sites(body).map(site => mount(scene,site));
    }
    const craft = s.relative.position, focus = s.eva?.position ?? craft;
    let nearest = null, range = 150;
    for (const { site, group } of mounted) {
      const up = rotateEarth(site.normal, spinRate(body)*s.time);
      const radius = surfaceRadius(scale(up, length(craft)), craft, body, s.time, s.selectedLaunchSiteId, relief);
      const point = scale(up, radius);
      const distance = length(sub(point, focus));
      group.visible = distance < 6000;
      if (!group.visible) continue;
      group.position.subVectors(s.position,origin).add(sub(point,craft));
      group.quaternion.setFromUnitVectors(localUp, normal.copy(site.normal));
      group.rotateOnWorldAxis(localUp, spinRate(body)*s.time);
      if (distance < range) {
        nearest = { site, position: add(s.position,sub(add(point,scale(up,2.3)),craft)) };
        range = distance;
      }
    }
    return nearest;
  };
}
