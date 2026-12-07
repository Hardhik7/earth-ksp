import { stackHeight } from '../rocket/vehicle.js';
import { AmbientLight, DirectionalLight, Scene, Vector3, WebGLRenderer } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { computeSkyTransition } from './atmosphereMath.js';
import { createCamera } from './camera.js';
import { createEarth } from './earth.js';
import { createRocketView } from './rocketView.js';
import { createStars } from './stars.js';
import { createTrajectory } from './trajectory.js';

export function createRenderer(container) {
  const renderer = new WebGLRenderer({
    antialias: true,
    logarithmicDepthBuffer: true,
  });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Interactive 3D flight view');
  container.append(canvas);

  const scene = new Scene();
  const sun = new DirectionalLight(0xfff3de, 2.2);
  sun.position.set(1, 0.68, 0.32).normalize();
  const ambient = new AmbientLight(0xb8d7ff, 1.0);
  scene.add(ambient, sun);
  const { camera, update, reset } = createCamera(canvas);
  const earth = createEarth(scene, sun.position);
  const rocket = createRocketView(scene);
  const stars = createStars(scene);
  const trajectory = createTrajectory(scene);
  const projection = new Vector3();

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  function draw(snapshot, map, delta) {
    const height = stackHeight(snapshot.vehicle.slice(snapshot.activeStage));
    const cameraPosition = update(snapshot.position, height * 0.30, map, delta);
    const altitude = Math.max(0, cameraPosition.length() - EARTH_RADIUS);
    const { daylight, starDarkness } = computeSkyTransition(altitude);
    container.style.setProperty('--daylight', daylight.toFixed(3));
    ambient.intensity = 0.28 + 0.72 * daylight;
    earth(cameraPosition, snapshot.position, snapshot.time, sun.position);
    stars(snapshot.position, starDarkness);
    rocket(snapshot, sun.position, camera.position);
    trajectory(map, snapshot.position);
    renderer.render(scene, camera);
  }

  function project(point, origin) {
    projection.set(point.x - origin.x, point.y - origin.y, point.z - origin.z).project(camera);
    if (projection.z < -1 || projection.z > 1 || Math.abs(projection.x) > 0.96 || Math.abs(projection.y) > 0.92) return null;
    return { x: (projection.x + 1) * 50, y: (1 - projection.y) * 50 };
  }

  return { draw, project, resetCamera: reset };
}


