import { stackHeight } from '../rocket/vehicle.js';
import {
  AmbientLight, BoxGeometry, CylinderGeometry, DirectionalLight, GridHelper,
  Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three';
import { createStackView, disposeRocket } from './rocketView.js';

export function createHangar(container) {
  const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, alpha: true });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Live 3D preview of the assembled rocket');
  canvas.setAttribute('role', 'img');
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
  let model;
  let size = 10;
  let azimuth = 0.62;
  let drag;
  const target = new Vector3();

  function draw() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!model || !width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const distance = size * 1.96 / Math.min(1, camera.aspect / 0.77);
    camera.position.set(Math.sin(azimuth) * distance, target.y + distance * 0.20, Math.cos(azimuth) * distance);
    camera.far = distance + size * 20;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  new ResizeObserver(draw).observe(container);
  canvas.addEventListener('pointerdown', event => {
    drag = event.clientX;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (drag === undefined) return;
    azimuth += (drag - event.clientX) * 0.012;
    drag = event.clientX;
    draw();
  });
  canvas.addEventListener('lostpointercapture', () => { drag = undefined; });

  return vehicle => {
    if (model) disposeRocket(model);
    model = createStackView(vehicle).group;
    scene.add(model);
    const height = stackHeight(vehicle);
    const width = Math.max(...vehicle.map(stage => stage.diameter + 2 * (stage.booster?.diameter ?? 0)));
    size = Math.max(5, height, width * 1.2);
    const radius = Math.max(width * 0.77, size * 0.27);
    deck.scale.set(radius, radius, radius);
    deck.position.y = -0.067 * radius;
    lip.scale.setScalar(radius);
    lip.position.y = -0.045 * radius;
    grid.scale.setScalar(size);
    grid.position.y = -0.139 * radius;
    stripe.scale.set(radius * 2, 1, radius);
    stripe.position.set(0, grid.position.y + 0.007, radius * 1.3);
    target.y = height * 0.49;
    draw();
  };
}

