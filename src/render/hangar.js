import {
  AmbientLight, Box3, BoxGeometry, CylinderGeometry, DirectionalLight, GridHelper, Group,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, RingGeometry, Scene,
  SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import { bindGestures } from '../vab/gestures.js';
import { craftModel } from '../vab/model.js';
import { createViewport } from '../vab/viewport.js';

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
  const viewport = createViewport({ canvas, scene, camera, center: target, actions });
  let model;
  let size = 10, zoom = 1, azimuth = 0.62, elevation = 0.19;
  let showCom = false;

  function draw() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!model || !width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    const distance = zoom * size * 1.96 / Math.min(1, camera.aspect / 0.77);
    const horizontal = Math.cos(elevation) * distance;
    camera.position.set(Math.sin(azimuth) * horizontal, target.y + distance * Math.sin(elevation), Math.cos(azimuth) * horizontal);
    camera.far = distance + size * 20;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    marker.visible = showCom && !bounds.isEmpty();
    marker.quaternion.copy(camera.quaternion);
    marker.scale.setScalar(camera.position.distanceTo(marker.position) * 4.5 / height);
    viewport.refresh(width, height);
    renderer.render(scene, camera);
  }

  new ResizeObserver(draw).observe(container);
  bindGestures(canvas, {
    point: viewport.point, click: viewport.click, cancel: actions.cancel, draw,
    orbit(dx, dy) {
      azimuth += dx * 0.01;
      elevation = Math.max(0.02, Math.min(1.35, elevation + dy * 0.008));
    },
  });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
    zoom = Math.max(0.3, Math.min(3, zoom * Math.exp(event.deltaY * unit * 0.001)));
    draw();
  }, { passive: false });

  function update(vehicle, comY, keepFrame = false) {
    model?.dispose();
    model = craftModel(vehicle);
    scene.add(model.group);
    viewport.setModel(model, vehicle);
    marker.position.y = comY;
    if (keepFrame) { draw(); return; }
    bounds.setFromObject(model.group);
    const extent = bounds.getSize(new Vector3());
    const width = Math.max(extent.x, extent.z);
    const bottom = bounds.isEmpty() ? 0 : bounds.min.y;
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
    target.y = bottom + extent.y * 0.49;
    draw();
  }
  return { update, configure(held, options, selected) {
    viewport.configure(held, options, selected);
    canvas.classList.toggle('placing', Boolean(held));
    draw();
  }, showCenter(visible) { showCom = visible; draw(); } };
}
