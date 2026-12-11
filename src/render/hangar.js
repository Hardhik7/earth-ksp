import { createFrameGate } from './frameGate.js';
import {
  AmbientLight, Box3, BoxGeometry, CylinderGeometry, DirectionalLight, GridHelper, Group,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, RingGeometry, Scene,
  SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import { outsidePreview } from '../vab/dragPreview.js';
import { bindVabTouch } from './vabTouch.js';
import { bindGestures } from '../vab/gestures.js';
import { craftModel } from '../vab/model.js';
import { createViewport } from '../vab/viewport.js';
import { tween } from '../vab/tween.js';
import { graphics } from './graphicsSettings.js';

export function createHangar(container, actions) {
  const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, alpha: true });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Rocket assembly viewport');
  canvas.tabIndex = 0;
  container.prepend(canvas);
  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1, 0.05, 1000);
  const key = new DirectionalLight(0xffe7ca, 2.7);
  const rim = new DirectionalLight(0x63c8ff, 2.3);
  key.position.set(-12, 30, 17);
  rim.position.set(13, 17, -10);
  const deck = new Mesh(new CylinderGeometry(0.98, 1, 0.13, 64),
    new MeshStandardMaterial({ color: 0x263742, metalness: 0.38, roughness: 0.55 }));
  const lip = new Mesh(new CylinderGeometry(1, 1, 0.025, 64, 1, true),
    new MeshStandardMaterial({ color: 0xe9a650, emissive: 0x5d3109 }));
  const grid = new GridHelper(14, 42, 0x41545f, 0x293d48);
  const stripe = new Mesh(new BoxGeometry(1, 0.012, 0.035),
    new MeshStandardMaterial({ color: 0xf0bb64 }));
  scene.add(new AmbientLight(0xb6cfe3, 1.25), key, rim, deck, lip, grid, stripe);

  const marker = new Group();
  const ink = new MeshBasicMaterial({ color: 0x8dffce, depthTest: false, depthWrite: false });
  marker.add(new Mesh(new RingGeometry(0.78, 1, 40), ink), new Mesh(new SphereGeometry(0.32, 12, 8), ink));
  marker.traverse(p => { p.renderOrder = 10; });
  scene.add(marker);
  const bounds = new Box3();
  const target = new Vector3();
  const targetY = tween(0), clearance = tween(0);
  const viewport = createViewport({ canvas, scene, camera, center: target, actions });
  const outside = outsidePreview();
  let placement, settings;
  let model, frame = null;
  let size = 10, zoom = 1, azimuth = 0.62, elevation = 0.19;
  let showCom = false, fitCommitted = false;
  let craftHeight = 0, baseY = 0, bottom = 0, top = 0, halfWidth = 0, halfDepth = 0;

  const framingDistance = aspect => size * 1.96 / Math.min(1, aspect / 0.77);
  const maxDistance = minimum => Math.max(minimum, 180, (craftHeight + viewport.heldHeight) * 4.5);

  function fitTop(y, previewHeight) {
    const slope = Math.tan(camera.fov * Math.PI / 360);
    const sin = Math.sin(elevation), cos = Math.cos(elevation);
    const towardCamera = halfWidth * Math.abs(Math.sin(azimuth)) + halfDepth * Math.abs(Math.cos(azimuth));
    // Find the distance that keeps the highest projected corner inside the viewport.
    return (top + previewHeight - y) * (cos / slope + sin) +
      towardCamera * Math.abs(cos - sin / slope);
  }

  function aimFrame(previewHeight, manualDistance, now) {
    const desiredY = previewHeight ? bottom + (craftHeight + previewHeight) * 0.49 : baseY;
    targetY.aim(desiredY, now);
    clearance.aim(previewHeight || fitCommitted
      ? Math.max(0, fitTop(desiredY, previewHeight) - manualDistance) : 0, now);
  }

  let mobile = false, pan = 0, unbind;
  const renderDue = createFrameGate();
  const vab = container.closest('#vab');
  function draw() {
    if (vab?.hidden) return;
    const { clientWidth: width, clientHeight: height } = container;
    if (!model || !width || !height) return;
    const ratio = graphics.pixelRatio;
    if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    const now = performance.now();
    const previewHeight = viewport.previewHeight;
    const manualDistance = zoom * framingDistance(camera.aspect);
    aimFrame(previewHeight, manualDistance, now);
    targetY.advance(now);
    clearance.advance(now);
    target.y = mobile ? Math.max(bottom, Math.min(top, targetY.value + pan)) : targetY.value;
    const distance = manualDistance + clearance.value;
    const horizontal = Math.cos(elevation) * distance;
    camera.position.set(Math.sin(azimuth) * horizontal, target.y + distance * Math.sin(elevation), Math.cos(azimuth) * horizontal);
    camera.far = distance + size * 20;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    marker.visible = showCom && !bounds.isEmpty();
    marker.quaternion.copy(camera.quaternion);
    marker.scale.setScalar(camera.position.distanceTo(marker.position) * 4.5 / height);
    viewport.refresh(width, height, now);
    if (previewHeight !== viewport.previewHeight) aimFrame(viewport.previewHeight, manualDistance, now);
    const due = renderDue(now, graphics.fpsCap);
    if (due) renderer.render(scene, camera);
    if (frame === null && (!due || model.moving || targetY.moving || clearance.moving)) {
      frame = requestAnimationFrame(() => { frame = null; draw(); });
    }
  }

  graphics.subscribe(draw);
  new ResizeObserver(draw).observe(container);
  const desktop = () => bindGestures(canvas, {
    outside(event) {
      if (event && placement?.moving) outside.show(placement, settings, event, camera);
      else outside.hide();
    },
    hit: viewport.hit, grab: actions.grab, release: viewport.release, point: viewport.point, click: viewport.click, cancel: actions.cancel, draw,
    orbit(dx, dy) {
      azimuth += dx * 0.01;
      elevation = Math.max(0.02, Math.min(1.35, elevation + dy * 0.008));
    },
  });
  function wheel(event) {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
    const base = framingDistance(camera.aspect);
    const minimum = base * 0.3;
    const distance = (zoom * base + clearance.value) * Math.exp(event.deltaY * unit * 0.001);
    zoom = Math.max(minimum, Math.min(maxDistance(minimum), distance)) / base;
    fitCommitted = false;
    clearance.reset(0);
    draw();
  }

  function update(vehicle, comY, keepFrame = false, fromDrop = false) {
    const animateDrop = fromDrop && viewport.previewHeight > 0;
    const previousPositions = animateDrop || (keepFrame && viewport.previewHeight > 0) ? model.positions() : null;
    const previousDistance = zoom * framingDistance(camera.aspect);
    model?.dispose();
    model = craftModel(vehicle);
    scene.add(model.group);
    marker.position.y = comY;
    if (fromDrop) viewport.configure(null);
    bounds.setFromObject(model.group);
    const extent = bounds.getSize(new Vector3());
    const width = Math.max(extent.x, extent.z);
    bottom = bounds.isEmpty() ? 0 : bounds.min.y;
    top = bottom + extent.y;
    craftHeight = extent.y;
    halfWidth = extent.x / 2;
    halfDepth = extent.z / 2;
    if (previousPositions) model.restorePositions(previousPositions);
    if (keepFrame) { viewport.setModel(model, vehicle); return; }
    size = Math.max(5, extent.y, width * 1.2);
    const radius = Math.max(width * 0.77, size * 0.27);
    deck.scale.set(radius, radius, radius);
    deck.position.y = bottom - 0.067 * radius;
    lip.scale.setScalar(radius);
    lip.position.y = bottom - 0.045 * radius;
    grid.scale.setScalar(size);
    grid.position.y = bottom - 0.139 * radius;
    stripe.scale.set(radius * 2, 1, radius);
    stripe.position.set(0, grid.position.y + 0.007, radius * 1.3);
    baseY = bottom + extent.y * 0.49;
    fitCommitted = animateDrop;
    if (animateDrop) {
      zoom = previousDistance / framingDistance(camera.aspect);
    } else {
      zoom = Math.max(0.3, zoom);
      targetY.reset(baseY);
      clearance.reset(0);
    }
    viewport.setModel(model, vehicle);
    draw();
  }
  function setInput(mode) {
    unbind?.();
    canvas.removeEventListener('wheel', wheel);
    if (mode) canvas.addEventListener('wheel', wheel, { passive: false });
    outside.clear();
    mobile = mode === 'mobile';
    pan = 0;
    viewport.touchNodes(mobile);
    viewport.point(null);
    const read = () => {
      const base = framingDistance(camera.aspect);
      const distance = zoom * base + clearance.value;
      return { azimuth, elevation, distance, y: target.y, bottom, top, minDistance: 2,
        maxDistance: maxDistance(base), unitsPerPixel: distance * 0.65 / Math.max(1, container.clientHeight) };
    };
    unbind = mobile ? bindVabTouch(canvas, read, c => {
      azimuth = c.azimuth;
      elevation = c.elevation;
      pan = c.y - targetY.value;
      zoom = c.distance / framingDistance(camera.aspect);
      fitCommitted = false;
      clearance.reset(0);
      draw();
    }, point => {
      viewport.point(point); draw(); viewport.click(); viewport.point(null); draw();
    }) : mode === 'desktop' ? desktop() : null;
    draw();
  }
  function fit() {
    pan = 0; zoom = 1; elevation = 0.19; azimuth = 0.62;
    targetY.reset(baseY); clearance.reset(0); fitCommitted = false; draw();
  }
  return { setInput, fit, update, highlight(keys) { viewport.highlight(keys); draw(); }, configure(held, options, selected) {
    if (placement !== held) outside.clear();
    placement = held;
    settings = options;
    viewport.configure(held, options, selected);
    canvas.classList.toggle('placing', Boolean(held));
    draw();
  }, showCenter(visible) { showCom = visible; draw(); } };
}
