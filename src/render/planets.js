import { createSaturnRings } from './planetRings.js';
import { giantTexture } from './gasGiants.js';
import { bodyColors, distantBody, ownsSurface } from './scene.js';
import { AdditiveBlending, BackSide, CanvasTexture, Color, Group, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, RepeatWrapping, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3 } from 'three';
import { getPlanetTier, presets } from './graphicsSettings.js';
import { createFallbackTexture } from './planetaryTextures.js';
import { planetDiffuse } from './shaders/planetDiffuse.js';
import { bodies, planets, earthCenteredBody, parentState } from '../physics/solarSystem.js';
import { length, sub } from '../physics/vectors.js';
import { createSurfacePatches } from './surfacePatches.js';
import { createMarsVisual } from './marsVisual.js';
import { createSaturnVisual } from './saturnVisual.js';
import { CLOUDY_PLANETS, createCloudyPlanetVisual } from './cloudyPlanetVisual.js';
import { createSurfaceTerrain, TERRAIN_BIOMES } from './surfaceTerrain.js';

const Z_AXIS = new Vector3(0, 0, 1);
const SATURN_OBLIQUITY = 26.73 * Math.PI / 180;

function texture(id, width) {
  if (bodies[id].isGasGiant) return giantTexture(id, width);
  const palette = id === 'mars' ? [156,76,43] : id === 'venus' ? [218,180,119] : [255,193,85];
  if (typeof document === 'undefined') {
    return createFallbackTexture(palette[0], palette[1], palette[2], 255, true);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    const lat = (0.5 - y / canvas.height) * Math.PI;
    for (let x = 0; x < width; x++) {
      const lon = x * 2 * Math.PI / width;
      const folds = Math.sin(3 * lon + 4 * lat) + 0.4 * Math.cos(11 * lon - 9 * lat);
      const grain = Math.sin(23 * lon + folds * 7) * Math.sin(27 * lat + folds);
      const pattern = id === 'venus' ? Math.sin(30 * lat + folds) : Math.sin(7 * lat + folds * 2);
      const cap = id === 'mars' ? Math.min(1, Math.max(0, (Math.abs(lat) - 1.26 + folds * 0.035) * 12)) : 0;
      const i = 4 * (y * width + x);
      palette.forEach((v, k) => { pixels.data[i + k] = (v + 19 * pattern + 9 * grain) * (1 - cap) + 227 * cap; });
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  return map;
}

function rim(id, geometry) {
  const solar = id === 'sun';
  const outer = solar ? 1.28 : id === 'venus' ? 1.035 : 1.016;
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, side: BackSide, blending: AdditiveBlending,
    uniforms: { tint: { value: new Color(bodies[id].isGasGiant ? bodyColors[id] : solar ? 0xffb64b : id === 'venus' ? 0xffba58 : 0xff937c) },
      edge: { value: Math.sqrt(1 - 1 / outer ** 2) } },
    vertexShader: `varying vec3 n; varying vec3 eye;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        eye = -mv.xyz; n = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `varying vec3 n; varying vec3 eye; uniform vec3 tint; uniform float edge;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float depth = abs(dot(normalize(n), normalize(eye)));
        gl_FragColor = vec4(tint, .62 * smoothstep(0., edge, depth));
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.scale.setScalar(outer);
  return mesh;
}

export function createPlanets(scene) {
  const items = ['sun', ...planets.filter(id => id !== 'earth')].map(id => {
    let mounted;
    const proxy = distantBody(scene, id);
    return (snapshot, camera, origin, map, quality = presets.default) => {
      const active = ownsSurface(id, snapshot.dominantBody);
      const center = earthCenteredBody(id, snapshot.time).position;
      proxy(!active && (map || snapshot.dominantBody === 'sun'), center, origin, map);
      if (!active) {
        mounted?.dispose();
        mounted = null;
        return;
      }
      mounted ??= mountPlanet(scene, id);
      mounted.update(snapshot, camera, origin, center, quality);
    };
  });
  return (...args) => items.forEach(update => update(...args));
}

function mountPlanet(scene, id) {
  const { radius, rotationPeriod } = bodies[id];
  const visual = id === 'mars' ? createMarsVisual(radius)
    : id === 'saturn' ? createSaturnVisual(radius)
    : CLOUDY_PLANETS[id] ? createCloudyPlanetVisual(id, radius) : null;
  const makeMaterial = simple => (id === 'sun' ? new MeshBasicMaterial()
    : simple ? new MeshLambertMaterial() : visual ? visual.material : planetDiffuse());
  let simple = false;
  let material = makeMaterial(simple);
  let segW = 48, segH = 32;
  let geometry = new SphereGeometry(radius, segW, segH);
  const globe = new Mesh(geometry, material);
  const halo = visual ? null : rim(id, geometry);
  const group = new Group();
  group.add(globe, visual ? visual.atmosphere : halo);
  if (visual?.extraMesh) group.add(visual.extraMesh);
  const rings = id === 'saturn' && createSaturnRings(radius);
  if (rings) group.add(rings.mesh);
  scene.add(group);
  const terrain = TERRAIN_BIOMES[id] ? createSurfaceTerrain(scene, id, radius) : null;
  const sunlight = new Vector3(1, 0, 0);
  let patches, resolution, albedo;
  const update = (snapshot, camera, origin, center, quality) => {
    const tier = getPlanetTier(quality);
    if (halo) halo.visible = tier.atmosphereRim;
    const [nextW, nextH] = tier.segments;
    if (nextW !== segW || nextH !== segH) {
      const nextGeo = new SphereGeometry(radius, nextW, nextH);
      globe.geometry = nextGeo;
      if (halo) halo.geometry = nextGeo;
      geometry.dispose();
      geometry = nextGeo;
      segW = nextW;
      segH = nextH;
    }
    if (id !== 'sun' && tier.simplePlanetMaterial !== simple) {
      const nextMat = makeMaterial(tier.simplePlanetMaterial);
      if (visual && tier.simplePlanetMaterial) nextMat.map = visual.albedo;
      else if (!visual && albedo) {
        if (tier.simplePlanetMaterial) nextMat.map = albedo;
        else nextMat.uniforms.albedo.value = albedo;
      }
      globe.material = nextMat;
      if (!visual || material !== visual.material) material.dispose();
      material = nextMat;
      simple = tier.simplePlanetMaterial;
      if (patches) { patches.dispose(); patches = null; }
    }
    const relativeCamera = sub(camera, center);
    const nearby = length(relativeCamera) < radius * 6;
    const width = tier.planetTextureWidth;
    if (!visual && resolution !== width) {
      albedo?.dispose();
      albedo = texture(id, width);
      if (id === 'sun' || simple) material.map = albedo;
      else material.uniforms.albedo.value = albedo;
      material.needsUpdate = true;
      resolution = width;
    }
    if (visual && simple && material.map !== visual.albedo) {
      material.map = visual.albedo;
      material.needsUpdate = true;
    }
    if (id !== 'sun') {
      sunlight.copy(parentState(id, snapshot.time).position).negate().normalize();
      if (id === 'saturn') sunlight.applyAxisAngle(Z_AXIS, SATURN_OBLIQUITY);
      if (!simple && !visual) material.uniforms.sunlight.value.copy(sunlight);
    }
    if (visual) visual.update(relativeCamera, sunlight, quality);
    if (rings) rings.update(relativeCamera, sunlight, quality);
    group.position.set(center.x - origin.x, center.y - origin.y, center.z - origin.z);
    globe.rotation.y = (snapshot.time % rotationPeriod) * 2 * Math.PI / rotationPeriod;
    globe.visible = !nearby;
    if (nearby) {
      patches ??= createSurfacePatches(scene, material, radius);
      patches(relativeCamera, sub(origin, center), globe.rotation.y);
    } else if (patches) { patches.dispose(); patches = null; }
    terrain?.update(center, origin, relativeCamera, globe.rotation.y, sunlight, quality, snapshot.eva, snapshot.landed, visual ? visual.albedo : albedo);
  };
  return { update, dispose() {
    patches?.dispose();
    terrain?.dispose();
    if (rings) rings.dispose();
    group.removeFromParent();
    halo?.material.dispose();
    if (!visual || material !== visual.material) material.dispose();
    visual?.dispose();
    geometry.dispose();
    albedo?.dispose();
  } };
}
