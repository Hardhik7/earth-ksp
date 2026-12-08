import { stackHeight } from '../rocket/vehicle.js';
import { AmbientLight, DirectionalLight, Scene, Vector3, WebGLRenderer } from 'three';
import { EARTH_RADIUS } from '../physics/constants.js';
import { computeSkyTransition } from './atmosphereMath.js';
import { createCamera } from './camera.js';
import { createMoon } from './moon.js';
import { createLunarMap } from './lunarMap.js';
import { createEarth } from './earth.js';
import { createRocketView } from './rocketView.js';
import { createStars } from './stars.js';
import { createSun } from './sun.js';
import { createTrajectory } from './trajectory.js';
import { onMapClick } from './mapPicking.js';

export function createRenderer(container, placeNode) {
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
  const { camera, update, reset, cycleMode } = createCamera(canvas);
  const earth = createEarth(scene, sun.position);
  const moon = createMoon(scene, sun.position);
  const lunarMap = createLunarMap(scene);
  const rocket = createRocketView(scene);
  const stars = createStars(scene);
  const sunSky = createSun(scene, sun.position);
  const trajectory = createTrajectory(scene);
  const projection = new Vector3();
  let pixelRatio = 1;
  let origin;
  onMapClick(canvas, (x, y) => {
    const rect = canvas.getBoundingClientRect();
    const epoch = trajectory.pick(point => {
      projection.set(point.x - origin.x, point.y - origin.y, point.z - origin.z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -projection.z;
      if (depth < camera.near || depth > camera.far) return null;
      projection.applyMatrix4(camera.projectionMatrix);
      return { x: (projection.x + 1) * rect.width / 2, y: (1 - projection.y) * rect.height / 2, depth };
    }, x - rect.left, y - rect.top);
    if (epoch !== null) placeNode(epoch);
  });

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  function draw(snapshot, map, delta, options = {}) {
    const height = stackHeight(snapshot.vehicle.slice(snapshot.activeStage));
    const cameraPosition = update(snapshot.position, height * 0.30, map, delta, {
      snapshot,
      warp: options.warp ?? 1,
      paused: Boolean(options.paused),
    });
    const altitude = Math.max(0, cameraPosition.length() - EARTH_RADIUS);
    const { daylight, starDarkness } = computeSkyTransition(altitude);
    container.style.setProperty('--daylight', daylight.toFixed(3));
    ambient.intensity = 0.28 + 0.72 * daylight;
    earth(cameraPosition, snapshot.position, snapshot.time, sun.position);
    moon(cameraPosition, snapshot.position, map.moon);
    lunarMap(map, snapshot.position);
    stars(snapshot.position, starDarkness, cameraPosition, pixelRatio);
    sunSky(cameraPosition, snapshot.position, daylight, map.moon?.position, sun.position);
    rocket(snapshot, sun.position, camera.position);
    origin = snapshot.position;
    const markerScale = 2 * Math.tan(camera.fov * Math.PI / 360) * 34 / (container.clientHeight || 1);
    trajectory.draw(map, snapshot, markerScale);
    renderer.render(scene, camera);
  }

  function project(point, origin) {
    projection.set(point.x - origin.x, point.y - origin.y, point.z - origin.z).project(camera);
    if (projection.z < -1 || projection.z > 1 || Math.abs(projection.x) > 0.96 || Math.abs(projection.y) > 0.92) return null;
    return { x: (projection.x + 1) * 50, y: (1 - projection.y) * 50 };
  }

  return { draw, project, resetCamera: reset, cycleCameraMode: cycleMode };
}


