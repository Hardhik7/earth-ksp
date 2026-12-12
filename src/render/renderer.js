import { createNavSphere } from './navSphere.js';
import { createEvaView } from './evaView.js';
import { createFrameGate } from './frameGate.js';
import { createEarthSystem } from './scene.js';
import { createShadowUpdates } from './shadowUpdates.js';
import { createPlanets } from './planets.js';
import { createSolarRings } from './solarMap.js';
import { bodies, earthCenteredBody } from '../physics/solarSystem.js';
import { getRendererOptions, graphics } from './graphicsSettings.js';
import { createRemoteCrafts } from './remoteCrafts.js';
import { stackHeight } from '../rocket/vehicle.js';
import { AmbientLight, Color, DirectionalLight, Scene, Vector3, WebGLRenderer } from 'three';
import { ATMOSPHERE_TOP, EARTH_RADIUS } from '../physics/constants.js';
import { dot, sub, unit } from '../physics/vectors.js';
import { computeSkyTransition, smoothstep } from './atmosphereMath.js';
import { createCamera } from './camera.js';
import { createFreeCamera } from './freeCamera.js';
import { createMoon } from './moon.js';
import { createLunarMap } from './lunarMap.js';
import { createEarth } from './earth.js';
import { createRocketView } from './rocketView.js';
import { createStars } from './stars.js';
import { bodyOcclusion, computeSunOcclusion, createSun } from './sun.js';
import { createTrajectory } from './trajectory.js';
import { createProjection } from './projection.js';
import { createMapLaunchpads } from './mapView.js';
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

const VERY_LOW_SKY = {
  jupiter: { r: 0.84, g: 0.59, b: 0.41, maxAlt: 200_000 },
  saturn: { r: 0.93, g: 0.78, b: 0.52, maxAlt: 360_000 },
  uranus: { r: 0.50, g: 0.81, b: 0.81, maxAlt: 180_000 },
  neptune: { r: 0.21, g: 0.40, b: 0.75, maxAlt: 140_000 },
  earth: { r: 0x4b / 255, g: 0x8f / 255, b: 0xe2 / 255, maxAlt: 70_000 },
  mars: { r: 0xc4 / 255, g: 0x7a / 255, b: 0x52 / 255, maxAlt: 50_000 },
  venus: { r: 0xd4 / 255, g: 0xa2 / 255, b: 0x4c / 255, maxAlt: 120_000 },
};

export function computeVeryLowSkyColor(dominantBody, altitude, sunDot, mapActive, outColor) {
  const cfg = !mapActive ? VERY_LOW_SKY[dominantBody] : null;
  if (!cfg || altitude >= cfg.maxAlt) return outColor.setRGB(0, 0, 0);
  const altFactor = 1 - smoothstep(0, cfg.maxAlt, altitude);
  const daylight = smoothstep(-0.12, 0.16, sunDot);
  const factor = altFactor * daylight;
  return outColor.setRGB(cfg.r * factor, cfg.g * factor, cfg.b * factor);
}

export function createRenderer(container, placeNode, isBlocked = () => false, flagStore, navControls) {
  const renderer = new WebGLRenderer(getRendererOptions(graphics.quality));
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
  const freeCam = createFreeCamera(canvas, isBlocked);
  let sphere;
  const { camera, update, reset, cycleMode } = createCamera(canvas, () => freeCam.isActive() || sphere?.dragging);
  let quality = graphics.quality;
  scene.background = new Color();
  const system = createEarthSystem(scene, () => createEarth(scene, sun.position, quality),
    () => createMoon(scene, sun.position, quality));
  const renderDue = createFrameGate();
  const shadows = createShadowUpdates(renderer, sun);
  const planets = createPlanets(scene);
  const rings = createSolarRings(scene);

  const lunarMap = createLunarMap(scene);
  const rocket = createRocketView(scene);
  rocket.setQuality(quality);
  const remotes = createRemoteCrafts(scene, document.getElementById('flight-interface'));
  const stars = createStars(scene);
  const sunSky = createSun(scene, sun.position);
  const trajectory = createTrajectory(scene);
  const project = createProjection(camera);
  const evaView = flagStore && createEvaView(scene, flagStore, project);
  const launchpads = createMapLaunchpads(document.getElementById('map-layer'), project);
  const projection = new Vector3();
  const lookDir = new Vector3(0, 0, -1);
  const basisRight = new Vector3(), basisUp = new Vector3(), basisBack = new Vector3();
  const veryLowSkyColor = new Color(0x000000);
  let daylightStyle;
  let pixelRatio = 1;
  const noPeers = [];
  let heightVehicle, heightStage, height;
  let origin;
  const lastCameraWorld = new Vector3();
  let lastMoonPos = null;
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
    pixelRatio = graphics.pixelRatio;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  function draw(snapshot, map, delta, options = {}) {
    if (quality !== graphics.quality) {
      quality = graphics.quality;
      system.earth?.setQuality(quality);
      rocket.setQuality(quality);
      resize();
    }
    if (heightVehicle !== snapshot.vehicle || heightStage !== snapshot.activeStage) {
      heightVehicle = snapshot.vehicle;
      heightStage = snapshot.activeStage;
      height = stackHeight(heightVehicle.slice(heightStage));
    }
    lastMoonPos = map.moon?.position ?? null;
    let cameraPosition;
    if (freeCam.isActive()) {
      origin = freeCam.update(delta, camera, lastMoonPos);
      cameraPosition = origin;
    } else {
      origin = snapshot.position;
      cameraPosition = update(snapshot.position, 0, map, delta, {
        snapshot,
        warp: options.warp ?? 1,
        paused: Boolean(options.paused),
      }, lastCameraWorld);
    }
    if (!['night', 'dusk'].includes(sunParam)) {
      sun.position.subVectors(earthCenteredBody('sun', snapshot.time).position, snapshot.position).normalize();
    }
    const light = computeSceneLighting(snapshot, cameraPosition, sun.position, map.moon?.position);
    const mapActive = Boolean(map?.active || map?.mapView || map?.mode === 'map');
    if (!mapActive && bodies[snapshot.dominantBody]?.parent === 'sun' && snapshot.dominantBody !== 'earth') {
      const { radius } = bodies[snapshot.dominantBody];
      light.sunIntensity *= bodyOcclusion(snapshot.position, sun.position, map.center, radius).visibility;
    }
    const daylight = light.effectiveDaylight.toFixed(3);
    if (daylight !== daylightStyle) {
      daylightStyle = daylight;
      container.style.setProperty('--daylight', daylight);
    }
    sun.intensity = light.sunIntensity;
    sun.color.setRGB(1.0, 0.953 - 0.28 * light.sunWarmth, 0.871 - 0.52 * light.sunWarmth);
    ambient.intensity = light.ambientIntensity;
    system.update(snapshot.dominantBody, origin, map.moon.position);
    system.earth?.(cameraPosition, origin, snapshot.time, sun.position, {
      attitude: snapshot.attitude,
      comY: snapshot.comY, rocketPosition: snapshot.position,
      dominantBody: snapshot.dominantBody,
      launchSiteId: snapshot.selectedLaunchSiteId,
      vehicle: snapshot.vehicle,
      landed: snapshot.landed,
      thrust: (snapshot.liquidThrust ?? 0) + (snapshot.solidThrust ?? 0),
      altitude: snapshot.telemetry?.altitude ?? light.posAlt,
      vehicleHeight: height,
      cameraAltitude: light.altitude,
      cameraPosition,
      mapActive,
    });
    system.moon?.(cameraPosition, origin, map.moon, {
      landed: snapshot.landed && snapshot.dominantBody === 'moon', eva: snapshot.dominantBody === 'moon' ? snapshot.eva : null, shadows: quality.shadows,
      vehicleHeight: height,
      mapActive,
      quality,
    });
    lunarMap(map, origin);
    const viewDistance = projection.subVectors(cameraPosition, map.focusPosition).length();
    map.solarVisible = mapActive && (viewDistance > 2e9 || bodies[map.focus.toLowerCase()]?.isGasGiant ||
      map.focus === 'Mars' || map.focus === 'Venus');
    rings(map.solarVisible, snapshot.time, origin);
    planets(snapshot, cameraPosition, origin, map.solarVisible, quality);
    stars(origin, light.effectiveStarDarkness, cameraPosition, pixelRatio);
    sunSky(cameraPosition, origin, light.effectiveDaylight, map.moon?.position, sun.position);
    sunSky.mesh.visible = !map.solarVisible && snapshot.dominantBody !== 'sun';
    rocket(snapshot, sun.position, camera.position, origin, options, mapActive);
    const markerScale = 2 * Math.tan(camera.fov * Math.PI / 360) * 34 / (container.clientHeight || 1);
    trajectory.draw(map, snapshot, markerScale, origin);
    camera.updateMatrixWorld();
    if (navControls?.mobile()) {
      sphere ??= createNavSphere(scene, camera, canvas, navControls.aim, navControls.readout);
      sphere.update(snapshot, { mobile: true, map: mapActive, hidden: options.hudHidden || navControls.hidden(),
        builder: isBlocked(), freeCamera: freeCam.isActive(), height });
    } else if (sphere) { sphere.dispose(); sphere = null; }
    evaView?.(snapshot, origin, delta, quality, options.hudHidden || mapActive);
    launchpads(mapActive, options.hudHidden, snapshot, cameraPosition, origin);
    remotes(options.peers ?? noPeers, snapshot, origin, map.active, project, options.hudHidden);
    if (quality.atmosphereRim === false) {
      const sunDot = dot(unit(sub(cameraPosition, map.center)), sun.position);
      computeVeryLowSkyColor(snapshot.dominantBody, snapshot.telemetry?.altitude ?? light.posAlt, sunDot, mapActive, veryLowSkyColor);
      scene.background.copy(veryLowSkyColor);
    } else {
      scene.background.setRGB(0, 0, 0);
    }
    if (!renderDue(options.now ?? performance.now(), graphics.fpsCap)) return false;
    shadows.update(quality, snapshot, camera, mapActive);
    renderer.render(scene, camera);
    return true;
  }

  function toggleFreeCam() {
    if (freeCam.isActive()) {
      freeCam.exit();
    } else {
      camera.getWorldDirection(lookDir);
      freeCam.enter(lastCameraWorld, lookDir, lastMoonPos);
    }
    return freeCam.isActive();
  }

  function getCameraBasis() {
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(basisRight, basisUp, basisBack);
    basisRight.normalize();
    basisUp.normalize();
    basisBack.normalize();
    return {
      camRight: { x: basisRight.x, y: basisRight.y, z: basisRight.z },
      camUp: { x: basisUp.x, y: basisUp.y, z: basisUp.z },
      camForward: { x: -basisBack.x, y: -basisBack.y, z: -basisBack.z },
    };
  }

  return {
    draw,
    project,
    getCameraBasis,
    clearPeers: () => { remotes(noPeers); sphere?.dispose(); sphere = null; },
    highlight: rocket.highlight,
    resetCamera: (orbit, height, aim = null) => {
      freeCam.exit();
      reset(orbit, height, aim);
      shadows.invalidate();
      if (!orbit) system.earth?.pad.reset();
    },
    cycleCameraMode: cycleMode,
    toggleFreeCam,
    exitFreeCam: () => freeCam.exit(),
    isFreeCamActive: () => freeCam.isActive(),
    getFreeCamPosition: () => freeCam.getPosition(),
    getFreeCamSpeedLabel: () => freeCam.getSpeedLabel(),
    getPerfInfo: () => renderer.info,
  };
}
