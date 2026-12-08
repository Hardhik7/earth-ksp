import { stackHeight } from '../rocket/vehicle.js';
import { AmbientLight, DirectionalLight, Scene, Vector3, WebGLRenderer } from 'three';
import { ATMOSPHERE_TOP, EARTH_RADIUS } from '../physics/constants.js';
import { dot, unit } from '../physics/vectors.js';
import { computeSkyTransition, smoothstep } from './atmosphereMath.js';
import { createCamera } from './camera.js';
import { createMoon } from './moon.js';
import { createLunarMap } from './lunarMap.js';
import { createEarth } from './earth.js';
import { createRocketView } from './rocketView.js';
import { createStars } from './stars.js';
import { computeSunOcclusion, createSun } from './sun.js';
import { createTrajectory } from './trajectory.js';
import { onMapClick } from './mapPicking.js';

export function computeSceneLighting(snapshot, cameraPosition, sunDirection, moonPosition = null) {
  const camRadius = Math.hypot(cameraPosition.x, cameraPosition.y, cameraPosition.z);
  const altitude = Math.max(0, camRadius - EARTH_RADIUS);
  const { daylight, starDarkness } = computeSkyTransition(altitude);
  const sunDir = unit(sunDirection);
  const posRadius = Math.hypot(snapshot.position.x, snapshot.position.y, snapshot.position.z);
  const posAlt = Math.max(0, posRadius - EARTH_RADIUS);
  const posSunDot = dot(unit(snapshot.position), sunDir);
  const camSunDot = dot(unit(cameraPosition), sunDir);

  const occ = computeSunOcclusion(snapshot.position, sunDir, moonPosition);
  const inEarthAtmo = snapshot.dominantBody === 'earth' && posAlt < ATMOSPHERE_TOP;
  const atmoSunFactor = inEarthAtmo ? smoothstep(-0.04, 0.16, posSunDot) : 1;
  const sunIntensity = 2.2 * occ.visibility * atmoSunFactor;
  const sunWarmth = inEarthAtmo ? 1 - smoothstep(-0.02, 0.28, posSunDot) : 0;

  const skyDayFactor = smoothstep(-0.12, 0.16, camSunDot);
  const effectiveDaylight = daylight * skyDayFactor;
  const ambientIntensity = 0.12 + 0.16 * (1 - daylight) + 0.72 * effectiveDaylight;
  const nightPadDarkness = (1 - smoothstep(-0.14, 0.06, camSunDot)) * 0.88;
  const effectiveStarDarkness = Math.max(starDarkness, nightPadDarkness);
  return {
    altitude,
    posAlt,
    sunIntensity,
    sunWarmth,
    ambientIntensity,
    effectiveDaylight,
    effectiveStarDarkness,
  };
}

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
  const sunParam = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sun') : null;
  if (sunParam === 'night') sun.position.set(-1, -0.32, -0.32).normalize();
  else if (sunParam === 'dusk') sun.position.set(0.02, 0.16, 0.987).normalize();
  else sun.position.set(1, 0.68, 0.32).normalize();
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
    const light = computeSceneLighting(snapshot, cameraPosition, sun.position, map.moon?.position);
    const mapActive = Boolean(map?.mapView || map?.mode === 'map');
    container.style.setProperty('--daylight', light.effectiveDaylight.toFixed(3));
    sun.intensity = light.sunIntensity;
    sun.color.setRGB(1.0, 0.953 - 0.28 * light.sunWarmth, 0.871 - 0.52 * light.sunWarmth);
    ambient.intensity = light.ambientIntensity;
    earth(cameraPosition, snapshot.position, snapshot.time, sun.position, {
      attitude: snapshot.attitude,
      dominantBody: snapshot.dominantBody,
      vehicle: snapshot.vehicle,
      landed: snapshot.landed,
      thrust: (snapshot.liquidThrust ?? 0) + (snapshot.solidThrust ?? 0),
      altitude: snapshot.telemetry?.altitude ?? light.posAlt,
      vehicleHeight: height,
      mapActive,
    });
    moon(cameraPosition, snapshot.position, map.moon, {
      vehicleHeight: height,
      mapActive,
    });
    lunarMap(map, snapshot.position);
    stars(snapshot.position, light.effectiveStarDarkness, cameraPosition, pixelRatio);
    sunSky(cameraPosition, snapshot.position, light.effectiveDaylight, map.moon?.position, sun.position);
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

  return {
    draw,
    project,
    resetCamera: (orbit, height) => {
      reset(orbit, height);
      if (!orbit) earth.pad?.reset();
    },
    cycleCameraMode: cycleMode,
  };
}
