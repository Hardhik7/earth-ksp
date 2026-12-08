import {
  AdditiveBlending, BackSide, BufferGeometry, Float32BufferAttribute,
  Group, Mesh, Points, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { placeRelative } from './floatingOrigin.js';
import {
  MILKY_WAY_FRAGMENT_SHADER, MILKY_WAY_VERTEX_SHADER,
  STAR_FRAGMENT_SHADER, STAR_VERTEX_SHADER,
} from './shaders/stars.glsl.js';

export const STAR_SPHERE_RADIUS = 4_800_000_000;
export const MILKY_WAY_RADIUS = 4_900_000_000;

export const GALACTIC_NORTH = new Vector3(0.42, 0.48, -0.77).normalize();
export const GALACTIC_SIDE = new Vector3().crossVectors(GALACTIC_NORTH, new Vector3(-0.72, 0.56, 0.40)).normalize();
export const GALACTIC_CENTER = new Vector3().crossVectors(GALACTIC_SIDE, GALACTIC_NORTH).normalize();

function starColorTemperature(roll, mixRoll) {
  if (roll < 0.16) {
    // Warm orange / amber giant
    return [1.0, 0.74 + 0.12 * mixRoll, 0.48 + 0.18 * mixRoll];
  }
  if (roll < 0.44) {
    // Warm solar / F-type white
    return [1.0, 0.94 + 0.04 * mixRoll, 0.84 + 0.10 * mixRoll];
  }
  if (roll < 0.72) {
    // Crisp white
    return [0.95 + 0.05 * mixRoll, 0.97 + 0.03 * mixRoll, 1.0];
  }
  // Pale blue-white
  return [0.68 + 0.14 * mixRoll, 0.82 + 0.09 * mixRoll, 1.0];
}

export function createStars(scene) {
  let seed = 9137;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }

  const positions = [];
  const colors = [];
  const sizes = [];

  const totalStars = 6200;
  const galacticStars = 1800;

  for (let i = 0; i < totalStars; i++) {
    let dx;
    let dy;
    let dz;
    const inBand = i >= totalStars - galacticStars;
    if (inBand) {
      const lon = random() * Math.PI * 2;
      const lat = Math.max(-1.45, Math.min(1.45, (random() + random() + random() - 1.5) * 0.24));
      const cosLat = Math.cos(lat);
      const cx = cosLat * Math.cos(lon);
      const cy = cosLat * Math.sin(lon);
      const cz = Math.sin(lat);
      dx = GALACTIC_CENTER.x * cx + GALACTIC_SIDE.x * cy + GALACTIC_NORTH.x * cz;
      dy = GALACTIC_CENTER.y * cx + GALACTIC_SIDE.y * cy + GALACTIC_NORTH.y * cz;
      dz = GALACTIC_CENTER.z * cx + GALACTIC_SIDE.z * cy + GALACTIC_NORTH.z * cz;
    } else {
      const y = random() * 2 - 1;
      const angle = random() * Math.PI * 2;
      const side = Math.sqrt(1 - y * y);
      dx = side * Math.cos(angle);
      dy = y;
      dz = side * Math.sin(angle);
    }

    positions.push(dx * STAR_SPHERE_RADIUS, dy * STAR_SPHERE_RADIUS, dz * STAR_SPHERE_RADIUS);

    const mag = Math.pow(random(), inBand ? 4.1 : 3.4);
    const brightness = inBand ? (0.14 + 0.56 * mag) : (0.20 + 0.98 * mag);
    const size = inBand ? (1.3 + 2.5 * Math.pow(mag, 0.7)) : (1.5 + 4.5 * Math.pow(mag, 0.7));
    const [r, g, b] = starColorTemperature(random(), random());

    colors.push(r * brightness, g * brightness, b * brightness);
    sizes.push(size);
  }

  const starGeometry = new BufferGeometry();
  starGeometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  starGeometry.setAttribute('aColor', new Float32BufferAttribute(colors, 3));
  starGeometry.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));

  const starMaterial = new ShaderMaterial({
    uniforms: {
      uDarkness: { value: 0 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: STAR_VERTEX_SHADER,
    fragmentShader: STAR_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const stars = new Points(starGeometry, starMaterial);
  stars.frustumCulled = false;
  stars.renderOrder = 0.2;

  const milkyWayGeometry = new SphereGeometry(MILKY_WAY_RADIUS, 64, 48);
  const milkyWayMaterial = new ShaderMaterial({
    uniforms: {
      uGalNorth: { value: GALACTIC_NORTH },
      uGalCenter: { value: GALACTIC_CENTER },
      uGalSide: { value: GALACTIC_SIDE },
      uDarkness: { value: 0 },
    },
    vertexShader: MILKY_WAY_VERTEX_SHADER,
    fragmentShader: MILKY_WAY_FRAGMENT_SHADER,
    side: BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const milkyWay = new Mesh(milkyWayGeometry, milkyWayMaterial);
  milkyWay.frustumCulled = false;
  milkyWay.renderOrder = 0;

  const skyGroup = new Group();
  skyGroup.add(milkyWay, stars);
  scene.add(skyGroup);

  function update(origin, darkness, anchor, pixelRatio = 1) {
    placeRelative(skyGroup, anchor, origin);
    const visible = darkness > 0.015;
    skyGroup.visible = visible;
    starMaterial.uniforms.uDarkness.value = darkness;
    starMaterial.uniforms.uPixelRatio.value = pixelRatio;
    milkyWayMaterial.uniforms.uDarkness.value = darkness;
  }

  update.group = skyGroup;
  update.stars = stars;
  update.milkyWay = milkyWay;
  update.dispose = () => {
    starGeometry.dispose();
    starMaterial.dispose();
    milkyWayGeometry.dispose();
    milkyWayMaterial.dispose();
    skyGroup.removeFromParent();
  };

  return update;
}
